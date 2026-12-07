//! The server stops cleanly and quickly on SIGTERM (`docker stop`,
//! `podman stop`, systemd): it runs as PID 1 in the image, where nothing
//! else would end it before the SIGKILL.

use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[test]
fn sigterm_stops_the_server_within_a_second_with_exit_code_0() {
    let data = tempfile::tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_rav-email-server"))
        .env_clear()
        .env("DATA_DIR", data.path())
        .env("STATIC_DIR", data.path())
        .env("HOST", "127.0.0.1")
        .env("PORT", "0")
        .env("IMAP_HOST", "127.0.0.1")
        .env("BACKGROUND_WATCH", "false")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("server starts");

    // Wait until it listens (its log line on stdout).
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        let line = lines.next().expect("server exited before listening").unwrap();
        if line.contains("rav-email server starting") {
            break;
        }
        assert!(Instant::now() < deadline, "server did not start");
    }
    // Keep draining stdout so the server never blocks on a full pipe.
    let drain = std::thread::spawn(move || lines.map_while(Result::ok).collect::<Vec<_>>());

    let sent = Instant::now();
    // SAFETY: kill has no memory-safety preconditions.
    assert_eq!(unsafe { libc::kill(child.id() as libc::pid_t, libc::SIGTERM) }, 0);
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if sent.elapsed() > Duration::from_secs(5) {
            let _ = child.kill();
            panic!("still running 5 s after SIGTERM");
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let took = sent.elapsed();
    assert!(status.success(), "exit status {status:?}");
    assert!(took < Duration::from_secs(1), "took {took:?}");
    let log = drain.join().unwrap();
    assert!(log.iter().any(|l| l.contains("rav-email server stopped")), "{log:?}");
}
