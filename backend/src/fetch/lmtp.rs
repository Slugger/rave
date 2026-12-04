//! A small LMTP client (RFC 2033) for one message to one recipient: Dovecot's
//! LMTP then delivers it like any incoming mail (Sieve, quota, duplicates).

use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

/// How a delivery ended.
#[derive(Debug, PartialEq)]
pub enum LmtpOutcome {
    Delivered,
    /// 4xx: try again later (the server is busy, the mailbox locked, ...).
    TempFail(String),
    /// 5xx: the server will not take this message (too big, over quota, ...).
    Rejected(String),
}

const TIMEOUT: Duration = Duration::from_secs(120);

/// Deliver `message` to `recipient` over LMTP at `host:port`. Connection
/// failures are errors (try again later), refusals are outcomes.
pub async fn deliver(host: &str, port: u16, sender: &str, recipient: &str, message: &[u8]) -> Result<LmtpOutcome, String> {
    let stream = tokio::time::timeout(Duration::from_secs(15), tokio::net::TcpStream::connect((host, port)))
        .await
        .map_err(|_| "LMTP connect timed out".to_string())?
        .map_err(|e| format!("LMTP connect failed: {e}"))?;
    tokio::time::timeout(TIMEOUT, session(stream, sender, recipient, message))
        .await
        .map_err(|_| "LMTP timed out".to_string())?
}

/// One reply: its code and text (all lines of a multi-line reply).
async fn reply<R: AsyncRead + Unpin>(r: &mut BufReader<R>) -> Result<(u16, String), String> {
    let mut text = String::new();
    loop {
        let mut line = String::new();
        let n = r.read_line(&mut line).await.map_err(|e| format!("LMTP read: {e}"))?;
        if n == 0 {
            return Err("LMTP server closed the connection".into());
        }
        let line = line.trim_end();
        if line.len() < 3 {
            return Err(format!("LMTP: bad reply {line:?}"));
        }
        let code: u16 = line[..3].parse().map_err(|_| format!("LMTP: bad reply {line:?}"))?;
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(line.get(4..).unwrap_or(""));
        if line.as_bytes().get(3) != Some(&b'-') {
            return Ok((code, text));
        }
    }
}

fn refusal(code: u16, text: String) -> LmtpOutcome {
    let msg = format!("{code} {text}");
    if code >= 500 { LmtpOutcome::Rejected(msg) } else { LmtpOutcome::TempFail(msg) }
}

/// An address for MAIL FROM / RCPT TO: no brackets, spaces or line breaks.
fn clean_addr(a: &str) -> String {
    a.chars().filter(|c| !c.is_whitespace() && !matches!(c, '<' | '>')).collect()
}

/// The message as DATA: CRLF line ends, leading dots doubled, ending in `.`.
pub fn dot_stuff(message: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(message.len() + 64);
    let mut at_line_start = true;
    let mut i = 0;
    while i < message.len() {
        let b = message[i];
        if at_line_start && b == b'.' {
            out.push(b'.');
        }
        match b {
            b'\r' if message.get(i + 1) == Some(&b'\n') => {
                out.extend_from_slice(b"\r\n");
                i += 1;
                at_line_start = true;
            }
            b'\n' | b'\r' => {
                out.extend_from_slice(b"\r\n");
                at_line_start = true;
            }
            _ => {
                out.push(b);
                at_line_start = false;
            }
        }
        i += 1;
    }
    if !at_line_start {
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b".\r\n");
    out
}

pub async fn session<S: AsyncRead + AsyncWrite + Unpin>(
    stream: S,
    sender: &str,
    recipient: &str,
    message: &[u8],
) -> Result<LmtpOutcome, String> {
    let (read, mut write) = tokio::io::split(stream);
    let mut r = BufReader::new(read);
    let (code, text) = reply(&mut r).await?;
    if code != 220 {
        return Ok(refusal(code, text));
    }
    let host = "rave";
    let commands = [
        format!("LHLO {host}\r\n"),
        format!("MAIL FROM:<{}>\r\n", clean_addr(sender)),
        format!("RCPT TO:<{}>\r\n", clean_addr(recipient)),
    ];
    for cmd in &commands {
        write.write_all(cmd.as_bytes()).await.map_err(|e| format!("LMTP write: {e}"))?;
        let (code, text) = reply(&mut r).await?;
        if !(200..300).contains(&code) {
            let _ = write.write_all(b"QUIT\r\n").await;
            return Ok(refusal(code, text));
        }
    }
    write.write_all(b"DATA\r\n").await.map_err(|e| format!("LMTP write: {e}"))?;
    let (code, text) = reply(&mut r).await?;
    if code != 354 {
        let _ = write.write_all(b"QUIT\r\n").await;
        return Ok(refusal(code, text));
    }
    write.write_all(&dot_stuff(message)).await.map_err(|e| format!("LMTP write: {e}"))?;
    write.flush().await.map_err(|e| format!("LMTP write: {e}"))?;
    // One reply per accepted recipient: here exactly one.
    let (code, text) = reply(&mut r).await?;
    let _ = write.write_all(b"QUIT\r\n").await;
    Ok(if (200..300).contains(&code) { LmtpOutcome::Delivered } else { refusal(code, text) })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    /// A fake LMTP server on a local port. It answers like Dovecot, takes one
    /// message and sends what it got (the commands, then the DATA) back over
    /// the channel. `final_reply` is its answer after DATA.
    pub async fn fake_server(final_reply: &'static str) -> (u16, tokio::sync::mpsc::UnboundedReceiver<(Vec<String>, Vec<u8>)>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        tokio::spawn(async move {
            loop {
                let Ok((sock, _)) = listener.accept().await else { return };
                let tx = tx.clone();
                tokio::spawn(async move {
                    let (read, mut write) = tokio::io::split(sock);
                    let mut r = BufReader::new(read);
                    write.write_all(b"220 fake Dovecot LMTP ready\r\n").await.unwrap();
                    let mut commands = Vec::new();
                    let mut data = Vec::new();
                    loop {
                        let mut line = String::new();
                        if r.read_line(&mut line).await.unwrap_or(0) == 0 {
                            break;
                        }
                        let cmd = line.trim_end().to_string();
                        commands.push(cmd.clone());
                        let upper = cmd.to_ascii_uppercase();
                        if upper.starts_with("LHLO") {
                            write.write_all(b"250-fake\r\n250-PIPELINING\r\n250 ENHANCEDSTATUSCODES\r\n").await.unwrap();
                        } else if upper.starts_with("RCPT") && upper.contains("NOBODY") {
                            write.write_all(b"550 5.1.1 <nobody> User doesn't exist\r\n").await.unwrap();
                        } else if upper.starts_with("DATA") {
                            write.write_all(b"354 OK\r\n").await.unwrap();
                            loop {
                                let mut l = Vec::new();
                                let mut byte = [0u8; 1];
                                while r.read_exact(&mut byte).await.is_ok() {
                                    l.push(byte[0]);
                                    if byte[0] == b'\n' {
                                        break;
                                    }
                                }
                                if l == b".\r\n" || l.is_empty() {
                                    break;
                                }
                                data.extend_from_slice(&l);
                            }
                            write.write_all(final_reply.as_bytes()).await.unwrap();
                        } else if upper.starts_with("QUIT") {
                            let _ = write.write_all(b"221 bye\r\n").await;
                            break;
                        } else {
                            write.write_all(b"250 2.1.0 OK\r\n").await.unwrap();
                        }
                    }
                    let _ = tx.send((commands, data));
                });
            }
        });
        (port, rx)
    }

    #[test]
    fn dot_stuffing_and_line_ends() {
        assert_eq!(dot_stuff(b"a\n.b\r\n..c"), b"a\r\n..b\r\n...c\r\n.\r\n".to_vec());
        assert_eq!(dot_stuff(b"x\r\n"), b"x\r\n.\r\n".to_vec());
    }

    #[tokio::test]
    async fn delivers_to_a_fake_lmtp_server() {
        let (port, mut rx) = fake_server("250 2.0.0 <anna@demo> Saved\r\n").await;
        let msg = b"From: a@b\r\nSubject: hi\r\n\r\n.hidden dot\r\nbye\r\n";
        let out = deliver("127.0.0.1", port, "a@b", "anna@demo", msg).await.unwrap();
        assert_eq!(out, LmtpOutcome::Delivered);
        let (commands, data) = rx.recv().await.unwrap();
        assert_eq!(commands[0], "LHLO rave");
        assert_eq!(commands[1], "MAIL FROM:<a@b>");
        assert_eq!(commands[2], "RCPT TO:<anna@demo>");
        assert_eq!(commands[3], "DATA");
        assert_eq!(data, b"From: a@b\r\nSubject: hi\r\n\r\n..hidden dot\r\nbye\r\n".to_vec());
    }

    #[tokio::test]
    async fn refusals_are_told_apart() {
        let (port, _rx) = fake_server("452 4.2.2 Mailbox is full\r\n").await;
        let out = deliver("127.0.0.1", port, "", "anna@demo", b"x\r\n").await.unwrap();
        assert!(matches!(out, LmtpOutcome::TempFail(ref m) if m.starts_with("452")));
        let (port, _rx) = fake_server("552 5.2.2 Quota exceeded\r\n").await;
        let out = deliver("127.0.0.1", port, "", "anna@demo", b"x\r\n").await.unwrap();
        assert!(matches!(out, LmtpOutcome::Rejected(ref m) if m.starts_with("552")));
        let (port, _rx) = fake_server("250 ok\r\n").await;
        let out = deliver("127.0.0.1", port, "", "nobody@demo", b"x\r\n").await.unwrap();
        assert!(matches!(out, LmtpOutcome::Rejected(ref m) if m.starts_with("550")));
        // Nothing listening: an error, to be tried again.
        let closed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = closed.local_addr().unwrap().port();
        drop(closed);
        assert!(deliver("127.0.0.1", port, "", "anna@demo", b"x").await.is_err());
    }
}
