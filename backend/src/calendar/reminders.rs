//! Calendar reminders as push notifications: every minute, the reminders of
//! subscribed users' Google events that came due since the last check are
//! pushed (see `google::due_reminders` and `web_push::WebPush::push_reminder`).

use std::sync::Arc;
use std::time::Duration;

use crate::db;

/// Start the reminder loop when both Web Push and Google calendars are set up.
pub fn spawn(pool: Arc<db::pool::DbPoolManager>) {
    let (Some(push), Some(google)) = (crate::web_push::global().cloned(), crate::calendar::google::global().cloned()) else {
        return;
    };
    tokio::spawn(async move {
        // After a restart, catch up on the last minute and a half only.
        let mut last = chrono::Utc::now().timestamp() - 90;
        let mut tick: u64 = 0;
        loop {
            // Wake just after each full minute, when reminders fall due.
            let now = chrono::Utc::now();
            let wait = 60 - now.timestamp().rem_euclid(60) + 1;
            tokio::time::sleep(Duration::from_secs(wait as u64)).await;
            let now = chrono::Utc::now().timestamp();
            for user in push.subscribed_users() {
                // Keep the events fresh also when nobody has the calendar open,
                // so moved and new meetings remind on time.
                if tick.is_multiple_of(10) {
                    google.sync_soon(Arc::clone(&pool), &user);
                }
                let due = db::pool::with_user_db(&pool, &user, move |conn| crate::calendar::google::due_reminders(conn, last, now))
                    .await
                    .unwrap_or_default();
                for r in due {
                    if let Err(e) = push.push_reminder(&user, &r).await {
                        tracing::warn!(error = %e, "Calendar reminder push failed");
                    }
                }
            }
            last = now;
            tick += 1;
        }
    });
}
