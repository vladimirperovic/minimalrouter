//! SQLite-backed sessions and login rate limits (Go `auth/persistent`).
//! Sessions carry the credential generation they were issued under, so a
//! password or TOTP change revokes every older session, including after a
//! restart.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration as StdDuration;

use crate::auth::{ABSOLUTE_TIMEOUT, ErrGenerationChanged, ErrUnauthorized, IDLE_TIMEOUT, Session, generate_random_hex};
use crate::config::SQLiteStore;
use crate::goish::errors::Result;
use crate::goish::time::{Duration, Time};

const SESSION_LAST_SEEN_PERSIST_INTERVAL: Duration = Duration::MINUTE;

struct CachedSession {
    session: Session,
    last_persisted: Option<Time>,
}

impl CachedSession {
    fn new(session: Session) -> Self {
        Self { last_persisted: Some(session.last_seen), session }
    }

    /// Authorization uses the in-memory value. SQLite is the fallback after a
    /// restart and can lag by at most one interval after a successful write.
    fn touch(&mut self, now: Time) -> bool {
        self.session.last_seen = now;
        if self.last_persisted.is_some_and(|last| now.sub(&last) < SESSION_LAST_SEEN_PERSIST_INTERVAL) {
            return false;
        }
        self.last_persisted = Some(now);
        true
    }
}

type Sessions = HashMap<String, CachedSession>;

pub struct PersistentSessionManager {
    store: Arc<SQLiteStore>,
    sessions: Mutex<Sessions>,
    pub secure_cookies: bool,
}

impl PersistentSessionManager {
    pub fn new(store: Arc<SQLiteStore>) -> Arc<PersistentSessionManager> {
        Self::with_secure_cookies(store, true)
    }

    /// `secure = false` exists only for a loopback-only preview over HTTP.
    pub fn with_secure_cookies(store: Arc<SQLiteStore>, secure: bool) -> Arc<PersistentSessionManager> {
        let manager = Arc::new(Self { store, sessions: Mutex::new(HashMap::new()), secure_cookies: secure });
        let weak = Arc::downgrade(&manager);
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(StdDuration::from_secs(300));
                let Some(manager) = weak.upgrade() else { return };
                manager.cleanup();
            }
        });
        manager
    }

    fn lock(&self) -> MutexGuard<'_, Sessions> {
        self.sessions.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn cleanup(&self) {
        {
            let mut sessions = self.lock();
            let now = Time::now();
            sessions.retain(|_, entry| !entry.session.expired_at(&now));
        }
        // A live session may have been touched since its last durable write.
        // Only garbage collection gets this allowance, never authorization.
        let _ = self.store.clean_expired_sessions(IDLE_TIMEOUT + SESSION_LAST_SEEN_PERSIST_INTERVAL, ABSOLUTE_TIMEOUT);
    }

    fn persist_last_seen(&self, id: &str, last_seen: Time) {
        if self.store.update_session_last_seen(id, last_seen).is_ok() {
            return;
        }
        // Let the next request retry without cancelling a newer reservation.
        if let Some(entry) = self.lock().get_mut(id)
            && entry.last_persisted == Some(last_seen)
        {
            entry.last_persisted = None;
        }
    }

    pub fn create_session_with_mode(&self, read_only: bool) -> Option<Session> {
        let generation = self.store.get_auth_generation().ok()?;
        self.create_session_with_generation(read_only, generation).ok()
    }

    /// Issues a session only if `expected_generation`, read with the hash the
    /// caller just verified, is still current.
    pub fn create_session_with_generation(&self, read_only: bool, expected_generation: u64) -> Result<Session> {
        let id = generate_random_hex(32)?;
        let csrf_token = generate_random_hex(32)?;
        // Serialize both writes with logout so a revoked session cannot be
        // reinserted in the cache between the database write and publication.
        let mut sessions = self.lock();
        let now = Time::now();
        if !self.store.create_session_if_generation_current(&id, &csrf_token, read_only, expected_generation, now, now)? {
            return Err(ErrGenerationChanged.into());
        }
        let session = Session { id, csrf_token, read_only, auth_generation: expected_generation, created_at: now, last_seen: now };
        sessions.insert(session.id.clone(), CachedSession::new(session.clone()));
        Ok(session)
    }

    pub fn validate_session(&self, id: &str) -> Result<Session> {
        if id.is_empty() {
            return Err(ErrUnauthorized.into());
        }
        // Durable loads and cache insertion share the revocation lock, so a
        // concurrent miss cannot restore a deleted session.
        let (session, persist_due) = {
            let mut sessions = self.lock();
            self.validate_locked(&mut sessions, id)?
        };
        if persist_due {
            self.persist_last_seen(id, session.last_seen);
        }
        Ok(session)
    }

    fn validate_locked(&self, sessions: &mut Sessions, id: &str) -> Result<(Session, bool)> {
        let entry = match sessions.get_mut(id) {
            Some(entry) => entry,
            None => {
                let (csrf_token, read_only, auth_generation, created_at, last_seen) = self.store.get_session(id).map_err(|_| ErrUnauthorized)?;
                let session = Session { id: id.to_owned(), csrf_token, read_only, auth_generation, created_at, last_seen };
                sessions.entry(id.to_owned()).or_insert_with(|| CachedSession::new(session))
            }
        };
        let current = self.store.get_auth_generation().map_err(|_| ErrUnauthorized)?;
        let now = Time::now();
        if entry.session.auth_generation != current || entry.session.expired_at(&now) {
            sessions.remove(id);
            let _ = self.store.delete_session(id);
            return Err(ErrUnauthorized.into());
        }
        let due = entry.touch(now);
        Ok((entry.session.clone(), due))
    }

    /// A failed durable delete leaves the cache intact for a logout retry.
    pub fn destroy_session(&self, id: &str) -> Result<()> {
        if !id.is_empty() {
            let mut sessions = self.lock();
            self.store.delete_session(id)?;
            sessions.remove(id);
        }
        Ok(())
    }

    pub fn destroy_all_sessions(&self) -> Result<()> {
        let mut sessions = self.lock();
        self.store.delete_all_sessions()?;
        sessions.clear();
        Ok(())
    }
}

/// Login rate limits that survive a restart.
pub struct PersistentRateLimiter {
    store: Arc<SQLiteStore>,
    limit: i64,
    window: Duration,
    cache: Mutex<HashMap<String, (i64, Time)>>,
}

impl PersistentRateLimiter {
    pub fn new(store: Arc<SQLiteStore>, limit: i64, window: Duration) -> Arc<PersistentRateLimiter> {
        let limiter = Arc::new(PersistentRateLimiter { store, limit, window, cache: Mutex::new(HashMap::new()) });
        let weak = Arc::downgrade(&limiter);
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(StdDuration::from_secs(120));
                let Some(limiter) = weak.upgrade() else { return };
                let now = Time::now();
                limiter.cache.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, (_, first)| now.sub(first) <= limiter.window);
                let _ = limiter.store.clean_expired_rate_limit_buckets(limiter.window);
            }
        });
        limiter
    }

    pub fn allow(&self, ip: &str) -> bool {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        let now = Time::now();
        if let Some((attempts, first_seen)) = cache.get_mut(ip) {
            // A window that starts after "now" means the wall clock was stepped back
            // since it opened (the value came from the database, without a monotonic
            // reading); counting it as still open would lock the source out for the
            // size of the step.
            if now.sub(first_seen) > self.window || now.before(first_seen) {
                *attempts = 1;
                *first_seen = now;
                return self.store.set_rate_limit_bucket(ip, 1, now).is_ok();
            }
            if *attempts >= self.limit {
                return false;
            }
            *attempts += 1;
            return self.store.set_rate_limit_bucket(ip, *attempts, *first_seen).is_ok();
        }
        match self.store.get_rate_limit_bucket(ip) {
            Err(err) if !crate::goish::errors::is::<crate::config::ErrNoRows>(&err) => false,
            Err(_) => {
                cache.insert(ip.to_string(), (1, now));
                self.store.set_rate_limit_bucket(ip, 1, now).is_ok()
            }
            Ok((_, window_start)) if now.sub(&window_start) > self.window || now.before(&window_start) => {
                cache.insert(ip.to_string(), (1, now));
                self.store.set_rate_limit_bucket(ip, 1, now).is_ok()
            }
            Ok((attempts, window_start)) if attempts >= self.limit => {
                cache.insert(ip.to_string(), (attempts, window_start));
                false
            }
            Ok((attempts, window_start)) => {
                cache.insert(ip.to_string(), (attempts + 1, window_start));
                self.store.set_rate_limit_bucket(ip, attempts + 1, window_start).is_ok()
            }
        }
    }
}
