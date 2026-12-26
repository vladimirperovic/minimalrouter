//! Custom firewall rules in the operator's order: the first match decides, and
//! an allow above a block is an exception from that block and nothing else.

use minimalrouter::config::{DeviceProfile, FirewallRule, RestrictedIPItem, SystemConfig, default_config};
use minimalrouter::goish::json::{self, List};
use minimalrouter::services::{self, FirewallFlow};

const LAPTOP: &str = "192.168.1.50";
const OTHER: &str = "192.168.1.51";

fn rule(id: &str, action: &str, src_ip: &str, protocol: &str, dst_port: i64) -> FirewallRule {
    FirewallRule {
        id: id.into(),
        name: id.into(),
        action: action.into(),
        direction: "forward".into(),
        protocol: protocol.into(),
        src_ip: src_ip.into(),
        dst_port,
        enabled: true,
        scope: "wan".into(),
        ..Default::default()
    }
}

/// "The laptop may use its own DNS" above "nobody may".
fn exception_first() -> Vec<FirewallRule> {
    vec![rule("laptop-dns", "allow", LAPTOP, "udp", 53), rule("block-dns", "deny", "", "udp", 53)]
}

fn router(order: &str, rules: Vec<FirewallRule>) -> SystemConfig {
    let mut cfg = default_config();
    cfg.wan.enabled = true;
    cfg.wan.username = "isp-user".into();
    cfg.wan.password = "correct horse battery".into();
    cfg.firewall.rule_order = order.into();
    cfg.firewall.custom_rules = List::from(rules);
    cfg.validate().unwrap_or_else(|e| panic!("test configuration is invalid: {e}"));
    cfg
}

fn nft(cfg: &SystemConfig) -> String {
    services::generate_nftables(cfg).expect("nftables generates")
}

fn verdict(cfg: &SystemConfig, source: &str, protocol: &str, port: i64) -> (String, String) {
    let flow = FirewallFlow { source_ip: source.into(), destination_ip: "8.8.8.8".into(), protocol: protocol.into(), port };
    let result = services::explain_firewall_flow(cfg, &flow).map_err(|(_, e)| e).expect("explains");
    (result.verdict, result.rule_id)
}

/// The rules of the generated table, without the counters declared above them.
fn chains(cfg: &SystemConfig) -> String {
    let text = nft(cfg);
    text[at(&text, "  chain input {")..].to_string()
}

fn chain(text: &str, name: &str) -> String {
    let start = at(text, &format!("  chain {name} {{\n"));
    text[start..start + at(&text[start..], "\n  }\n")].to_string()
}

fn at(text: &str, needle: &str) -> usize {
    text.find(needle).unwrap_or_else(|| panic!("missing {needle:?} in\n{text}"))
}

#[test]
fn saved_configurations_keep_their_firewall_byte_for_byte() {
    let reversed: Vec<FirewallRule> = exception_first().into_iter().rev().collect();
    let before = router("", exception_first());
    assert!(!nft(&before).contains("custom_forward"));
    // Without the field the position in the list never mattered: the block wins.
    assert_eq!(chains(&before), chains(&router("", reversed)));
    assert_eq!(verdict(&before, LAPTOP, "udp", 53), ("deny".into(), "block-dns".into()));
    assert!(!json::marshal_string(&before).unwrap().contains("rule_order"), "the default must not change saved configuration");
}

#[test]
fn an_order_without_exceptions_changes_nothing() {
    let blocks_first: Vec<FirewallRule> = exception_first().into_iter().rev().collect();
    assert_eq!(nft(&router("listed", blocks_first.clone())), nft(&router("", blocks_first)));
    let blocks = vec![rule("a", "deny", "", "tcp", 25), rule("b", "deny", LAPTOP, "any", 0)];
    assert_eq!(nft(&router("listed", blocks.clone())), nft(&router("", blocks)));
    // An allow that is switched off is no exception.
    let mut paused = exception_first();
    paused[0].enabled = false;
    assert!(!nft(&router("listed", paused)).contains("custom_forward"));
}

#[test]
fn the_first_matching_rule_decides() {
    let cfg = router("listed", exception_first());
    assert_eq!(verdict(&cfg, LAPTOP, "udp", 53), ("allow".into(), "laptop-dns".into()));
    assert_eq!(verdict(&cfg, OTHER, "udp", 53), ("deny".into(), "block-dns".into()));
    // The exception covers exactly its own traffic.
    assert_eq!(verdict(&cfg, LAPTOP, "tcp", 443).1, "");

    let text = nft(&cfg);
    let ordered = chain(&text, "custom_forward");
    let rules: Vec<&str> = ordered.lines().filter(|l| l.contains("counter name")).collect();
    assert_eq!(rules.len(), 2, "{ordered}");
    // The exception goes back to the main chain; it must not accept by itself.
    assert!(rules[0].contains("ip saddr 192.168.1.50 udp dport 53 oifname { eth0, ppp* }") && rules[0].ends_with(" return"), "{ordered}");
    assert!(!rules[1].contains("ip saddr") && rules[1].ends_with(" drop"), "{ordered}");
    // Blocks still cut established connections, and each rule is written once.
    let forward = chain(&text, "forward");
    assert!(at(&forward, "jump custom_forward") < at(&forward, "ct state established,related accept"));
    assert!(at(&forward, "ct state invalid drop") < at(&forward, "jump custom_forward"));
    assert_eq!(text.matches("rule: block-dns").count(), 1);
    assert_eq!(text.matches("rule: laptop-dns").count(), 1);
}

#[test]
fn an_exception_lifts_nothing_but_the_blocks_below_it() {
    let mut cfg = router("listed", vec![rule("all", "allow", LAPTOP, "any", 0), rule("block-web", "deny", "", "tcp", 443)]);
    assert_eq!(verdict(&cfg, LAPTOP, "tcp", 443).0, "allow");

    // The proxy restriction of the same device still applies.
    cfg.squid_proxy.enabled = true;
    cfg.squid_proxy.restricted_ips = List::from(vec![RestrictedIPItem { hostname: "laptop".into(), ip_address: LAPTOP.into(), enabled: true }]);
    assert_eq!(verdict(&cfg, LAPTOP, "tcp", 443).0, "deny");
    let forward = chain(&nft(&cfg), "forward");
    assert!(at(&forward, "jump custom_forward") < at(&forward, &format!("ip saddr {LAPTOP} drop")));

    // So does a device schedule, which is checked even earlier.
    cfg.adguard.enabled = true;
    cfg.adguard.device_profiles = List::from(vec![DeviceProfile {
        id: "kids".into(),
        name: "Kids".into(),
        ip_addresses: List::from(vec![LAPTOP.to_string()]),
        services: List::from(vec!["youtube".to_string()]),
        enabled: true,
        ..Default::default()
    }]);
    assert_eq!(verdict(&cfg, LAPTOP, "udp", 53).0, "deny");
    let text = nft(&cfg);
    let forward = chain(&text, "forward");
    assert!(at(&forward, "jump device_profiles") < at(&forward, "jump custom_forward"));
    // The router itself is not the Internet: its own chain never looks there.
    assert!(!chain(&text, "input").contains("custom_forward"));
}

#[test]
fn the_review_and_the_notes_speak_about_the_order() {
    let before = router("", exception_first());
    let after = router("listed", exception_first());
    let changes = services::describe_firewall_changes(&before.firewall, &after.firewall);
    assert_eq!(changes, ["New rule order, the first match decides: laptop-dns, block-dns"]);
    assert!(services::describe_firewall_changes(&after.firewall, &after.firewall).is_empty());

    // A working exception needs no note; a useless or hidden rule gets one.
    assert!(services::firewall_warnings(&after).is_empty());
    let useless = router("listed", exception_first().into_iter().rev().collect());
    assert_eq!(services::firewall_warnings(&useless), ["laptop-dns: never applies, because block-dns above it already decides the same traffic."]);
    let alone = router("listed", vec![rule("web", "allow", LAPTOP, "tcp", 443), rule("block-dns", "deny", "", "udp", 53)]);
    let notes = services::firewall_warnings(&alone);
    assert!(notes.len() == 1 && notes[0].starts_with("web: has no effect yet."), "{notes:?}");
    let narrow =
        router("listed", vec![rule("half", "deny", "192.168.1.0/25", "udp", 53), rule("one", "deny", LAPTOP, "udp", 53), rule("rest", "deny", "", "udp", 53)]);
    let notes = services::firewall_warnings(&narrow);
    assert_eq!(notes, ["one: never applies, because half above it already decides the same traffic."]);
}

#[test]
fn an_unknown_action_is_never_read_as_an_allow() {
    for order in ["", "listed"] {
        let mut cfg = router(order, exception_first());
        cfg.firewall.custom_rules[0].action = "accept".into();
        assert!(cfg.validate().is_err());
        assert_eq!(verdict(&cfg, LAPTOP, "udp", 53), ("deny".into(), "block-dns".into()), "order {order:?}");
        assert!(!nft(&cfg).contains("custom_forward"));
    }
}

#[test]
fn only_known_orders_are_accepted() {
    let mut cfg = router("listed", exception_first());
    cfg.firewall.rule_order = "random".into();
    let message = cfg.validate().err().map(|e| e.to_string()).unwrap_or_default();
    assert!(message.contains("firewall.rule_order"), "{message}");
    let round: SystemConfig = json::unmarshal(json::marshal_string(&router("listed", exception_first())).unwrap().as_bytes()).unwrap();
    assert_eq!(round.firewall.rule_order, "listed");
}
