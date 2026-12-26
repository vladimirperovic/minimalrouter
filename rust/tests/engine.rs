//! Transaction engine behaviour, ported from the Go apply package tests.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use minimalrouter::apply::{ApplyRequest, ApplyResponse, Client, Engine, State, op, preview_transition};
use minimalrouter::config::{SQLiteStore, SystemConfig, default_config};
use minimalrouter::errorf;
use minimalrouter::goish::errors::Result;

/// Replies with scripted outcomes (the last one repeats) and records requests.
struct ScriptedClient {
    script: Mutex<VecDeque<std::result::Result<ApplyResponse, String>>>,
    last: Mutex<std::result::Result<ApplyResponse, String>>,
    requests: Mutex<Vec<ApplyRequest>>,
    delay: Duration,
}

impl ScriptedClient {
    fn ok() -> Arc<ScriptedClient> {
        Self::new(vec![Ok(ApplyResponse { success: true, verified: true, ..Default::default() })])
    }

    fn new(script: Vec<std::result::Result<ApplyResponse, String>>) -> Arc<ScriptedClient> {
        let last = script.last().cloned().unwrap();
        Arc::new(ScriptedClient { script: Mutex::new(script.into()), last: Mutex::new(last), requests: Mutex::new(Vec::new()), delay: Duration::ZERO })
    }

    fn ops(&self) -> Vec<String> {
        self.requests.lock().unwrap().iter().map(|r| r.op.as_str().to_string()).collect()
    }
}

impl Client for ScriptedClient {
    fn apply(&self, _deadline: Instant, req: &ApplyRequest) -> Result<ApplyResponse> {
        self.requests.lock().unwrap().push(req.clone());
        std::thread::sleep(self.delay);
        let next = {
            let mut script = self.script.lock().unwrap();
            match script.pop_front() {
                Some(item) => {
                    *self.last.lock().unwrap() = item.clone();
                    item
                }
                None => self.last.lock().unwrap().clone(),
            }
        };
        match next {
            Ok(mut resp) => {
                resp.id = req.id.clone();
                Ok(resp)
            }
            Err(e) => Err(errorf!("{}", e)),
        }
    }
}

fn ok() -> std::result::Result<ApplyResponse, String> {
    Ok(ApplyResponse { success: true, verified: true, ..Default::default() })
}

fn temp_store() -> (Arc<SQLiteStore>, std::path::PathBuf) {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let seq = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("mr-engine-{}-{}-{seq}", std::process::id(), minimalrouter::goish::time::Time::now().unix_nano()));
    std::fs::create_dir(&dir).unwrap();
    let store = SQLiteStore::new(dir.to_str().unwrap()).unwrap();
    (Arc::new(store), dir)
}

#[test]
fn only_a_committed_disable_clears_traffic_even_between_collections() {
    use minimalrouter::accounting::{Counter, Store};
    use minimalrouter::goish::time::Time;

    let (db, dir) = temp_store();
    let mut initial = db.get_latest_config().unwrap();
    initial.accounting.enabled = true;
    initial.revision += 1;
    db.save_config(&initial).unwrap();
    let engine = Engine::with_client(initial.clone(), Some(db.clone()), ScriptedClient::ok());
    let traffic = Store::open(dir.to_str().unwrap()).unwrap().with_config(db.clone());
    let counters = [Counter { address: "192.0.2.8".into(), bytes: 125 }];
    traffic.record(Time::now(), &counters, &[], 13, initial.revision).unwrap();
    let mut off = gateway_move(&initial);
    off.accounting.enabled = false;
    engine.process_transaction("temporary", off.clone()).1.unwrap();
    assert_eq!(traffic.months(1).unwrap()[0].total_bytes, 125);
    assert_eq!(engine.rollback_transaction("temporary").unwrap().current_state, State::RolledBack);
    assert_eq!(traffic.months(1).unwrap()[0].total_bytes, 125);
    engine.process_transaction("confirmed", off).1.unwrap();
    engine.confirm_transaction("confirmed").1.unwrap();
    let mut again = engine.get_current_config();
    again.accounting.enabled = true;
    engine.process_transaction("again", again).1.unwrap();
    assert!(db.get_latest_config().unwrap().accounting.enabled);
    drop((engine, traffic, db));

    // The first read after a restart must finish deletion before returning.
    let db = Arc::new(SQLiteStore::new(dir.to_str().unwrap()).unwrap());
    let traffic = Store::open(dir.to_str().unwrap()).unwrap().with_config(db.clone());
    assert!(traffic.months(1).unwrap().is_empty());
    traffic.record(Time::now(), &counters, &[], 13, initial.revision).unwrap();
    assert!(traffic.device_activity(Time::now()).unwrap().is_empty());
    traffic.record(Time::now(), &counters, &[], 13, db.get_latest_config().unwrap().revision).unwrap();
    assert_eq!(traffic.months(1).unwrap()[0].total_bytes, 125);
    drop((traffic, db));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn committed_canonical_metadata_is_identical_after_reload() {
    for confirmed in [false, true] {
        let (store, dir) = temp_store();
        let initial = store.get_latest_config().unwrap();
        let client = ScriptedClient::ok();
        let engine = Engine::with_client(initial.clone(), Some(store.clone()), client.clone());
        let mut candidate = if confirmed { gateway_move(&initial) } else { initial };
        candidate.system.hostname = "canonical-metadata".into();
        let (tx, result) = engine.process_transaction("tx-canonical-metadata", candidate);
        result.unwrap();
        if confirmed {
            assert_eq!(tx.current_state, State::AwaitingConfirmation);
            engine.confirm_transaction(&tx.id).1.unwrap();
        } else {
            assert_eq!(tx.current_state, State::Committed);
        }
        let current = engine.get_current_config();
        let durable = store.get_latest_config().unwrap();
        assert_eq!(current.updated_at, durable.updated_at, "confirmed={confirmed}: commit changed the canonical timestamp");
        assert_eq!(current, durable);
        let reloaded = Engine::with_client(durable, Some(store.clone()), client);
        assert_eq!(current, reloaded.get_current_config());
        drop(reloaded);
        drop(engine);
        drop(store);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

fn gateway_move(cfg: &SystemConfig) -> SystemConfig {
    let mut next = cfg.clone();
    next.lan.ip_address = "192.168.1.2".into();
    next.lan.cidr = "192.168.1.2/24".into();
    next
}

#[test]
fn first_setup_persists_the_exact_revision_verified_by_the_helper() {
    let (store, dir) = temp_store();
    let initial = store.get_latest_config().unwrap();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), Some(store.clone()), client.clone());
    let commit = |cfg: &SystemConfig| store.commit_initial_setup(cfg.clone(), "test-hash");
    let (tx, result) = engine.process_initial_setup("tx-setup", initial, &commit);
    result.unwrap();
    let durable = store.get_latest_config().unwrap();
    assert_eq!(durable.updated_at, tx.config.updated_at);
    assert_eq!(durable, client.requests.lock().unwrap()[0].config);
    assert_eq!(durable, engine.get_current_config());
    drop(engine);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn independent_writers_cannot_both_save_the_same_revision() {
    let (store, dir) = temp_store();
    let initial = store.get_latest_config().unwrap();
    let writers: Vec<_> = (0..4).map(|_| SQLiteStore::new(dir.to_str().unwrap()).unwrap()).collect();
    let ready = std::sync::Barrier::new(writers.len());
    let results = std::thread::scope(|scope| {
        let mut tasks = Vec::new();
        for (i, writer) in writers.into_iter().enumerate() {
            let mut candidate = initial.clone();
            candidate.revision += 1;
            candidate.system.hostname = format!("candidate-{i}");
            let ready = &ready;
            tasks.push(scope.spawn(move || {
                ready.wait();
                writer.save_config(candidate)
            }));
        }
        tasks.into_iter().map(|task| task.join().unwrap()).collect::<Vec<_>>()
    });
    let durable = store.get_latest_config().unwrap();
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert!(results.iter().filter_map(|r| r.as_ref().err()).all(|e| e.to_string().contains("advance exactly once")));
    assert_eq!(durable.revision, initial.revision + 1);
    assert_eq!(durable.system.hostname, format!("candidate-{}", results.iter().position(Result::is_ok).unwrap()));
}

#[test]
fn rejected_second_save_preserves_the_pending_transaction_status() {
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    engine.process_transaction("pending", gateway_move(&initial)).1.unwrap();
    let (rejected, result) = engine.process_transaction("second", initial);
    assert!(result.is_err());
    assert_eq!(rejected.current_state, State::Rejected);
    assert_eq!(engine.get_status().active_transaction_id, "pending");
    assert_eq!(engine.get_status().active_state, Some(State::AwaitingConfirmation));
    assert_eq!(client.ops(), vec!["APPLY_ALL"]);
    engine.confirm_transaction("pending").1.unwrap();
}

#[test]
fn readers_keep_a_consistent_snapshot_across_confirmation() {
    let initial = default_config();
    let engine = Engine::with_client(initial.clone(), None, ScriptedClient::ok());
    let before = engine.config_snapshot();
    assert!(!engine.has_pending_transaction());
    engine.process_transaction("snapshot", gateway_move(&initial)).1.unwrap();
    let (current, pending) = engine.config_with_pending();
    let candidate = pending.unwrap();
    assert!(engine.has_pending_transaction());
    assert!(Arc::ptr_eq(&before, &current));
    assert!(Arc::ptr_eq(&candidate.config, &engine.get_pending_transaction().unwrap().config));
    engine.confirm_transaction("snapshot").1.unwrap();
    let (after, pending) = engine.config_with_pending();
    assert!(pending.is_none());
    assert!(!engine.has_pending_transaction());
    assert_eq!(candidate.current_state, State::AwaitingConfirmation);
    assert!(candidate.confirmation_deadline.is_some());
    assert!(Arc::ptr_eq(&candidate.config, &after));
    assert_eq!(*before, initial);
    assert_eq!(after.revision, before.revision + 1);
    assert_eq!(after.lan.ip_address, "192.168.1.2");
    assert!(Arc::ptr_eq(&after, &engine.config_snapshot()));
    assert_eq!(*after, engine.get_current_config());
}

#[test]
fn transaction_lifecycle_requires_confirmation_then_commits() {
    let (store, dir) = temp_store();
    let mut initial = default_config();
    initial.trusted_networks = vec!["192.168.1.0/24".to_string(), "10.0.0.0/24".to_string()].into();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), Some(store), client.clone());

    let (tx, result) = engine.process_transaction("tx-test-1", gateway_move(&initial));
    result.unwrap();
    assert_eq!(tx.current_state, State::AwaitingConfirmation);
    assert_eq!(tx.config.revision, initial.revision + 1);
    assert!(tx.confirmation_deadline.is_some());

    let (tx, result) = engine.confirm_transaction("tx-test-1");
    result.unwrap();
    assert_eq!(tx.unwrap().current_state, State::Committed);
    assert_eq!(client.ops(), vec!["APPLY_ALL", "COMMIT_CONFIRMED", "RECONCILE"]);
    let requests = client.requests.lock().unwrap();
    assert!(requests.iter().all(|r| r.config.revision == initial.revision + 1));
    assert!(requests[1].skip_wan_verify);
    assert_eq!(engine.get_current_config().lan.ip_address, "192.168.1.2");
    drop(engine);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn manual_rollback_restores_only_the_named_pending_change() {
    let (store, dir) = temp_store();
    let initial = store.get_latest_config().unwrap();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), Some(store.clone()), client.clone());
    engine.process_transaction("first", gateway_move(&initial)).1.unwrap();
    let tx = engine.rollback_transaction("first").unwrap();
    assert_eq!(tx.current_state, State::RolledBack);
    assert!(tx.error.is_empty() && tx.confirmation_deadline.is_none() && tx.confirmed_at.is_none());
    assert_eq!(engine.get_status().active_state, Some(State::RolledBack));
    assert!(engine.get_pending_transaction().is_none());
    assert!(engine.confirm_transaction("first").1.is_err());
    assert!(engine.rollback_transaction("first").is_none());
    assert_eq!(client.ops(), ["APPLY_ALL", "APPLY_ALL"]);
    assert_eq!(client.requests.lock().unwrap()[1].config, initial);
    assert_eq!(engine.get_current_config(), initial);
    assert_eq!(store.get_latest_config().unwrap(), initial);
    let events = store.query_audit_events(&minimalrouter::config::AuditQuery { limit: 20, ..Default::default() }).unwrap();
    let event = events.events.iter().find(|e| e.event_type == "config.transaction" && e.details["phase"] == "manual_rollback").unwrap();
    assert_eq!(event.details["transaction_id"], "first");
    assert_eq!(event.details["state"], "RolledBack");
    assert_eq!(event.details["has_error"], "false");

    engine.process_transaction("second", gateway_move(&initial)).1.unwrap();
    assert!(engine.rollback_transaction("first").is_none());
    assert_eq!(engine.get_pending_transaction().unwrap().id, "second");
    assert_eq!(client.ops().len(), 3);
    engine.confirm_transaction("second").1.unwrap();
    assert!(engine.rollback_transaction("second").is_none());
    drop(engine);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn confirmation_and_manual_rollback_have_one_winner() {
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let (candidate, result) = engine.process_transaction("race", gateway_move(&initial));
    result.unwrap();
    let start = std::sync::Barrier::new(2);
    let (confirmed, restored) = std::thread::scope(|scope| {
        let confirm = scope.spawn(|| {
            start.wait();
            engine.confirm_transaction("race").1.is_ok()
        });
        start.wait();
        let restored = engine.rollback_transaction("race").is_some();
        (confirm.join().unwrap(), restored)
    });
    assert_ne!(confirmed, restored);
    assert!(engine.get_pending_transaction().is_none());
    if confirmed {
        assert_eq!(engine.config_snapshot(), candidate.config);
        assert_eq!(client.ops(), ["APPLY_ALL", "COMMIT_CONFIRMED", "RECONCILE"]);
    } else {
        assert_eq!(engine.get_current_config(), initial);
        assert_eq!(client.ops(), ["APPLY_ALL", "APPLY_ALL"]);
    }
}

#[test]
fn unverified_manual_rollback_blocks_confirmation_and_keeps_the_timer() {
    let initial = default_config();
    let refused = Ok(ApplyResponse { recovery_required: true, error: "private helper diagnostics".into(), ..Default::default() });
    let client = ScriptedClient::new(vec![ok(), refused, ok()]);
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let (candidate, result) = engine.process_transaction("undo", gateway_move(&initial));
    result.unwrap();
    let tx = engine.rollback_transaction("undo").unwrap();
    assert_eq!(tx.current_state, State::RecoveryRequired);
    assert!(!tx.error.contains("private helper diagnostics"));
    assert_eq!(engine.get_pending_transaction().unwrap().confirmation_deadline, candidate.confirmation_deadline);
    assert!(engine.get_status().recovery_required);
    assert!(engine.confirm_transaction("undo").1.is_err());
    assert!(engine.rollback_transaction("undo").is_none());
    assert_eq!(client.ops().len(), 2);
    assert_eq!(engine.get_current_config(), initial);
    if std::env::var("MINIMALROUTER_SLOW_TESTS").is_ok() {
        std::thread::sleep(Duration::from_secs(92));
        assert_eq!(client.requests.lock().unwrap()[2].id, "undo-timeout-rollback-1");
    } else {
        engine.reconcile(Instant::now() + Duration::from_secs(5)).unwrap();
    }
    assert_eq!(client.ops(), ["APPLY_ALL", "APPLY_ALL", "RECONCILE"]);
    assert_eq!(client.requests.lock().unwrap()[2].config, initial);
    assert_eq!(engine.get_status().active_state, Some(State::RolledBack));
    assert!(!engine.get_status().recovery_required);
    assert!(engine.get_pending_transaction().is_none());
}

#[test]
fn confirmation_retry_after_commit_only_finishes_the_helper_acknowledgement() {
    let (store, dir) = temp_store();
    let initial = store.get_latest_config().unwrap();
    let client = ScriptedClient::new(vec![ok(), Ok(ApplyResponse { error: "acknowledgement failed".into(), ..Default::default() }), ok()]);
    let engine = Engine::with_client(initial.clone(), Some(store.clone()), client.clone());
    engine.process_transaction("retry", gateway_move(&initial)).1.unwrap();
    assert!(engine.confirm_transaction("retry").1.is_err());
    let saved = store.get_latest_config().unwrap();
    assert_eq!(saved.revision, initial.revision + 1);
    assert_eq!(engine.get_current_config(), saved);
    assert!(engine.get_status().recovery_required);
    assert!(engine.get_pending_transaction().unwrap().confirmation_deadline.is_none());
    assert!(engine.rollback_transaction("retry").is_none(), "durable commits cannot be discarded");
    let (tx, result) = engine.confirm_transaction("retry");
    result.unwrap();
    let tx = tx.unwrap();
    assert_eq!(tx.current_state, State::Committed);
    assert!(tx.error.is_empty());
    assert_eq!(store.get_latest_config().unwrap(), saved);
    assert!(!engine.get_status().recovery_required);
    assert_eq!(client.ops(), vec!["APPLY_ALL", "COMMIT_CONFIRMED", "COMMIT_CONFIRMED", "RECONCILE"]);
    drop(engine);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn cross_subnet_change_requires_recovery_console() {
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let mut candidate = initial.clone();
    candidate.lan.ip_address = "192.168.2.1".into();
    candidate.lan.cidr = "192.168.2.1/24".into();
    candidate.dhcp.range_start = "192.168.2.100".into();
    candidate.dhcp.range_end = "192.168.2.200".into();
    let (tx, result) = engine.process_transaction("tx-cross-subnet", candidate);
    assert!(result.is_err());
    assert_eq!(tx.current_state, State::Rejected);
    assert!(tx.error.contains("local recovery console"));
    assert!(client.ops().is_empty(), "unsafe candidate reached the privileged helper");
}

#[test]
fn concurrent_admins_commit_only_one_candidate_for_the_same_revision() {
    const WRITERS: usize = 8;
    let (store, dir) = temp_store();
    let initial = store.get_latest_config().unwrap();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), Some(store.clone()), client.clone());
    let barrier = std::sync::Barrier::new(WRITERS);
    let winners = std::thread::scope(|scope| {
        let submit = |id| {
            let mut candidate = initial.clone();
            candidate.system.hostname = format!("admin-{id}");
            barrier.wait();
            let (tx, result) = engine.process_transaction(&format!("save-{id}"), candidate);
            match result {
                Ok(()) => {
                    assert_eq!(tx.current_state, State::Committed);
                    Some(tx.config)
                }
                Err(err) => {
                    assert_eq!(tx.current_state, State::Rejected);
                    assert!(err.to_string().contains("stale revision"));
                    None
                }
            }
        };
        let writers: Vec<_> = (0..WRITERS).map(|id| scope.spawn(move || submit(id))).collect();
        writers.into_iter().filter_map(|writer| writer.join().unwrap()).collect::<Vec<_>>()
    });
    assert_eq!(winners.len(), 1);
    assert_eq!(winners[0].revision, initial.revision + 1);
    assert_eq!(engine.config_snapshot(), winners[0]);
    assert_eq!(client.ops(), ["APPLY_ALL", "COMMIT_CONFIRMED"]);
    drop(engine);
    drop(store);
    assert_eq!(SQLiteStore::new(dir.to_str().unwrap()).unwrap().get_latest_config().unwrap(), *winners[0]);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn process_exit_on_either_side_of_sqlite_commit_keeps_a_complete_revision() {
    // Exit without running destructors. The parent reopens the actual WAL.
    const PHASE: &str = "MR_CRASH_TEST_PHASE";
    const DIR: &str = "MR_CRASH_TEST_DIR";
    struct ExitAt(String);
    impl Client for ExitAt {
        fn apply(&self, _: Instant, req: &ApplyRequest) -> Result<ApplyResponse> {
            if req.op.as_str() == self.0 {
                std::process::exit(74);
            }
            Ok(ApplyResponse { id: req.id.clone(), success: true, verified: true, ..Default::default() })
        }
    }
    if let Ok(phase) = std::env::var(PHASE) {
        let store = Arc::new(SQLiteStore::new(&std::env::var(DIR).unwrap()).unwrap());
        let mut candidate = store.get_latest_config().unwrap();
        let engine = Engine::with_client(candidate.clone(), Some(store), Arc::new(ExitAt(phase)));
        candidate.system.hostname = "after-restart".into();
        engine.process_transaction("interrupted-save", candidate).1.unwrap();
        panic!("missing interruption");
    }

    for phase in ["APPLY_ALL", "COMMIT_CONFIRMED"] {
        let (store, dir) = temp_store();
        let mut expected = store.get_latest_config().unwrap();
        drop(store);
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "process_exit_on_either_side_of_sqlite_commit_keeps_a_complete_revision", "--nocapture"])
            .env(PHASE, phase)
            .env(DIR, &dir)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(74));
        let store = SQLiteStore::new(dir.to_str().unwrap()).unwrap();
        let actual = store.get_latest_config().unwrap();
        if phase == "COMMIT_CONFIRMED" {
            expected.revision += 1;
            expected.updated_at = actual.updated_at;
            expected.system.hostname = "after-restart".into();
        }
        assert_eq!(actual, expected, "{phase}");
        let engine = Engine::with_client(actual, Some(Arc::new(store)), ScriptedClient::ok());
        let mut retry = engine.get_current_config();
        retry.system.hostname = "second-save".into();
        engine.process_transaction("retry", retry).1.unwrap();
        assert_eq!(engine.get_current_config().revision, expected.revision + 1);
        drop(engine);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn routine_save_commits_store_before_helper_last_good() {
    let (store, dir) = temp_store();
    let initial = store.get_latest_config().unwrap();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), Some(store.clone()), client.clone());
    let mut candidate = initial.clone();
    candidate.system.hostname = "edge".into();
    let (tx, result) = engine.process_transaction("tx-routine", candidate);
    result.unwrap();
    assert_eq!(tx.current_state, State::Committed);
    assert_eq!(client.ops(), vec!["APPLY_ALL", "COMMIT_CONFIRMED"]);
    let requests = client.requests.lock().unwrap();
    assert!(requests[0].defer_last_good && !requests[0].require_confirmation);
    assert_eq!(requests[1].id, "tx-routine-commit-canonical-0");
    assert_eq!(store.get_latest_config().unwrap().system.hostname, "edge");
    drop(engine);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn stale_revision_is_rejected_without_helper_contact() {
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let mut candidate = initial.clone();
    candidate.revision += 5;
    let (tx, result) = engine.process_transaction("tx-stale", candidate);
    assert_eq!(result.unwrap_err().to_string(), format!("stale revision: expected {}, received {}", initial.revision, initial.revision + 5));
    assert_eq!(tx.current_state, State::Rejected);
    assert!(client.ops().is_empty());
}

#[test]
fn ambiguous_outcome_blocks_changes_until_reconcile() {
    let initial = default_config();
    let client = ScriptedClient::new(vec![Err("connection reset".into()), Err("connection reset".into()), ok()]);
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let mut candidate = initial.clone();
    candidate.system.hostname = "edge".into();
    let (tx, result) = engine.process_transaction("tx-ambiguous", candidate.clone());
    assert!(result.is_err());
    assert_eq!(tx.current_state, State::RecoveryRequired);
    // The transport failure was retried with the same transaction ID.
    assert_eq!(client.requests.lock().unwrap().iter().map(|r| r.id.clone()).collect::<Vec<_>>(), vec!["tx-ambiguous", "tx-ambiguous"]);
    assert!(engine.get_status().recovery_required);

    let (blocked, result) = engine.process_transaction("tx-next", candidate);
    assert!(result.is_err());
    assert_eq!(blocked.current_state, State::RecoveryRequired);
    assert!(blocked.error.starts_with("configuration changes are blocked until canonical reconciliation succeeds"));

    engine.reconcile(Instant::now() + Duration::from_secs(5)).unwrap();
    assert!(!engine.get_status().recovery_required);
}

#[test]
fn malformed_helper_outcome_requires_recovery() {
    let initial = default_config();
    let client = ScriptedClient::new(vec![Ok(ApplyResponse { success: true, verified: false, ..Default::default() })]);
    let engine = Engine::with_client(initial.clone(), None, client);
    let mut candidate = initial;
    candidate.system.hostname = "edge".into();
    let (tx, result) = engine.process_transaction("tx-malformed", candidate);
    assert!(result.unwrap_err().to_string().contains("successful response is not verified"));
    assert_eq!(tx.current_state, State::RecoveryRequired);
}

#[test]
fn helper_rejection_is_not_reported_as_rollback() {
    let initial = default_config();
    let client = ScriptedClient::new(vec![Ok(ApplyResponse { success: false, error: "nft preflight failed".into(), ..Default::default() })]);
    let engine = Engine::with_client(initial.clone(), None, client);
    let mut candidate = initial;
    candidate.system.hostname = "edge".into();
    let (tx, result) = engine.process_transaction("tx-rejected", candidate);
    assert_eq!(result.unwrap_err().to_string(), "apply rejected by router-applyd: nft preflight failed");
    assert_eq!(tx.current_state, State::Rejected);
    assert!(!engine.get_status().recovery_required);
}

#[test]
fn config_store_failure_with_verified_rollback_reports_rolled_back() {
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let mut candidate = initial.clone();
    candidate.system.hostname = "edge".into();
    let fail: &dyn Fn(&SystemConfig) -> Result<()> = &|_| Err(errorf!("disk full"));
    let (tx, result) = engine.process_initial_setup("setup-fail", candidate, fail);
    assert!(result.is_err());
    assert_eq!(tx.current_state, State::RolledBack);
    assert!(tx.error.ends_with("previous configuration was verified restored"));
    assert_eq!(client.ops(), vec!["APPLY_ALL", "APPLY_ALL"]);
    assert_eq!(client.requests.lock().unwrap()[1].id, "setup-fail-rollback");
    assert_eq!(engine.get_current_config().system.hostname, initial.system.hostname);
}

#[test]
fn reconcile_discards_unconfirmed_candidate() {
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client);
    let (tx, result) = engine.process_transaction("tx-pending", gateway_move(&initial));
    result.unwrap();
    assert_eq!(tx.current_state, State::AwaitingConfirmation);
    engine.reconcile(Instant::now() + Duration::from_secs(5)).unwrap();
    assert!(engine.get_pending_transaction().is_none());
    let status = engine.get_status();
    assert_eq!(status.active_state, Some(State::RolledBack));
    assert_eq!(engine.get_current_config().lan.ip_address, initial.lan.ip_address);
}

#[test]
fn status_remains_readable_during_slow_apply() {
    let initial = default_config();
    let mut client = ScriptedClient::new(vec![ok()]);
    Arc::get_mut(&mut client).unwrap().delay = Duration::from_millis(300);
    let engine = Engine::with_client(initial.clone(), None, client);
    let worker = {
        let engine = engine.clone();
        let mut candidate = initial.clone();
        candidate.system.hostname = "edge".into();
        std::thread::spawn(move || engine.process_transaction("tx-slow", candidate))
    };
    std::thread::sleep(Duration::from_millis(100));
    let started = Instant::now();
    let status = engine.get_status();
    assert!(started.elapsed() < Duration::from_millis(50), "status blocked behind the privileged call");
    assert!(status.applying);
    assert_eq!(status.active_transaction_id, "tx-slow");
    assert_eq!(status.active_state, Some(State::Snapshotted));
    let (tx, result) = worker.join().unwrap();
    result.unwrap();
    assert_eq!(tx.current_state, State::Committed);
}

#[test]
fn qos_bypass_restores_canonical_runtime() {
    let mut initial = default_config();
    initial.qos.enabled = true;
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial, None, client.clone());
    engine.with_qos_bypassed(|| Ok(())).unwrap();
    let requests = client.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(!requests[0].config.qos.enabled && requests[0].defer_last_good);
    assert_eq!(requests[1].op, op::reconcile());
    assert!(requests[1].config.qos.enabled);
}

#[test]
fn qos_is_restored_even_when_the_measurement_panics() {
    let mut initial = default_config();
    initial.qos.enabled = true;
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let err = engine.with_qos_bypassed(|| panic!("interrupted measurement")).unwrap_err();
    assert!(err.to_string().contains("speed test interrupted"));
    assert_eq!(client.ops(), vec!["APPLY_ALL", "RECONCILE"]);
    assert_eq!(client.requests.lock().unwrap()[1].config, initial);
    assert!(!engine.get_status().recovery_required);
}

#[test]
fn qos_bypass_marks_recovery_when_restore_fails() {
    let mut initial = default_config();
    initial.qos.enabled = true;
    let client = ScriptedClient::new(vec![ok(), Ok(ApplyResponse { success: false, error: "tc failed".into(), ..Default::default() })]);
    let engine = Engine::with_client(initial, None, client);
    let err = engine.with_qos_bypassed(|| Err(errorf!("speed test failed"))).unwrap_err().to_string();
    assert_eq!(err, "speed test failed\nrestore canonical QoS runtime: router-applyd rejected temporary runtime: tc failed");
    assert!(engine.get_status().recovery_required);
}

#[test]
fn preview_classifies_protected_changes() {
    let initial = default_config();
    let preview = preview_transition(&initial, &gateway_move(&initial)).unwrap();
    assert!(preview.requires_confirmation);
    assert_eq!(preview.risk, "high");
    assert_eq!(preview.rollback_seconds, 90);
    assert_eq!(preview.changes, vec!["LAN".to_string()]);

    let mut hostname = initial.clone();
    hostname.system.hostname = "edge".into();
    let preview = preview_transition(&initial, &hostname).unwrap();
    assert_eq!(preview.risk, "low");
    assert!(!preview.requires_confirmation);

    let same = preview_transition(&initial, &initial).unwrap();
    assert_eq!(same.expected_interruption, "No effective configuration changes detected.");
}

#[test]
fn timer_rollback_restores_previous_configuration() {
    // Exercises the real 90 s confirmation timer only when explicitly asked.
    if std::env::var("MINIMALROUTER_SLOW_TESTS").is_err() {
        return;
    }
    let initial = default_config();
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    let (_, result) = engine.process_transaction("tx-timeout", gateway_move(&initial));
    result.unwrap();
    std::thread::sleep(Duration::from_secs(92));
    assert!(engine.get_pending_transaction().is_none());
    assert_eq!(engine.get_status().active_state, Some(State::RolledBack));
    assert_eq!(client.requests.lock().unwrap()[1].id, "tx-timeout-timeout-rollback-1");
}

#[test]
fn endpoint_and_allowed_ips_edits_cannot_confirm_with_a_pre_apply_handshake() {
    use minimalrouter::apply::TunnelStatus;
    use minimalrouter::goish::time::Time;
    for endpoint_change in [true, false] {
        let mut initial = default_config();
        initial.wg_client.enabled = true;
        initial.wg_client.private_key = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=".into();
        initial.wg_client.public_key = "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=".into();
        initial.wg_client.endpoint = "198.51.100.1:51820".into();
        initial.wg_client.address = "10.200.0.2/32".into();
        initial.wg_client.allowed_ips = minimalrouter::list!["10.20.0.0/24".into()];
        initial.wg_client.persistent_keepalive = 0;
        initial.validate().unwrap();
        let mut candidate = initial.clone();
        if endpoint_change {
            candidate.wg_client.endpoint = "198.51.100.2:51820".into();
        } else {
            candidate.wg_client.allowed_ips = minimalrouter::list!["10.21.0.0/24".into()];
        }
        let status = ApplyResponse {
            success: true,
            verified: true,
            tunnel_status: Some(TunnelStatus { last_handshake: Time::now().unix() - 1, ..Default::default() }),
            ..Default::default()
        };
        let client = ScriptedClient::new(vec![ok(), Ok(status)]);
        let engine = Engine::with_client(initial.clone(), None, client.clone());
        let (tx, result) = engine.process_transaction("changed-client", candidate);
        result.unwrap();
        assert_eq!(tx.current_state, State::AwaitingConfirmation);
        let error = engine.confirm_transaction(&tx.id).1.unwrap_err();
        assert!(error.to_string().contains("new handshake"), "{error}");
        assert_eq!(engine.get_current_config(), initial);
        assert!(!client.ops().iter().any(|op| op == "CONFIRM"));
    }
}

#[test]
fn exhausted_revision_is_rejected_before_privileged_work() {
    let mut initial = default_config();
    initial.revision = i64::MAX as u64;
    let client = ScriptedClient::ok();
    let engine = Engine::with_client(initial.clone(), None, client.clone());
    initial.system.hostname = "revision-overflow".into();
    let (tx, result) = engine.process_transaction("exhausted-revision", initial);
    assert_eq!(tx.current_state, State::Rejected);
    assert!(result.unwrap_err().to_string().contains("revision limit"));
    assert!(client.ops().is_empty());
}
