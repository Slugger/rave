//! Users as a whole: shutting one down (all their in-memory state, workers
//! and open files) and recording sign-ins in the server database.

pub mod directory;
pub mod gate;
pub mod shutdown;

use crate::db::server::{self, ServerDb};

/// A sign-in passed every check: note it in the server database. A failure
/// costs only the record, so it is logged, never returned.
pub(crate) async fn record_login(server_db: &ServerDb, login: &str, user_hash: &str) {
    let (login, user_hash) = (login.to_string(), user_hash.to_string());
    let now = chrono::Utc::now().timestamp();
    if let Err(e) = server::with_server_db(server_db, move |c| server::record_login(c, &login, &user_hash, now)).await {
        tracing::warn!(error = %e, "Could not record the sign-in in the server database");
    }
}
