//! "The other side" for testing external Matrix accounts in Rave (track D):
//! users on a throwaway test homeserver with cross-signing, key backup and a
//! recovery key, an encrypted DM with history, and a second device of the
//! user that answers or starts emoji verification. Test use only.
//!
//! `ext-seed HS SERVER DIR`: register alice and bob (registration token in
//!   DIR/token), give both cross-signing; alice's first device ("Element
//!   (test)") sets up key backup and a recovery key (DIR/alice.recovery);
//!   an encrypted DM and a plain room with history. Room ids in DIR/rooms.
//! `ext-say DIR WHO ROOM TEXT`, `ext-read DIR WHO ROOM N`,
//! `ext-invite DIR WHO NAME INVITEE` (prints the new room id).
//! `ext-verify DIR WHO SECS [request]`: WHO's first device answers (or with
//!   `request`, starts) a verification with another of WHO's devices:
//!   accepts, prints `EMOJI <symbols>`, confirms, prints `DONE`.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use futures_util::StreamExt;
use matrix_sdk::authentication::matrix::MatrixSession;
use matrix_sdk::config::SyncSettings;
use matrix_sdk::encryption::verification::{SasState, Verification, VerificationRequest, VerificationRequestState};
use matrix_sdk::room::MessagesOptions;
use matrix_sdk::ruma::api::client::account::register;
use matrix_sdk::ruma::api::client::room::create_room::v3::{Request as CreateRoom, RoomPreset};
use matrix_sdk::ruma::api::client::uiaa;
use matrix_sdk::ruma::events::key::verification::request::ToDeviceKeyVerificationRequestEvent;
use matrix_sdk::ruma::events::room::encryption::RoomEncryptionEventContent;
use matrix_sdk::ruma::events::room::message::RoomMessageEventContent;
use matrix_sdk::ruma::events::{AnySyncMessageLikeEvent, AnySyncTimelineEvent, InitialStateEvent};
use matrix_sdk::ruma::{OwnedUserId, RoomId, UserId};
use matrix_sdk::{Client, Room};

fn pw(user: &str) -> String {
    format!("testpass-{user}")
}

async fn build(hs: &str, store: &Path) -> Result<Client> {
    Ok(Client::builder().homeserver_url(hs).sqlite_store(store, None).build().await?)
}

/// Register `user` with the registration token (UIA), ignoring "taken".
async fn register_user(hs: &str, token: &str, user: &str) -> Result<()> {
    let c = Client::builder().homeserver_url(hs).build().await?;
    let mut session = None;
    for attempt in 0..2 {
        let mut req = register::v3::Request::new();
        req.username = Some(user.to_string());
        req.password = Some(pw(user));
        req.inhibit_login = true;
        if attempt > 0 {
            let mut t = uiaa::RegistrationToken::new(token.to_string());
            t.session = session.clone();
            req.auth = Some(uiaa::AuthData::RegistrationToken(t));
        }
        match c.matrix_auth().register(req).await {
            Ok(_) => return Ok(()),
            Err(e) => {
                if let Some(u) = e.as_uiaa_response() {
                    session = u.session.clone();
                    continue;
                }
                if e.to_string().contains("M_USER_IN_USE") || e.to_string().contains("taken") {
                    return Ok(());
                }
                return Err(e.into());
            }
        }
    }
    bail!("registration of {user} failed")
}

/// A fresh device of `user`, its session kept in DIR/<name>.session.
async fn login_device(hs: &str, dir: &Path, user: &str, name: &str, display: &str) -> Result<Client> {
    let store = dir.join(format!("store-{name}"));
    let _ = std::fs::remove_dir_all(&store);
    let c = build(hs, &store).await?;
    c.matrix_auth().login_username(user, &pw(user)).initial_device_display_name(display).send().await.with_context(|| format!("login {user}"))?;
    let s = c.matrix_auth().session().context("no session")?;
    std::fs::write(dir.join(format!("{name}.session")), serde_json::to_vec(&(hs, s))?)?;
    Ok(c)
}

async fn restore(dir: &Path, name: &str) -> Result<Client> {
    let (hs, s): (String, MatrixSession) = serde_json::from_slice(&std::fs::read(dir.join(format!("{name}.session")))?)?;
    let c = build(&hs, &dir.join(format!("store-{name}"))).await?;
    c.restore_session(s).await?;
    Ok(c)
}

async fn cross_sign(c: &Client, user: &str) -> Result<()> {
    if let Err(e) = c.encryption().bootstrap_cross_signing(None).await {
        let Some(r) = e.as_uiaa_response() else { return Err(e.into()) };
        let mut p = uiaa::Password::new(uiaa::UserIdentifier::Matrix(uiaa::MatrixUserIdentifier::new(user.to_owned())), pw(user));
        p.session = r.session.clone();
        c.encryption().bootstrap_cross_signing(Some(uiaa::AuthData::Password(p))).await?;
    }
    Ok(())
}

fn uid(user: &str, server: &str) -> OwnedUserId {
    UserId::parse(format!("@{user}:{server}")).unwrap()
}

async fn create(c: &Client, name: &str, invite: &[OwnedUserId], direct: bool, encrypted: bool) -> Result<Room> {
    let mut req = CreateRoom::new();
    req.name = Some(name.to_string());
    req.invite = invite.to_vec();
    req.is_direct = direct;
    req.preset = Some(if direct { RoomPreset::TrustedPrivateChat } else { RoomPreset::PrivateChat });
    if encrypted {
        req.initial_state = vec![InitialStateEvent::with_empty_state_key(RoomEncryptionEventContent::with_recommended_defaults()).to_raw_any()];
    }
    Ok(c.create_room(req).await?)
}

async fn syncs(c: &Client, n: usize) -> Result<()> {
    for _ in 0..n {
        c.sync_once(SyncSettings::default().timeout(Duration::from_secs(1))).await?;
    }
    Ok(())
}

pub async fn seed(hs: &str, server: &str, dir: PathBuf) -> Result<()> {
    std::fs::create_dir_all(&dir)?;
    let token = std::fs::read_to_string(dir.join("token")).context("DIR/token")?.trim().to_string();
    for u in ["alice", "bob"] {
        register_user(hs, &token, u).await?;
    }
    let alice = login_device(hs, &dir, "alice", "alice-a", "Element (test)").await?;
    let bob = login_device(hs, &dir, "bob", "bob", "Element (bob)").await?;
    syncs(&alice, 1).await?;
    syncs(&bob, 1).await?;
    cross_sign(&alice, "alice").await?;
    cross_sign(&bob, "bob").await?;
    let key = alice.encryption().recovery().enable().wait_for_backups_to_upload().await?;
    std::fs::write(dir.join("alice.recovery"), &key)?;
    eprintln!("alice: cross-signing, backup and recovery key set up");

    let dm = create(&alice, "DM bob", &[uid("bob", server)], true, true).await?;
    let plain = create(&alice, "Plain room", &[uid("bob", server)], false, false).await?;
    syncs(&bob, 1).await?;
    bob.join_room_by_id(dm.room_id()).await?;
    bob.join_room_by_id(plain.room_id()).await?;
    syncs(&alice, 2).await?;
    syncs(&bob, 2).await?;
    for i in 0..5 {
        let a = alice.get_room(dm.room_id()).context("dm")?;
        a.send(RoomMessageEventContent::text_plain(format!("History from alice #{i}"))).await?;
        let b = bob.get_room(dm.room_id()).context("dm")?;
        b.send(RoomMessageEventContent::text_plain(format!("History from bob #{i}"))).await?;
    }
    bob.get_room(plain.room_id()).context("plain")?.send(RoomMessageEventContent::text_plain("Plain hello")).await?;
    // alice's device gets bob's room keys and backs them up.
    syncs(&alice, 4).await?;
    alice.encryption().backups().wait_for_steady_state().await?;
    std::fs::write(dir.join("rooms"), format!("dm {}\nplain {}\n", dm.room_id(), plain.room_id()))?;
    eprintln!("seeded; backup {:?}", alice.encryption().backups().state());
    Ok(())
}

fn room<'a>(c: &Client, id: &'a str) -> Result<Room> {
    c.get_room(<&RoomId>::try_from(id)?).context("not in that room")
}

pub async fn say(dir: PathBuf, who: &str, room_id: &str, text: &str) -> Result<()> {
    let c = restore(&dir, who).await?;
    syncs(&c, 2).await?;
    let r = room(&c, room_id)?;
    let resp = r.send(RoomMessageEventContent::text_plain(text)).await?;
    println!("{}", resp.response.event_id);
    syncs(&c, 1).await?;
    Ok(())
}

pub async fn read(dir: PathBuf, who: &str, room_id: &str, n: u32) -> Result<()> {
    let c = restore(&dir, who).await?;
    syncs(&c, 3).await?;
    let r = room(&c, room_id)?;
    let mut opts = MessagesOptions::backward();
    opts.limit = n.into();
    let msgs = r.messages(opts).await?;
    for ev in msgs.chunk.iter().rev() {
        match ev.raw().deserialize() {
            Ok(AnySyncTimelineEvent::MessageLike(AnySyncMessageLikeEvent::RoomMessage(m))) => {
                let body = m.as_original().map(|o| o.content.body().to_string()).unwrap_or_default();
                println!("{} {}", m.sender(), body);
            }
            Ok(AnySyncTimelineEvent::MessageLike(AnySyncMessageLikeEvent::RoomEncrypted(e))) => println!("{} <undecrypted>", e.sender()),
            _ => {}
        }
    }
    Ok(())
}

pub async fn invite(dir: PathBuf, who: &str, name: &str, invitee: &str) -> Result<()> {
    let c = restore(&dir, who).await?;
    syncs(&c, 1).await?;
    let r = create(&c, name, &[UserId::parse(invitee)?], false, true).await?;
    println!("{}", r.room_id());
    Ok(())
}

/// Answer (or start) a verification with another device of the same user.
pub async fn verify(dir: PathBuf, who: &str, secs: u64, start: bool) -> Result<()> {
    let c = restore(&dir, who).await?;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<VerificationRequest>();
    c.add_event_handler(move |ev: ToDeviceKeyVerificationRequestEvent, client: Client| {
        let tx = tx.clone();
        async move {
            if let Some(r) = client.encryption().get_verification_request(&ev.sender, &ev.content.transaction_id).await {
                let _ = tx.send(r);
            }
        }
    });
    let sync = {
        let c = c.clone();
        tokio::spawn(async move { c.sync(SyncSettings::default().timeout(Duration::from_secs(2))).await })
    };
    let deadline = Instant::now() + Duration::from_secs(secs);
    let request = if start {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let me = c.user_id().context("user")?.to_owned();
        let id = c.encryption().get_user_identity(&me).await?.context("no identity")?;
        let r = id.request_verification().await?;
        println!("REQUESTED");
        r
    } else {
        let r = tokio::time::timeout_at(deadline.into(), rx.recv()).await.context("no request came")?.context("closed")?;
        println!("REQUEST from {}", r.other_user_id());
        r.accept().await?;
        r
    };
    let mut changes = request.changes();
    let sas = loop {
        match request.state() {
            VerificationRequestState::Transitioned { verification: Verification::SasV1(s) } => break s,
            VerificationRequestState::Cancelled(i) => bail!("cancelled: {}", i.reason()),
            _ => {}
        }
        tokio::time::timeout_at(deadline.into(), changes.next()).await.context("timed out waiting for SAS")?;
    };
    if matches!(sas.state(), SasState::Started { .. }) {
        sas.accept().await?;
    }
    let mut sc = sas.changes();
    let mut confirmed = false;
    loop {
        match sas.state() {
            SasState::KeysExchanged { .. } if !confirmed => {
                confirmed = true;
                let e: Vec<&str> = sas.emoji().context("no emoji")?.iter().map(|e| e.symbol).collect();
                println!("EMOJI {}", e.join(" "));
                std::fs::write(dir.join("emoji"), e.join(" "))?;
                sas.confirm().await?;
            }
            SasState::Done { .. } => {
                println!("DONE");
                break;
            }
            SasState::Cancelled(i) => bail!("cancelled: {}", i.reason()),
            _ => {}
        }
        tokio::time::timeout_at(deadline.into(), sc.next()).await.context("timed out in SAS")?;
    }
    // Stay a moment to answer the new device's secret requests.
    tokio::time::sleep(Duration::from_secs(8)).await;
    sync.abort();
    Ok(())
}
