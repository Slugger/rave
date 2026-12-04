//! Attachment names and contents for the search index: which attachments go
//! to Tika, the text that comes back (capped per message), and what to record
//! about the message (indexed, try again later, or wait for Tika).

use std::time::Instant;

use crate::imap::types::ImapAttachment;
use crate::search::engine::{AttachmentFields, AttachmentText};
use crate::search::tika::{Tika, TikaError, effective_type};

/// Most attachment text indexed per message.
pub const MAX_TEXT_PER_MESSAGE: usize = 1024 * 1024;

/// What became of a message's attachments.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// Every attachment that should be read was read (or cannot be read at
    /// all): `count` of them gave text.
    Done { count: u32 },
    /// Some attachment failed in a way worth another try (timeout, Tika
    /// error): retry later with backoff. Text extracted so far is indexed.
    Retry { count: u32 },
    /// Tika is down, or time ran out before the attachments were read: not
    /// the message's fault, nothing is recorded and it is done later.
    Deferred,
}

/// The names of the attachments worth indexing: those with a file name,
/// except images embedded in the HTML (they have a Content-ID).
pub fn attachment_names(attachments: &[ImapAttachment]) -> Vec<String> {
    attachments
        .iter()
        .filter(|a| !(a.content_id.is_some() && a.content_type.to_ascii_lowercase().starts_with("image/")))
        .filter_map(|a| a.filename.as_deref().map(str::trim).filter(|n| !n.is_empty()).map(str::to_string))
        .collect()
}

/// Whether the attachment goes to Tika (type allowed, size within limits).
pub fn wanted(tika: &Tika, content_type: &str, filename: Option<&str>, size: u64) -> bool {
    tika.allows(&effective_type(content_type, filename), size)
}

/// Read the attachments Tika should see. `deadline`: no new attachment is
/// started after it, and one still running then is abandoned (`Deferred`).
pub async fn extract(tika: &Tika, attachments: &[ImapAttachment], deadline: Instant) -> (AttachmentFields, Outcome) {
    let names = attachment_names(attachments);
    if tika.paused() {
        return (AttachmentFields { names, texts: None }, Outcome::Deferred);
    }
    let mut texts: Vec<AttachmentText> = Vec::new();
    let mut used = 0usize;
    let mut retry = false;
    for (i, a) in attachments.iter().enumerate() {
        let ct = effective_type(&a.content_type, a.filename.as_deref());
        if !tika.allows(&ct, a.data.len() as u64) {
            continue;
        }
        let room = MAX_TEXT_PER_MESSAGE.saturating_sub(used);
        if room < 64 {
            break;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return (AttachmentFields { names, texts: None }, Outcome::Deferred);
        }
        let name = a.filename.clone().unwrap_or_else(|| format!("attachment-{}", i + 1));
        match tokio::time::timeout(left, tika.extract(&a.data, &ct, room)).await {
            Err(_) => return (AttachmentFields { names, texts: None }, Outcome::Deferred),
            Ok(Ok(text)) => {
                if !text.is_empty() {
                    used += text.len() + 1;
                    texts.push(AttachmentText { name, text });
                }
            }
            Ok(Err(TikaError::Down(_))) => return (AttachmentFields { names, texts: None }, Outcome::Deferred),
            Ok(Err(e @ TikaError::Unreadable(_))) => {
                tracing::debug!(attachment = %name, error = %e, "Attachment skipped");
            }
            Ok(Err(e)) => {
                tracing::info!(attachment = %name, error = %e, "Attachment text extraction failed; will retry");
                retry = true;
            }
        }
    }
    let count = texts.len() as u32;
    let outcome = if retry { Outcome::Retry { count } } else { Outcome::Done { count } };
    (AttachmentFields { names, texts: Some(texts) }, outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::tika::tests::{FakeTika, dead_url, fake_tika, tika};
    use std::sync::atomic::Ordering;
    use std::time::Duration;

    pub(crate) fn att(name: &str, ct: &str, data: &[u8]) -> ImapAttachment {
        ImapAttachment { filename: Some(name.to_string()), content_type: ct.to_string(), size: data.len(), data: data.to_vec(), content_id: None }
    }

    fn later() -> Instant {
        Instant::now() + Duration::from_secs(10)
    }

    #[tokio::test]
    async fn only_allowed_types_and_sizes_are_sent() {
        let (url, hits) = fake_tika(FakeTika::Echo).await;
        let t = crate::search::tika::Tika::new(&url, 100, Duration::from_secs(2), None).unwrap();
        let attachments = vec![
            att("offert.pdf", "application/pdf", b"pdf words"),
            att("photo.jpg", "image/jpeg", b"jpeg"),
            att("big.pdf", "application/pdf", &[b'a'; 200]),
            att("notes.docx", "application/octet-stream", b"docx words"),
            ImapAttachment { filename: Some("logo.png".into()), content_type: "image/png".into(), size: 3, data: b"png".to_vec(), content_id: Some("logo".into()) },
        ];
        let (fields, outcome) = extract(&t, &attachments, later()).await;
        assert_eq!(outcome, Outcome::Done { count: 2 });
        assert_eq!(hits.load(Ordering::SeqCst), 2, "the image and the oversized PDF stay here");
        assert_eq!(fields.names, ["offert.pdf", "photo.jpg", "big.pdf", "notes.docx"], "embedded images are not listed");
        let texts = fields.texts.unwrap();
        assert_eq!(texts[0].name, "offert.pdf");
        assert_eq!(texts[0].text, "extracted: pdf words");
        assert_eq!(texts[1].name, "notes.docx");
    }

    #[tokio::test]
    async fn failures_decide_retry_or_deferral() {
        let attachments = vec![att("a.pdf", "application/pdf", b"x")];
        let (url, _) = fake_tika(FakeTika::Status(422)).await;
        assert_eq!(extract(&tika(&url), &attachments, later()).await.1, Outcome::Done { count: 0 });
        let (url, _) = fake_tika(FakeTika::Status(500)).await;
        assert_eq!(extract(&tika(&url), &attachments, later()).await.1, Outcome::Retry { count: 0 });
        let (url, _) = fake_tika(FakeTika::Slow(Duration::from_secs(5))).await;
        let slow = crate::search::tika::Tika::new(&url, 1024, Duration::from_millis(200), None).unwrap();
        assert_eq!(extract(&slow, &attachments, later()).await.1, Outcome::Retry { count: 0 });
        // Past the deadline the attachment is left for later, not counted as a failure.
        let (url, _) = fake_tika(FakeTika::Slow(Duration::from_secs(5))).await;
        let deadline = Instant::now() + Duration::from_millis(200);
        assert_eq!(extract(&tika(&url), &attachments, deadline).await.1, Outcome::Deferred);
        // Tika down: deferred, and the next message does not even try.
        let down = tika(&dead_url().await);
        let (fields, outcome) = extract(&down, &attachments, later()).await;
        assert_eq!(outcome, Outcome::Deferred);
        assert!(fields.texts.is_none(), "existing text is kept");
        assert_eq!(fields.names, ["a.pdf"], "names are indexed anyway");
        assert!(down.paused());
    }
}
