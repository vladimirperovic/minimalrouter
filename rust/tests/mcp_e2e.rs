//! The MCP bridge binary against the Rust API over TLS: certificate pinning,
//! login, session cookie, mode restrictions and every advertised tool.

use minimalrouter::shutdown::Shutdown;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use minimalrouter::api::{RateLimiterInterface, Server, SessionManagerInterface};
use minimalrouter::apply::{ApplyRequest, ApplyResponse, Client, Engine};
use minimalrouter::auth_persistent::{PersistentRateLimiter, PersistentSessionManager};
use minimalrouter::config::{SQLiteStore, default_config};
use minimalrouter::dnsfilter;
use minimalrouter::goish::errors::Result;
use minimalrouter::httpd::{self, CertResolver, Request, Router};
use minimalrouter::tlsutil::CertManager;

struct AcceptAll;

impl Client for AcceptAll {
    fn apply(&self, _deadline: Instant, req: &ApplyRequest) -> Result<ApplyResponse> {
        Ok(ApplyResponse { id: req.id.clone(), success: true, verified: true, ..Default::default() })
    }
}

struct Bridge {
    child: Child,
    output: BufReader<ChildStdout>,
}

struct FilterStatus;

impl dnsfilter::Helper for FilterStatus {
    fn call(
        &self,
        _: Instant,
        request: dnsfilter::Request,
        _: Option<dnsfilter::Emit<'_>>,
    ) -> Result<dnsfilter::Applied, (dnsfilter::Applied, minimalrouter::goish::errors::Error)> {
        assert_eq!(request.operation, "status");
        Ok(dnsfilter::Applied { healthy: true, ..Default::default() })
    }
}

impl Bridge {
    fn start(command: &mut Command, mode: &str) -> Self {
        let mut child = command.spawn().unwrap();
        let output = BufReader::new(child.stdout.take().unwrap());
        let mut bridge = Self { child, output };
        let init = bridge.call("initialize", json!({}));
        assert!(init["instructions"].as_str().unwrap().contains(mode));
        bridge
    }

    fn call(&mut self, method: &str, params: Value) -> Value {
        let stdin = self.child.stdin.as_mut().unwrap();
        writeln!(stdin, "{}", json!({"jsonrpc":"2.0","id":1,"method":method,"params":params})).unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        self.output.read_line(&mut line).unwrap();
        let mut response: Value = serde_json::from_str(&line).unwrap();
        assert!(response["error"].is_null(), "{method} failed");
        response["result"].take()
    }

    fn tools(&mut self) -> BTreeSet<String> {
        let result = self.call("tools/list", json!({}));
        let tools = result["tools"].as_array().unwrap();
        let names: BTreeSet<_> = tools.iter().map(|t| t["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names.len(), tools.len(), "duplicate MCP tool");
        names
    }

    fn tool(&mut self, name: &str, args: Value) -> Value {
        self.call("tools/call", json!({"name":name,"arguments":args}))
    }

    fn tool_json(&mut self, name: &str, args: Value) -> Value {
        let result = self.tool(name, args);
        assert!(result["isError"].is_null(), "{name}: {result}");
        serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
    }

    fn finish(mut self) {
        drop(self.child.stdin.take());
        assert!(self.child.wait().unwrap().success());
    }
}

#[test]
fn every_mcp_tool_reaches_the_expected_tls_api() {
    // Startup diagnostics use the appliance data directory. Isolate the
    // process environment too, including when run on an installed router.
    const CHILD: &str = "MR_MCP_TEST_CHILD";
    if std::env::var_os(CHILD).is_none() {
        let dir = std::env::temp_dir().join(format!("mr-mcp-e2e-{}-{}", std::process::id(), minimalrouter::goish::time::Time::now().unix_nano()));
        std::fs::create_dir(&dir).unwrap();
        let result = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "every_mcp_tool_reaches_the_expected_tls_api", "--nocapture"])
            .env(CHILD, "1")
            .env("MINIMALROUTER_DATA_DIR", &dir)
            .status();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(result.unwrap().success());
        return;
    }
    let dir = std::path::PathBuf::from(std::env::var_os("MINIMALROUTER_DATA_DIR").unwrap());
    let store = Arc::new(SQLiteStore::new_file_store(dir.to_str().unwrap()).unwrap());
    let password = "correct horse battery";
    let hash = minimalrouter::auth::hash_password(password).unwrap();
    let mut cfg = default_config();
    cfg.revision = store.get_latest_config().unwrap().revision + 1;
    store.commit_initial_setup(cfg.clone(), &hash).unwrap();
    let engine = Engine::with_client(store.get_latest_config().unwrap(), Some(store.clone()), Arc::new(AcceptAll));
    let sessions: Arc<dyn SessionManagerInterface> = PersistentSessionManager::new(store.clone());
    let limiter: Arc<dyn RateLimiterInterface> = PersistentRateLimiter::new(store.clone(), 50, minimalrouter::goish::time::Duration::secs(60));
    let server = Server::with_auth(engine, sessions, limiter, &hash, Some(store.clone()));
    let gateway = minimalrouter::gateway::Store::open(dir.to_str().unwrap()).unwrap();
    gateway.ensure_insights_schema().unwrap();
    server.configure_gateway_monitor(Some(minimalrouter::gateway::Monitor::with_defaults(Arc::new(gateway))));
    let filter = dnsfilter::Service::open(dir.to_str().unwrap(), Arc::new(FilterStatus), Some(Arc::new(|| false))).unwrap();
    server.configure_dns_filter_service(Some(filter.clone()));
    let mut router = Router::new();
    server.register_routes(&mut router);
    let router = Arc::new(router);
    let observed = Arc::new(Mutex::new(Vec::new()));
    let calls = observed.clone();
    let take_calls = || std::mem::take(&mut *observed.lock().unwrap());
    let handler: httpd::Handler = Arc::new(move |r: &mut Request<'_>| {
        let response = router.dispatch(r);
        if r.path != "/api/v1/auth/login" {
            calls.lock().unwrap().push((format!("{} {}", r.method, r.path), response.status));
        }
        response
    });

    let (cert, key) = CertManager::new(dir.to_str().unwrap()).ensure_certificate(&cfg).unwrap();
    let ca_path = dir.join("router-ca.pem");
    std::fs::write(&ca_path, &cert).unwrap();
    let password_path = dir.join("password");
    std::fs::write(&password_path, format!("{}\n", password)).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&password_path, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    let tls = Arc::new(CertResolver::from_pem(&cert, &key).unwrap()).server_config().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let stop = Shutdown::new();
    let stop_server = stop.clone();
    let serving = std::thread::spawn(move || {
        httpd::serve(listener, Some(tls), handler, httpd::ServerOptions { shutdown_drain: Duration::from_millis(200), ..Default::default() }, &stop_server)
            .unwrap()
    });

    let mut command = Command::new(env!("CARGO_BIN_EXE_minimalrouter-mcp"));
    command
        .env("MINIMALROUTER_API_URL", format!("https://127.0.0.1:{}", port))
        .env("MINIMALROUTER_CA_CERT", &ca_path)
        .env("MINIMALROUTER_PASSWORD_FILE", &password_path)
        .env_remove("MINIMALROUTER_MCP_MODE")
        .env_remove("MINIMALROUTER_TOTP_CODE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());

    let mut reader = Bridge::start(&mut command, "read-only mode");
    let snapshot = store.create_manual_snapshot(&cfg, "test").unwrap();
    let tools = reader.tools();
    for bad in [json!("12h"), json!(true), json!(1), Value::Null] {
        let rejected = reader.tool("get_gateway_history", json!({"window":bad}));
        assert_eq!(rejected["isError"], true);
        assert!(take_calls().is_empty());
    }
    let mut tested = BTreeSet::new();
    let cases = [
        ("get_router_status", "/system", json!({})),
        ("get_full_config", "/config", json!({})),
        ("get_security_events", "/audit/events", json!({"limit":5,"category":"security"})),
        ("get_health", "/health", json!({})),
        ("get_network_devices", "/network/devices", json!({})),
        ("get_device_pauses", "/devices/pauses", json!({})),
        ("get_gateway_summary", "/gateway/summary", json!({})),
        ("get_gateway_history", "/gateway/history", json!({"window":"7d"})),
        ("get_gateway_insights", "/gateway/insights", json!({})),
        ("get_gateway_events", "/gateway/events", json!({})),
        ("get_gateway_recovery", "/gateway/recovery", json!({})),
        ("get_gateway_settings", "/gateway/settings", json!({})),
        ("get_firmware_status", "/firmware/status", json!({})),
        ("get_firmware_local_status", "/firmware/local-status", json!({})),
        ("get_diagnostics", "/system/diagnostics", json!({})),
        ("get_startup_boots", "/startup/boots", json!({})),
        ("get_startup_boot", "/startup/boots/missing-test-boot", json!({"boot_id":"missing-test-boot"})),
        ("get_lan_dhcp_status", "/network/lan", json!({})),
        ("get_network_interfaces", "/system/interfaces", json!({})),
        ("list_dhcp_leases", "/network/leases", json!({"limit":10,"sort":"ip"})),
        ("check_ip_availability", "/network/address-check", json!({"ip":"192.168.1.20"})),
        ("get_recovery_status", "/recovery/status", json!({})),
        ("list_snapshots", "/snapshots", json!({})),
        ("preview_snapshot_restore", "/snapshots/{id}/preview", json!({"snapshot_id":snapshot.id})),
        ("get_pending_transaction", "/transactions/pending", json!({})),
        ("get_firewall_status", "/firewall/status", json!({})),
        ("get_firewall_activity", "/firewall/activity", json!({})),
        ("explain_firewall_flow", "/firewall/explain", json!({"source_ip":"192.168.1.20","destination_ip":"192.168.1.1","protocol":"tcp","port":443})),
        ("get_dns_filter_status", "/dns-filter", json!({})),
        ("check_dns_filter_domain", "/dns-filter/check", json!({"domain":"example.org"})),
        ("get_dns_filter_profiles", "/dns-filter/profiles", json!({})),
        ("get_dns_filter_operations", "/dns-filter/operations", json!({})),
        ("get_traffic_insights", "/accounting/insights", json!({"period":"today"})),
        ("get_dns_activity", "/dns-activity", json!({"period":"today"})),
        ("get_recent_dns_lookups", "/dns-activity/recent", json!({"limit":10})),
    ];
    for (name, path, args) in cases {
        assert!(tested.insert(name.to_owned()));
        let result = reader.tool(name, args);
        let address = format!("GET /api/v1{}", path.replace("{id}", &snapshot.id));
        let calls = take_calls();
        assert_eq!(calls.len(), 1, "{name}: {calls:?}");
        let (actual, status) = &calls[0];
        assert_eq!(actual, &address, "{name}");
        // The missing boot is intentional. Interface discovery needs Linux sysfs.
        let expected_error = match name {
            "get_startup_boot" => *status == 404,
            "get_network_interfaces" | "get_device_pauses" | "get_firmware_local_status" => *status == 503,
            _ => false,
        };
        let text = result["content"][0]["text"].as_str().unwrap();
        if expected_error {
            assert_eq!(result["isError"], true, "{name}");
            assert!(text.contains(&format!("HTTP {status}")), "{name}");
        } else {
            assert_eq!(*status, 200, "{name}");
            assert!(result["isError"].is_null(), "{name}");
            let payload: Value = serde_json::from_str(text).unwrap_or_else(|_| panic!("{name} returned invalid JSON"));
            if name == "get_full_config" {
                assert_eq!(payload["wan"]["password"], "[REDACTED]");
            } else if name == "get_gateway_history" {
                assert_eq!(payload["window"], "7d");
                assert!(payload["points"].is_array());
            } else if name == "get_gateway_settings" {
                assert!(payload["interval_seconds"].is_i64());
            } else if name == "get_gateway_insights" {
                assert_eq!(payload["samples"], 0);
                assert_eq!(payload["available"], false);
            } else if name == "get_network_devices" {
                assert!(payload["activity"]["available"].is_boolean());
            } else if name == "get_firmware_status" {
                assert!(payload["can_install"].is_boolean());
            } else if name == "get_security_events" {
                assert!(payload["events"].is_array());
            } else if name == "get_startup_boots"
                && let Some(id) = payload["boots"][0]["id"].as_str()
            {
                let capture = reader.tool_json("get_startup_boot", json!({"boot_id":id}));
                assert_eq!(capture["boot"]["id"], id);
                assert_eq!(take_calls(), [(format!("GET /api/v1/startup/boots/{id}"), 200)]);
            }
        }
    }
    assert_eq!(tools, tested);
    let writes = ["create_snapshot", "configure_dns", "rollback_snapshot"];
    for name in writes {
        let result = reader.tool(name, json!({}));
        assert_eq!(result["isError"], true);
        assert!(result["content"][0]["text"].as_str().unwrap().contains("not available in this mode"));
        assert!(take_calls().is_empty(), "{name} reached the API through a read-only session");
    }
    reader.finish();
    let audit = store.query_audit_events(&minimalrouter::config::AuditQuery { limit: 100, ..Default::default() }).unwrap();
    let login = audit.events.iter().find(|e| e.event_type == "auth.login_succeeded").expect("bridge logged in");
    assert_eq!(login.details.get("mode").map(String::as_str), Some("read_only"));
    assert_eq!(store.get_latest_config().unwrap().revision, cfg.revision);

    let mut admin = Bridge::start(command.env("MINIMALROUTER_MCP_MODE", "admin"), "explicit admin mode");
    tested.extend(writes.map(String::from));
    assert_eq!(admin.tools(), tested);
    let created = admin.tool_json("create_snapshot", json!({"label":"Before DNS"}));
    let id = created["snapshot"]["id"].as_str().unwrap();
    assert_eq!(take_calls(), [("POST /api/v1/snapshots".to_string(), 200)]);
    let result = admin.tool("configure_dns", json!({"primary_dns":"9.9.9.9"}));
    assert!(result["isError"].is_null(), "{result}");
    assert_eq!(
        take_calls(),
        [("GET /api/v1/config".to_string(), 200), ("POST /api/v1/config/preview".to_string(), 200), ("PUT /api/v1/config".to_string(), 200),]
    );
    let changed = store.get_latest_config().unwrap();
    assert_eq!(changed.dhcp.dns_servers[0], "9.9.9.9");
    let stale = admin.tool("rollback_snapshot", json!({"snapshot_id":id,"expected_revision":cfg.revision}));
    assert_eq!(stale["isError"], true);
    let restore = format!("POST /api/v1/snapshots/{id}/restore");
    assert_eq!(take_calls(), [(restore.clone(), 409)]);
    let preview = admin.tool_json("preview_snapshot_restore", json!({"snapshot_id":id}));
    assert_eq!(take_calls(), [(format!("GET /api/v1/snapshots/{id}/preview"), 200)]);
    assert_eq!(preview["base_revision"], json!(changed.revision));
    admin.tool_json("rollback_snapshot", json!({"snapshot_id":id,"expected_revision":preview["base_revision"]}));
    assert_eq!(take_calls(), [(restore, 200)]);
    assert_eq!(store.get_latest_config().unwrap().dhcp.dns_servers, cfg.dhcp.dns_servers);
    admin.finish();

    stop.trigger();
    serving.join().unwrap();
    server.configure_gateway_monitor(None);
    filter.close();
    drop(server);
    drop(store);
}
