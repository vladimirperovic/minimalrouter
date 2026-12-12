//! Reproducible control-plane load tests. All data stays in a disposable database.
use minimalrouter::accounting::{Counter, DNSDailyCount, DNSDailyKey, DNSFlush, DNSHourlyKey, DNSQuery, Store};
use minimalrouter::api::Server;
use minimalrouter::apply::{ApplyRequest, ApplyResponse, Client, Engine};
use minimalrouter::auth::{RateLimiter, SESSION_COOKIE_NAME};
use minimalrouter::auth_persistent::PersistentSessionManager;
use minimalrouter::config::{SQLiteStore, default_config};
use minimalrouter::goish::errors::Result;
use minimalrouter::goish::time::{Duration as GoDuration, Time};
use minimalrouter::httpd::{Request, ResponseBody, Router};
use serde_json::Value;
use std::sync::Arc;
use std::time::{Duration, Instant};
use std::{fs, path::PathBuf};

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("mr-capacity-{}-{}-{id}", std::process::id(), Time::now().unix_nano()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn dir(&self) -> &str {
        self.0.to_str().unwrap()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct NoApply;
impl Client for NoApply {
    fn apply(&self, _: Instant, _: &ApplyRequest) -> Result<ApplyResponse> {
        panic!("read-only load test reached the privileged helper")
    }
}

fn address(i: usize) -> String {
    format!("10.23.{}.{}", i / 250, 1 + i % 250)
}

fn counters(count: usize, bytes: u64) -> Vec<Counter> {
    (0..count).map(|i| Counter { address: address(i), bytes }).collect()
}

struct Fixture {
    router: Router,
    sessions: Arc<PersistentSessionManager>,
    traffic: Arc<Store>,
    _scratch: Scratch,
}

impl Fixture {
    fn new() -> Self {
        let dir = Scratch::new();
        let store = Arc::new(SQLiteStore::new_file_store(dir.dir()).unwrap());
        let mut cfg = default_config();
        cfg.revision = store.get_latest_config().unwrap().revision + 1;
        cfg.accounting.enabled = true;
        store.commit_initial_setup(cfg.clone(), "synthetic").unwrap();
        let engine = Engine::with_client(cfg, Some(store.clone()), Arc::new(NoApply));
        let sessions = PersistentSessionManager::new(store.clone());
        let server = Server::with_auth(engine, sessions.clone(), RateLimiter::new(10, Duration::from_secs(60)), "synthetic", Some(store));
        let traffic = Arc::new(Store::open(dir.dir()).unwrap());
        server.configure_accounting_store(Some(traffic.clone()));
        let mut router = Router::new();
        server.register_routes(&mut router);
        Self { router, sessions, traffic, _scratch: dir }
    }

    fn get(&self, id: &str, path: &str) -> Value {
        let mut body = std::io::Cursor::new(Vec::new());
        let mut request = Request::synthetic("GET", path, &mut body, 0);
        request.headers.set("Cookie", format!("{SESSION_COOKIE_NAME}={id}"));
        let response = self.router.dispatch(&mut request);
        assert_eq!(response.status, 200, "{path}");
        let ResponseBody::Bytes(data) = response.body else { panic!("expected JSON") };
        serde_json::from_slice(&data).unwrap()
    }
}

#[test]
fn inventory_signals_partial_activity_without_losing_monthly_totals() {
    for count in [500, 512, 1000] {
        let fixture = Fixture::new();
        let session = fixture.sessions.create_session_with_mode(true).unwrap();
        let now = Time::now_utc();
        let started = Instant::now();
        let first = counters(count, 100);
        let second = counters(count, 123);
        fixture.traffic.record(now, &first, &first, 3, 1).unwrap();
        fixture.traffic.record(now, &second, &second, 3, 1).unwrap();
        // A repeated sample must not double-count the same counters.
        fixture.traffic.record(now, &second, &second, 3, 1).unwrap();
        let inventory = fixture.get(&session.id, "/api/v1/network/devices");
        assert_eq!(inventory["activity"]["truncated"], count > 512);
        assert_eq!(inventory["activity"]["devices"].as_array().unwrap().len(), count.min(512));
        let totals = fixture.get(&session.id, "/api/v1/accounting?months=1");
        assert_eq!(totals["months"][0]["devices"].as_array().unwrap().len(), count);
        assert_eq!(totals["months"][0]["total_bytes"], count * 246);
        println!("devices={count} sample_and_query_ms={}", started.elapsed().as_millis());
    }
}

#[test]
#[ignore = "explicit disk-backed million-row capacity test"]
fn million_dns_rows_survive_reopen_and_prune_consistently() {
    let dir = Scratch::new();
    let now = Time::date_utc(2026, 10, 31).add(GoDuration::hours(12));
    let store = Store::open(dir.dir()).unwrap();
    let start = Instant::now();
    for offset in (0..50).rev() {
        let stamp = now.add(GoDuration::hours(-24 * offset));
        let day = stamp.unix() - 43200;
        let mut batch = DNSFlush::default();
        batch.observed_hours.insert(stamp.unix(), true);
        for i in 0..1000 {
            let addr = address(i);
            batch.hourly.insert(DNSHourlyKey { hour: stamp.unix(), address: addr.clone() }, 20);
            for j in 0..20 {
                batch.daily.insert(
                    DNSDailyKey { day, address: addr.clone(), site: format!("host-{j}.example.org") },
                    DNSDailyCount { lookups: 1, first_seen: stamp.unix(), last_seen: stamp.unix() },
                );
            }
        }
        assert_eq!(batch.daily.len(), 20_000);
        store.record_dns(stamp, &batch).unwrap();
    }
    drop(store);
    let store = Store::open(dir.dir()).unwrap();
    println!("dns_rows=1000000 insert_ms={}", start.elapsed().as_millis());
    let query = DNSQuery { period: "30d".into(), ..Default::default() };
    store.prune_dns(now, 90).unwrap();
    let start = Instant::now();
    for (end, expected) in [(now, 600_000), (now.add(GoDuration::hours(-30 * 24)), 400_000)] {
        let report = store.dns_activity(end, &query).unwrap();
        assert_eq!(report.total_lookups, expected);
        assert_eq!(report.site_count, 20);
        assert_eq!(report.unitemized_lookups, 0);
        assert_eq!(report.devices.len(), 100);
    }
    let one = DNSQuery { device: address(999), ..query.clone() };
    assert_eq!(store.dns_activity(now, &one).unwrap().total_lookups, 600);
    println!("dns_queries_ms={}", start.elapsed().as_millis());
    store.prune_dns(now, 7).unwrap();
    assert_eq!(store.dns_activity(now, &query).unwrap().total_lookups, 140_000);
    store.clear_dns().unwrap();
    assert!(!store.has_dns_history().unwrap());
}

#[test]
#[ignore = "run with tools/soak.py to monitor process resource use"]
fn continuous_authenticated_reads() {
    let seconds = std::env::var("MR_SOAK_SECONDS").expect("set MR_SOAK_SECONDS").parse::<u64>().unwrap();
    assert!((1..=259200).contains(&seconds));
    let fixture = Fixture::new();
    let start = Instant::now();
    let duration = Duration::from_secs(seconds);
    let mut session = fixture.sessions.create_session_with_mode(true).unwrap();
    let mut issued = Instant::now();
    let mut next_write = Duration::ZERO;
    let mut next_report = Duration::ZERO;
    let mut sweeps = 0_u64;
    let mut writes = 0_u64;
    while start.elapsed() < duration {
        let tick = Instant::now();
        if issued.elapsed() >= Duration::from_secs(3600) {
            fixture.sessions.destroy_session(&session.id).unwrap();
            session = fixture.sessions.create_session_with_mode(true).unwrap();
            issued = Instant::now();
        }
        if start.elapsed() >= next_write {
            writes += 1;
            let sample = counters(1000, 1024 * writes);
            fixture.traffic.record(Time::now_utc(), &sample, &sample, 3, 1).unwrap();
            next_write = start.elapsed() + Duration::from_secs(60);
        }
        let config = fixture.get(&session.id, "/api/v1/config");
        assert_eq!(config["wan"]["password"], "[REDACTED]");
        let devices = fixture.get(&session.id, "/api/v1/network/devices");
        assert_eq!(devices["activity"]["truncated"], true);
        let pending = fixture.get(&session.id, "/api/v1/transactions/pending");
        assert_eq!(pending["pending"], false);
        let usage = fixture.get(&session.id, "/api/v1/accounting?months=2");
        let total: u64 = usage["months"].as_array().unwrap().iter().map(|month| month["total_bytes"].as_u64().unwrap()).sum();
        assert_eq!(total, writes * 2048 * 1000);
        sweeps += 1;
        if start.elapsed() >= next_report {
            println!("elapsed_s={} sweeps={sweeps} writes={writes}", start.elapsed().as_secs());
            next_report += Duration::from_secs(60);
        }
        std::thread::sleep(Duration::from_secs(1).saturating_sub(tick.elapsed()));
    }
    fixture.sessions.destroy_session(&session.id).unwrap();
    println!("elapsed_s={} sweeps={sweeps} writes={writes} finished", start.elapsed().as_secs());
    assert!(sweeps * 10 >= seconds * 9, "insufficient continuous coverage");
}
