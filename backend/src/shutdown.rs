//! Graceful shutdown on SIGTERM and SIGINT.
//!
//! `docker stop`, `podman stop` and systemd send SIGTERM and kill the process
//! a while later (10 s for containers). The binary runs as PID 1 in the
//! container (exec-form CMD, no shell or init in between), and PID 1 gets no
//! default signal handling from the kernel, so without a handler SIGTERM did
//! nothing and every stop waited for the SIGKILL.
//!
//! On a signal, [`Shutdown::begin`] is called: the HTTP server stops
//! accepting connections and lets requests in flight finish, WebSockets are
//! closed ("going away", the client reconnects to the next instance), and
//! workers start no new sync cycle or scheduled send. Work already running
//! (a sync cycle, a send: each holds a [`BusyGuard`]) gets the rest of
//! [`GRACE`] to finish; then the databases are checkpointed and the process
//! exits 0.

use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use tokio::sync::{Notify, watch};

/// How long requests and workers get to finish after a signal.
pub const GRACE: Duration = Duration::from_secs(5);

/// A shutdown switch plus a count of work that should finish before exit.
pub struct Shutdown {
    requested: watch::Sender<bool>,
    busy: Arc<(AtomicUsize, Notify)>,
}

impl Default for Shutdown {
    fn default() -> Self {
        Self { requested: watch::channel(false).0, busy: Arc::new((AtomicUsize::new(0), Notify::new())) }
    }
}

/// Held while a piece of work runs that should not be cut off (a sync cycle,
/// a send); [`Shutdown::drained`] waits for the last one to be dropped.
pub struct BusyGuard(Arc<(AtomicUsize, Notify)>);

impl Drop for BusyGuard {
    fn drop(&mut self) {
        if self.0.0.fetch_sub(1, Ordering::SeqCst) == 1 {
            self.0.1.notify_waiters();
        }
    }
}

impl Shutdown {
    /// Start shutting down (idempotent).
    pub fn begin(&self) {
        self.requested.send_replace(true);
    }

    pub fn is_requested(&self) -> bool {
        *self.requested.borrow()
    }

    /// Resolves once shutdown has begun (at once if it already has).
    pub fn requested(&self) -> impl Future<Output = ()> + Send + 'static {
        let mut rx = self.requested.subscribe();
        async move {
            let _ = rx.wait_for(|v| *v).await;
        }
    }

    /// Mark work as running until the guard is dropped.
    pub fn busy(&self) -> BusyGuard {
        self.busy.0.fetch_add(1, Ordering::SeqCst);
        BusyGuard(self.busy.clone())
    }

    /// Wait until no [`BusyGuard`] is held, at most `limit`. True when drained.
    pub async fn drained(&self, limit: Duration) -> bool {
        let wait = async {
            loop {
                let notified = self.busy.1.notified();
                if self.busy.0.load(Ordering::SeqCst) == 0 {
                    return;
                }
                notified.await;
            }
        };
        tokio::time::timeout(limit, wait).await.is_ok()
    }
}

static GLOBAL: OnceLock<Shutdown> = OnceLock::new();

/// The process-wide switch.
pub fn global() -> &'static Shutdown {
    GLOBAL.get_or_init(Shutdown::default)
}

/// Shorthand for `global().is_requested()`, for workers deciding whether to
/// start more work.
pub fn is_requested() -> bool {
    GLOBAL.get().is_some_and(Shutdown::is_requested)
}

/// Shorthand for `global().busy()`.
pub fn busy() -> BusyGuard {
    global().busy()
}

/// Install the SIGTERM and SIGINT handlers now (from here on the signals no
/// longer kill the process) and return a future that resolves with the name
/// of the first one that arrives.
pub fn listen() -> std::io::Result<impl Future<Output = &'static str> + Send + 'static> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate())?;
        let mut int = signal(SignalKind::interrupt())?;
        Ok(async move {
            tokio::select! {
                _ = term.recv() => "SIGTERM",
                _ = int.recv() => "SIGINT",
            }
        })
    }
    #[cfg(not(unix))]
    {
        Ok(async move {
            let _ = tokio::signal::ctrl_c().await;
            "SIGINT"
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn requested_resolves_after_begin_and_at_once_afterwards() {
        let s = Shutdown::default();
        let waiting = tokio::spawn(s.requested());
        tokio::task::yield_now().await;
        assert!(!waiting.is_finished());
        assert!(!s.is_requested());
        s.begin();
        tokio::time::timeout(Duration::from_secs(1), waiting).await.expect("resolves").unwrap();
        assert!(s.is_requested());
        tokio::time::timeout(Duration::from_secs(1), s.requested()).await.expect("already requested");
    }

    #[tokio::test]
    async fn drained_waits_for_busy_work_and_gives_up_after_the_limit() {
        let s = Shutdown::default();
        assert!(s.drained(Duration::from_millis(10)).await, "nothing running");

        let guard = s.busy();
        assert!(!s.drained(Duration::from_millis(50)).await, "still busy at the limit");

        let release = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            drop(guard);
        });
        let started = std::time::Instant::now();
        assert!(s.drained(Duration::from_secs(5)).await);
        assert!(started.elapsed() < Duration::from_secs(2));
        release.await.unwrap();
    }

    #[tokio::test]
    async fn listen_resolves_on_sigterm() {
        let signal = listen().expect("handlers install");
        // SAFETY: getpid/kill have no memory-safety preconditions; the
        // handler above is installed, so SIGTERM does not end the test run.
        unsafe { libc::kill(libc::getpid(), libc::SIGTERM) };
        let name = tokio::time::timeout(Duration::from_secs(2), signal).await.expect("signal seen");
        assert_eq!(name, "SIGTERM");
    }
}
