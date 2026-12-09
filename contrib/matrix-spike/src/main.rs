//! `matrix-spike seed HS OUTDIR`: users alice, bob, carol and u01..u10 (made
//!   beforehand with register_new_matrix_user, password `testpass-<name>`)
//!   get 30 rooms with alice (10 direct chats, 20 small groups, half of them
//!   encrypted), ~100 messages each and a few attachments. alice's first
//!   device (standing in for Element) sets up cross-signing, key backup and a
//!   recovery key, written to OUTDIR/alice.recovery, and uploads every room
//!   key to the backup.
//! `matrix-spike send HS ROOM COUNT INTERVAL_MS [USER]`: USER (default bob)
//!   sends COUNT messages to ROOM, printing each send time (ms).
//! `matrix-spike rooms HS USER`: the rooms USER is in, id and name.

#![recursion_limit = "256"]

mod ext;

use std::path::PathBuf;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use matrix_sdk::attachment::AttachmentConfig;
use matrix_sdk::config::SyncSettings;
use matrix_sdk::ruma::api::client::uiaa;
use matrix_sdk::ruma::api::client::room::create_room::v3::{Request as CreateRoom, RoomPreset};
use matrix_sdk::ruma::events::room::encryption::RoomEncryptionEventContent;
use matrix_sdk::ruma::events::room::message::RoomMessageEventContent;
use matrix_sdk::ruma::events::InitialStateEvent;
use matrix_sdk::ruma::{OwnedUserId, UserId};
use matrix_sdk::{Client, Room};
use rand::Rng;

const LINES: &[&str] = &[
    "Are we still on for Saturday?",
    "I'll bring the snacks.",
    "Did you see the new release notes?",
    "Running ten minutes late, sorry!",
    "Can you send me the document when you have a moment?",
    "That sounds great, let's do it.",
    "Who is picking up the kids today?",
    "The meeting moved to 3 pm.",
    "Thanks, got it.",
    "Here is the summary from yesterday: we agreed on the plan, the budget stays the same, and we check in again next week.",
    "Haha, yes exactly.",
    "Lunch at the usual place?",
    "I fixed the bug, deploying now.",
    "Remember to water the plants.",
    "Happy birthday! 🎉",
];

async fn login(hs: &str, user: &str, store: Option<PathBuf>, device: &str) -> Result<Client> {
    let mut b = Client::builder().homeserver_url(hs);
    if let Some(p) = store {
        let _ = std::fs::remove_dir_all(&p);
        b = b.sqlite_store(p, None);
    }
    let c = b.build().await?;
    c.matrix_auth()
        .login_username(user, &format!("testpass-{user}"))
        .initial_device_display_name(device)
        .send()
        .await
        .with_context(|| format!("login {user}"))?;
    Ok(c)
}

fn uid(name: &str) -> OwnedUserId {
    UserId::parse(format!("@{name}:test.local")).unwrap()
}

async fn create(alice: &Client, name: &str, members: &[&str], direct: bool, encrypted: bool) -> Result<Room> {
    let mut req = CreateRoom::new();
    req.name = Some(name.to_string());
    req.invite = members.iter().map(|m| uid(m)).collect();
    req.is_direct = direct;
    req.preset = Some(if direct { RoomPreset::TrustedPrivateChat } else { RoomPreset::PrivateChat });
    if encrypted {
        req.initial_state = vec![InitialStateEvent::with_empty_state_key(RoomEncryptionEventContent::with_recommended_defaults()).to_raw_any()];
    }
    Ok(alice.create_room(req).await?)
}

async fn seed(hs: &str, out: PathBuf) -> Result<()> {
    std::fs::create_dir_all(&out)?;
    let t0 = Instant::now();
    let alice = login(hs, "alice", Some(out.join("store-alice")), "Element (simulated)").await?;
    alice.sync_once(SyncSettings::default()).await?;
    // As Element does: cross-signing first (Synapse may ask for the password).
    if let Err(e) = alice.encryption().bootstrap_cross_signing(None).await {
        let Some(r) = e.as_uiaa_response() else { return Err(e.into()) };
        let mut pw = uiaa::Password::new(
            uiaa::UserIdentifier::Matrix(uiaa::MatrixUserIdentifier::new("alice".to_owned())),
            "testpass-alice".to_owned(),
        );
        pw.session = r.session.clone();
        alice.encryption().bootstrap_cross_signing(Some(uiaa::AuthData::Password(pw))).await?;
    }
    let key = alice.encryption().recovery().enable().wait_for_backups_to_upload().await?;
    std::fs::write(out.join("alice.recovery"), &key)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(out.join("alice.recovery"), std::fs::Permissions::from_mode(0o600))?;
    }
    eprintln!("alice: cross-signing, backup and recovery set up ({:?})", t0.elapsed());

    let others = ["bob", "carol", "u01", "u02", "u03", "u04", "u05", "u06", "u07", "u08", "u09", "u10"];
    let mut clients = std::collections::HashMap::new();
    for o in others {
        let c = login(hs, o, Some(out.join(format!("store-{o}"))), "seeder").await?;
        c.sync_once(SyncSettings::default()).await?;
        clients.insert(o, c);
    }

    // 10 direct chats and 20 groups; every second one encrypted.
    let mut plan: Vec<(String, Vec<&str>, bool)> = Vec::new();
    for o in &others[..10] {
        plan.push((format!("DM {o}"), vec![*o], true));
    }
    let groups = [
        "Family", "Book club", "Project Apollo", "Neighbours", "Football team", "Weekend trip", "Kitchen renovation",
        "Board games", "Choir", "Release planning", "Garden", "School parents", "Running group", "Photo club",
        "Design review", "Support rota", "Housing association", "Climbing", "Birthday surprise", "Old classmates",
    ];
    let mut rng = rand::rng();
    for (i, g) in groups.iter().enumerate() {
        let mut members = vec!["bob", "carol"];
        members.push(others[2 + i % 10]);
        plan.push((g.to_string(), members, false));
    }
    let mut rooms = Vec::new();
    for (i, (name, members, direct)) in plan.iter().enumerate() {
        let encrypted = i % 2 == 0;
        let room = create(&alice, name, members, *direct, encrypted).await?;
        for m in members {
            clients[m].join_room_by_id(room.room_id()).await?;
        }
        rooms.push((room.room_id().to_owned(), members.clone(), encrypted));
    }
    eprintln!("{} rooms created ({:?})", rooms.len(), t0.elapsed());
    // Everyone learns about the rooms and members (needed to encrypt).
    alice.sync_once(SyncSettings::default()).await?;
    for c in clients.values() {
        c.sync_once(SyncSettings::default()).await?;
    }

    // ~100 messages per room, mostly from the others, some from alice.
    let mut sent = 0usize;
    for (n, (room_id, members, encrypted)) in rooms.iter().enumerate() {
        let count = 80 + rng.random_range(0..40);
        for k in 0..count {
            let who = if k % 4 == 0 { None } else { Some(members[k % members.len()]) };
            let c = match who {
                Some(m) => &clients[m],
                None => &alice,
            };
            let room = c.get_room(room_id).context("room not known")?;
            let line = LINES[rng.random_range(0..LINES.len())];
            room.send(RoomMessageEventContent::text_plain(format!("{line} (#{k})"))).await?;
            sent += 1;
        }
        // A few attachments.
        if n % 3 == 0 {
            let c = &clients[members[0]];
            let room = c.get_room(room_id).context("room not known")?;
            let size = 50_000 + rng.random_range(0..450_000);
            let data: Vec<u8> = (0..size).map(|_| rng.random()).collect();
            room.send_attachment("data.bin", &"application/octet-stream".parse()?, data, AttachmentConfig::new()).await?;
        }
        eprintln!("room {n}: {count} messages (encrypted: {encrypted}), {sent} in all ({:?})", t0.elapsed());
    }

    // alice's first device receives the room keys and backs them up.
    for _ in 0..5 {
        alice.sync_once(SyncSettings::default().timeout(Duration::from_secs(2))).await?;
    }
    alice.encryption().backups().wait_for_steady_state().await?;
    eprintln!("seeded {sent} messages; backup state {:?} ({:?})", alice.encryption().backups().state(), t0.elapsed());
    Ok(())
}

async fn send(hs: &str, room: &str, count: usize, interval: u64, user: &str) -> Result<()> {
    let c = login(hs, user, Some(std::env::temp_dir().join(format!("spike-send-{user}"))), "sender").await?;
    c.sync_once(SyncSettings::default()).await?;
    let room = c.get_room(<&matrix_sdk::ruma::RoomId>::try_from(room)?).context("not in room")?;
    for i in 0..count {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis();
        let r = room.send(RoomMessageEventContent::text_plain(format!("Latency probe {i}"))).await?;
        let done = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis();
        println!("{i} {} sent_ms={t} acked_ms={done}", r.response.event_id);
        tokio::time::sleep(Duration::from_millis(interval)).await;
    }
    c.logout().await.ok();
    Ok(())
}

async fn rooms(hs: &str, user: &str) -> Result<()> {
    let c = login(hs, user, None, "lister").await?;
    c.sync_once(SyncSettings::default()).await?;
    for r in c.joined_rooms() {
        println!("{} {} encrypted={}", r.room_id(), r.name().unwrap_or_default(), r.latest_encryption_state().await?.is_encrypted());
    }
    c.logout().await.ok();
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let a: Vec<String> = std::env::args().collect();
    match a.get(1).map(String::as_str) {
        Some("seed") => seed(&a[2], PathBuf::from(&a[3])).await,
        Some("send") => send(&a[2], &a[3], a[4].parse()?, a[5].parse()?, a.get(6).map(String::as_str).unwrap_or("bob")).await,
        Some("rooms") => rooms(&a[2], &a[3]).await,
        Some("ext-seed") => ext::seed(&a[2], &a[3], PathBuf::from(&a[4])).await,
        Some("ext-say") => ext::say(PathBuf::from(&a[2]), &a[3], &a[4], &a[5]).await,
        Some("ext-read") => ext::read(PathBuf::from(&a[2]), &a[3], &a[4], a[5].parse()?).await,
        Some("ext-invite") => ext::invite(PathBuf::from(&a[2]), &a[3], &a[4], &a[5]).await,
        Some("ext-verify") => ext::verify(PathBuf::from(&a[2]), &a[3], a[4].parse()?, a.get(5).is_some_and(|s| s == "request")).await,
        _ => anyhow::bail!("usage: matrix-spike seed HS OUTDIR | send HS ROOM COUNT INTERVAL_MS [USER] | rooms HS USER"),
    }
}
