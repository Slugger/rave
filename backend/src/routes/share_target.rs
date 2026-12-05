//! `/share-target`: where Android's share sheet sends a share to the installed
//! app (the manifest's `share_target`). The service worker normally takes the
//! request itself (`frontend/public/sw.js`) and keeps the files on the device
//! until the person is signed in; these handlers only answer when it did not
//! (no service worker yet, or it was cleared), so the share ends in the app
//! instead of an error page.

use axum::extract::RawQuery;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};

/// Longest title, text or link passed on.
const MAX_FIELD: usize = 8 * 1024;

fn see_other(location: String) -> Response {
    (StatusCode::SEE_OTHER, [(header::LOCATION, location)]).into_response()
}

/// `GET /share-target?title=…&text=…&url=…`: the fields are handed to the app
/// as `mail?share=inline&…` (relative, so it works under BASE_PATH).
pub async fn share_get(RawQuery(query): RawQuery) -> Response {
    let mut out = url::form_urlencoded::Serializer::new(String::new());
    out.append_pair("share", "inline");
    for (key, value) in url::form_urlencoded::parse(query.unwrap_or_default().as_bytes()) {
        if matches!(key.as_ref(), "title" | "text" | "url") {
            let value: String = value.chars().take(MAX_FIELD).collect();
            out.append_pair(&key, &value);
        }
    }
    see_other(format!("mail?{}", out.finish()))
}

/// `POST /share-target`: a multipart share the service worker did not take.
/// Its files are not stored on the server (that would need a session, and the
/// person may not be signed in); the app asks to share again.
pub async fn share_post() -> Response {
    see_other("mail?share=failed".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use axum::routing::get;
    use axum::Router;
    use tower::ServiceExt;

    fn app() -> Router {
        Router::new().route("/share-target", get(share_get).post(share_post))
    }

    async fn location(req: Request<Body>) -> String {
        let res = app().oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::SEE_OTHER);
        res.headers()[header::LOCATION].to_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn get_passes_title_text_and_link_to_the_app() {
        let loc = location(
            Request::get("/share-target?title=Hej%20d%C3%A5&text=a%26b&url=https%3A%2F%2Fexample.com%2F%3Fx%3D1&other=no")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(loc, "mail?share=inline&title=Hej+d%C3%A5&text=a%26b&url=https%3A%2F%2Fexample.com%2F%3Fx%3D1");
    }

    #[tokio::test]
    async fn get_without_fields_still_opens_the_app() {
        let loc = location(Request::get("/share-target").body(Body::empty()).unwrap()).await;
        assert_eq!(loc, "mail?share=inline");
    }

    #[tokio::test]
    async fn long_fields_are_cut() {
        let long = "x".repeat(MAX_FIELD + 10);
        let loc = location(Request::get(format!("/share-target?text={long}")).body(Body::empty()).unwrap()).await;
        assert_eq!(loc.len(), "mail?share=inline&text=".len() + MAX_FIELD);
    }

    #[tokio::test]
    async fn post_without_the_service_worker_says_it_failed() {
        let req = Request::post("/share-target")
            .header(header::CONTENT_TYPE, "multipart/form-data; boundary=x")
            .body(Body::from("--x\r\nContent-Disposition: form-data; name=\"text\"\r\n\r\nhi\r\n--x--\r\n"))
            .unwrap();
        assert_eq!(location(req).await, "mail?share=failed");
    }
}
