//! Password and TOTP guessing inside and around a signed-in session.
//!
//! A stolen session must not become the administrator password, a known
//! password must not make the six-digit code guessable, and a used code must
//! stay used across a restart.

use std::path::PathBuf;
use std::sync::{Arc, LazyLock};
use std::time::Instant;

use hmac::{Hmac, Mac};
use minimalrouter::api::{RateLimiterInterface, Server, SessionManagerInterface};
use minimalrouter::apply::{ApplyRequest, ApplyResponse, Client, Engine};
use minimalrouter::auth_persistent::{PersistentRateLimiter, PersistentSessionManager};
use minimalrouter::config::{AuditQuery, SQLiteStore, default_config};
use minimalrouter::goish::errors::Result;
use minimalrouter::goish::time::{Duration, Time};
use minimalrouter::httpd::{Request, Router};

struct Helper;
impl Client for Helper {
    fn apply(&self, _deadline: Instant, req: &ApplyRequest) -> Result<ApplyResponse> {
        Ok(ApplyResponse { id: req.id.clone(), success: true, verified: true, ..Default::default() })
    }
}

static PASSWORD: LazyLock<String> = LazyLock::new(|| minimalrouter::auth::generate_random_hex(16).unwrap());
static HASH: LazyLock<String> = LazyLock::new(|| minimalrouter::auth::hash_password(&PASSWORD).unwrap());

struct Rig {
    router: Router,
    store: Arc<SQLiteStore>,
    dir: PathBuf,
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

struct Session {
    cookie: String,
    csrf: String,
}

/// A management server over `store`. Building a second one is a restart: it
/// starts without anything the first one kept in memory.
fn serve(store: &Arc<SQLiteStore>) -> Router {
    let engine = Engine::with_client(store.get_latest_config().unwrap(), Some(store.clone()), Arc::new(Helper));
    let sessions: Arc<dyn SessionManagerInterface> = PersistentSessionManager::with_secure_cookies(store.clone(), false);
    // Generous, so that only the limits under test can refuse a request.
    let logins: Arc<dyn RateLimiterInterface> = PersistentRateLimiter::new(store.clone(), 1000, Duration::secs(60));
    let mut router = Router::new();
    Server::with_auth(engine, sessions, logins, &HASH, Some(store.clone())).register_routes(&mut router);
    router
}

fn rig(name: &str) -> Rig {
    let dir = std::env::temp_dir().join(format!("mr-reauth-{name}-{}-{}", std::process::id(), Time::now().unix_nano()));
    let store = Arc::new(SQLiteStore::new_file_store(dir.to_str().unwrap()).unwrap());
    let mut cfg = default_config();
    cfg.revision = store.get_latest_config().unwrap().revision + 1;
    store.commit_initial_setup(cfg, &HASH).unwrap();
    Rig { router: serve(&store), store, dir }
}

fn post(router: &Router, path: &str, session: Option<&Session>, body: serde_json::Value) -> (u16, Option<String>, String, Option<String>) {
    let body = body.to_string();
    let mut cursor = std::io::Cursor::new(body.as_bytes().to_vec());
    let mut request = Request::synthetic("POST", path, &mut cursor, body.len() as u64);
    request.remote_addr = "192.168.1.50:40000".into();
    request.headers.set("Content-Type", "application/json");
    if let Some(session) = session {
        request.headers.set("Cookie", &session.cookie);
        request.headers.set("X-CSRF-Token", &session.csrf);
    }
    let response = router.dispatch(&mut request);
    let header = |name: &str| response.headers.get(name).to_string();
    let some = |value: String| Some(value).filter(|v| !v.is_empty());
    (response.status, some(header("Retry-After")), String::from_utf8_lossy(response.body_bytes()).into_owned(), some(header("Set-Cookie")))
}

/// What the dashboard learns about the session it holds.
fn session_facts(router: &Router, session: &Session) -> serde_json::Value {
    let mut empty = std::io::Cursor::new(Vec::new());
    let mut request = Request::synthetic("GET", "/api/v1/auth/session", &mut empty, 0);
    request.remote_addr = "192.168.1.50:40000".into();
    request.headers.set("Cookie", &session.cookie);
    let response = router.dispatch(&mut request);
    assert_eq!(response.status, 200);
    serde_json::from_slice(response.body_bytes()).unwrap()
}

fn login(router: &Router, body: serde_json::Value) -> (u16, String, Option<Session>) {
    let (status, _, body, cookie) = post(router, "/api/v1/auth/login", None, body);
    let session = (status == 200).then(|| Session {
        cookie: cookie.unwrap().split(';').next().unwrap().to_string(),
        csrf: serde_json::from_str::<serde_json::Value>(&body).unwrap()["csrf_token"].as_str().unwrap().to_string(),
    });
    (status, body, session)
}

fn sign_in(router: &Router) -> Session {
    login(router, serde_json::json!({"password": *PASSWORD})).2.expect("signed in")
}

/// RFC 6238 with the product's parameters, independent of its implementation.
fn totp(secret: &str, step: i64) -> String {
    let key = minimalrouter::auth::base32_decode(secret).unwrap();
    let mut mac = <Hmac<sha1::Sha1> as Mac>::new_from_slice(&key).unwrap();
    mac.update(&((Time::now().unix() / 30 + step) as u64).to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let offset = (digest[19] & 15) as usize;
    let value = u32::from_be_bytes(digest[offset..offset + 4].try_into().unwrap()) & 0x7fff_ffff;
    format!("{:06}", value % 1_000_000)
}

/// Six digits that no currently valid window produces.
fn wrong_code(secret: &str) -> String {
    let valid: Vec<String> = (-3..=3).map(|step| totp(secret, step)).collect();
    (0..).map(|n: u32| format!("{n:06}")).find(|code| !valid.contains(code)).unwrap()
}

fn audit_count(store: &SQLiteStore, kind: &str) -> usize {
    let page = store.query_audit_events(&AuditQuery { limit: 100, ..Default::default() }).unwrap();
    page.events.iter().filter(|e| e.event_type == kind).count()
}

#[test]
fn a_stolen_session_cannot_guess_the_password() {
    let rig = rig("password");
    let stolen = sign_in(&rig.router);
    let administrator = sign_in(&rig.router);
    let wrong = serde_json::json!({"current_password": "not the password"});

    // One budget covers every endpoint that asks for the password again.
    let attempts = [
        ("/api/v1/auth/change-password", serde_json::json!({"old_password": "not the password", "new_password": "a new long password"})),
        ("/api/v1/auth/totp/enroll", wrong.clone()),
        ("/api/v1/auth/totp/disable", wrong.clone()),
        ("/api/v1/auth/totp/enroll", wrong.clone()),
        ("/api/v1/auth/totp/enroll", wrong.clone()),
    ];
    for (path, body) in attempts {
        assert_eq!(post(&rig.router, path, Some(&stolen), body).0, 401, "{path}");
    }
    let (status, retry, _, _) = post(&rig.router, "/api/v1/auth/totp/enroll", Some(&stolen), wrong);
    assert_eq!((status, retry.as_deref()), (429, Some("60")));
    // Even the right password is not checked now, or the answer would tell.
    let right = serde_json::json!({"current_password": *PASSWORD});
    assert_eq!(post(&rig.router, "/api/v1/auth/totp/enroll", Some(&stolen), right.clone()).0, 429);
    assert_eq!(audit_count(&rig.store, "auth.reauthentication_failed"), 5);
    assert!(audit_count(&rig.store, "auth.reauthentication_rate_limited") >= 2);

    // The administrator's own session is not affected.
    for _ in 0..6 {
        assert_eq!(post(&rig.router, "/api/v1/auth/totp/enroll", Some(&administrator), right.clone()).0, 200, "correct passwords are free");
    }
}

#[test]
fn the_dashboard_knows_whether_a_second_factor_is_set() {
    let rig = rig("state");
    let session = sign_in(&rig.router);
    assert_eq!(session_facts(&rig.router, &session)["totp_enabled"], false);
    let (status, _, body, _) = post(&rig.router, "/api/v1/auth/totp/enroll", Some(&session), serde_json::json!({"current_password": *PASSWORD}));
    assert_eq!(status, 200);
    let enrollment: serde_json::Value = serde_json::from_str(&body).unwrap();
    let secret = enrollment["secret"].as_str().unwrap();
    assert!(enrollment["qr_uri"].as_str().unwrap().contains(secret));
    assert!(enrollment["qr_code_data"].as_str().unwrap().starts_with("data:image/png;base64,iVBORw0KGgo"));
    // A secret that is only shown does not count as a second factor.
    assert_eq!(session_facts(&rig.router, &session)["totp_enabled"], false);
    assert_eq!(post(&rig.router, "/api/v1/auth/totp/enable", Some(&session), serde_json::json!({"code": totp(secret, 0)})).0, 200);
    let next = login(&rig.router, serde_json::json!({"password": *PASSWORD, "totp_code": totp(secret, 1)})).2.expect("signed in with both factors");
    assert_eq!(session_facts(&rig.router, &next)["totp_enabled"], true);
}

#[test]
fn a_used_totp_code_stays_used_after_a_restart() {
    let rig = rig("replay");
    let secret = minimalrouter::auth::generate_totp_secret().unwrap();
    rig.store.set_admin_totp_secret(&secret).unwrap();
    let code = totp(&secret, 0);
    let attempt = serde_json::json!({"password": *PASSWORD, "totp_code": code});
    assert_eq!(login(&rig.router, attempt.clone()).0, 200);
    assert_eq!(login(&rig.router, attempt.clone()).0, 401, "replayed at once");
    assert_eq!(login(&serve(&rig.store), attempt).0, 401, "replayed after a restart");
    // The next code still works, so the administrator is not locked out.
    assert_eq!(login(&serve(&rig.store), serde_json::json!({"password": *PASSWORD, "totp_code": totp(&secret, 1)})).0, 200);
}

#[test]
fn a_known_password_does_not_make_the_code_guessable() {
    let rig = rig("totp");
    let secret = minimalrouter::auth::generate_totp_secret().unwrap();
    rig.store.set_admin_totp_secret(&secret).unwrap();
    let guess = serde_json::json!({"password": *PASSWORD, "totp_code": wrong_code(&secret)});
    let (status, refused, _) = login(&rig.router, guess.clone());
    assert_eq!(status, 401);
    for _ in 1..20 {
        assert_eq!(login(&rig.router, guess.clone()).0, 401);
    }
    // Once the budget is spent a valid code gets the same answer as a wrong
    // one: neither the limit nor the correct password may be recognisable.
    let valid = serde_json::json!({"password": *PASSWORD, "totp_code": totp(&secret, 0)});
    assert_eq!(login(&rig.router, valid), (401, refused, None));
    assert_eq!(audit_count(&rig.store, "auth.login_failed"), 21);

    // Changing the credentials (router-recovery over SSH or the console) opens
    // a new budget, so a lockout has a way out besides waiting.
    rig.store.set_admin_hash(&HASH).unwrap();
    rig.store.set_admin_totp_secret(&secret).unwrap();
    assert_eq!(login(&rig.router, serde_json::json!({"password": *PASSWORD, "totp_code": totp(&secret, 1)})).0, 200);
}

impl PartialEq for Session {
    fn eq(&self, other: &Self) -> bool {
        self.cookie == other.cookie
    }
}

impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Session")
    }
}
