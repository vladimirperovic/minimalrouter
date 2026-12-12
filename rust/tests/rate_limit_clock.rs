//! Persistent sessions and login rate limits across wall clock changes.
//!
//! The GitHub lab moved the router's clock two hours forward and back again.
//! A login recorded in between opened a window that stayed "in the future",
//! so the source was refused until real time caught up with it. A limiter
//! must treat a window that starts after "now" as expired.

use std::sync::Arc;

use minimalrouter::auth_persistent::{PersistentRateLimiter, PersistentSessionManager};
use minimalrouter::config::SQLiteStore;
use minimalrouter::goish::time::{Duration, Time};

fn with_store(name: &str, test: impl FnOnce(Arc<SQLiteStore>)) {
    let dir = std::env::temp_dir().join(format!("mr-rate-clock-{}-{}-{}", name, std::process::id(), Time::now().unix_nano()));
    test(Arc::new(SQLiteStore::new_file_store(dir.to_str().unwrap()).unwrap()));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn restarted_sessions_cannot_gain_time_from_a_clock_step_back() {
    with_store("sessions", |store| {
        store.set_admin_hash("synthetic").unwrap();
        let generation = store.get_auth_generation().unwrap();
        let now = Time::now();
        let future = now.add(Duration::hours(2));
        store.create_session("created-later", "synthetic", false, generation, future, future).unwrap();
        store.create_session("seen-later", "synthetic", false, generation, now, future).unwrap();
        let manager = PersistentSessionManager::new(store.clone());
        for id in ["created-later", "seen-later"] {
            assert!(manager.validate_session(id).is_err());
            assert!(store.get_session(id).is_err());
        }
    });
}

#[test]
fn restored_and_cached_sessions_respect_revocation_and_idle_expiry() {
    with_store("revocation", |store| {
        store.set_admin_hash("synthetic").unwrap();
        let generation = store.get_auth_generation().unwrap();
        let first = PersistentSessionManager::new(store.clone());
        let user = first.create_session_with_mode(true).unwrap();
        assert!(first.validate_session(&user.id).unwrap().read_only);
        drop(first);

        let manager = PersistentSessionManager::new(store.clone());
        assert_eq!(manager.validate_session(&user.id).unwrap().csrf_token, user.csrf_token);
        manager.destroy_session(&user.id).unwrap();
        assert!(manager.validate_session(&user.id).is_err());
        assert!(store.get_session(&user.id).is_err());

        let old = Time::now().add(Duration::minutes(-31));
        store.create_session("idle", "synthetic", false, generation, old, old).unwrap();
        assert!(manager.validate_session("idle").is_err());
        let admin = manager.create_session_with_generation(false, generation).unwrap();
        store.set_admin_hash("changed").unwrap();
        assert!(manager.validate_session(&admin.id).is_err());
        assert!(manager.create_session_with_generation(false, generation).is_err());
        let current = manager.create_session_with_mode(false).unwrap();
        manager.destroy_all_sessions().unwrap();
        assert!(manager.validate_session(&current.id).is_err());
        assert!(store.get_session(&current.id).is_err());
    });
}

#[test]
fn a_window_opened_in_the_future_does_not_lock_the_source_out() {
    with_store("future", |store| {
        store.set_rate_limit_bucket("10.0.0.7", 5, Time::now().add(Duration::hours(2))).unwrap();
        // A new limiter has no cache, as after a restart: it reads the bucket back
        // from the database, without a monotonic reading.
        let limiter = PersistentRateLimiter::new(store, 5, Duration::secs(60));
        assert!(limiter.allow("10.0.0.7"), "a bucket dated two hours ahead must count as expired");
        assert!(limiter.allow("10.0.0.7"));
    });
}

#[test]
fn a_full_open_window_still_refuses() {
    with_store("open", |store| {
        store.set_rate_limit_bucket("10.0.0.8", 5, Time::now().add(Duration::secs(-10))).unwrap();
        let limiter = PersistentRateLimiter::new(store, 5, Duration::secs(60));
        assert!(!limiter.allow("10.0.0.8"), "five attempts in the last ten seconds are over the limit");
        assert!(!limiter.allow("10.0.0.8"));
    });
}

#[test]
fn the_limit_applies_and_a_different_source_is_independent() {
    with_store("limit", |store| {
        let limiter = PersistentRateLimiter::new(store, 3, Duration::secs(60));
        assert!(limiter.allow("10.0.0.9") && limiter.allow("10.0.0.9") && limiter.allow("10.0.0.9"));
        assert!(!limiter.allow("10.0.0.9"));
        assert!(limiter.allow("10.0.0.10"));
    });
}
