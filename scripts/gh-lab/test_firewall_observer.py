"""Only allocation handles and independent table listing order may differ."""
import copy
import unittest

import firewall_observer as observer


def fixture():
    main = [
        {"table": {"family": "inet", "name": "minimalrouter", "handle": 1}},
        {"counter": {"family": "inet", "table": "minimalrouter", "name": "mr_revision_7", "handle": 2}},
    ]
    for name in ("input", "forward", "output"):
        main += [{"chain": {"family": "inet", "table": "minimalrouter", "name": name,
                            "type": "filter", "hook": name, "prio": 0, "policy": "drop", "handle": 3}}]
    main += [
        {"rule": {"family": "inet", "table": "minimalrouter", "chain": "input", "handle": 4,
                  "expr": [{"match": {"left": {"meta": {"key": "iifname"}}, "op": "==", "right": "lo"}}, {"accept": None}]}},
        {"rule": {"family": "inet", "table": "minimalrouter", "chain": "input", "handle": 5, "expr": [{"drop": None}]}},
    ]
    pause = [
        {"table": {"family": "inet", "name": "minimalrouter_pause", "handle": 8}},
        {"set": {"family": "inet", "table": "minimalrouter_pause", "name": "blocked_ipv4", "type": "ipv4_addr", "flags": ["timeout"]}},
        {"chain": {"family": "inet", "table": "minimalrouter_pause", "name": "forward",
                   "type": "filter", "hook": "forward", "prio": -10, "policy": "accept"}},
        {"rule": {"family": "inet", "table": "minimalrouter_pause", "chain": "forward",
                  "expr": [{"match": {"left": {"payload": {"protocol": "ip", "field": "saddr"}},
                                      "op": "==", "right": "@blocked_ipv4"}}, {"drop": None}]}},
    ]
    return {"nftables": main + pause}


class FirewallObserverTests(unittest.TestCase):
    def setUp(self):
        self.before = fixture()

    def test_recreated_table_can_move_in_dump_and_get_new_handles(self):
        after = copy.deepcopy(self.before)
        items = after["nftables"]
        after["nftables"] = items[7:] + items[:7]
        for item in after["nftables"]:
            for obj in item.values():
                if "handle" in obj:
                    obj["handle"] += 100
        self.assertEqual(observer.render(self.before), observer.render(after))

    def assert_change_fails(self, mutate):
        after = copy.deepcopy(self.before)
        mutate(after["nftables"])
        with self.assertRaises(ValueError):
            observer.compare(self.before, after)

    def test_changed_default_policy_fails(self):
        self.assert_change_fails(lambda items: items[2]["chain"].update(policy="accept"))

    def test_only_counter_packet_and_byte_readings_are_ignored(self):
        after = copy.deepcopy(self.before)
        after["nftables"][1]["counter"].update(packets=200, bytes=16000)
        self.assertEqual(observer.render(self.before), observer.render(after))
        self.assert_change_fails(lambda items: items[1]["counter"].update(name="different-counter"))
        self.assert_change_fails(lambda items: items[1]["counter"].update(packets="invalid"))
        before = {"expr": [{"counter": {"packets": 0, "bytes": 0}}, {"limit": {"rate": 30, "burst": 60}}]}
        after = {"expr": [{"counter": {"packets": 9, "bytes": 50}}, {"limit": {"rate": 30, "burst": 60}}]}
        self.assertEqual(observer.without_counter_readings(before), observer.without_counter_readings(after))
        after["expr"][1]["limit"]["rate"] = 300
        self.assertNotEqual(observer.without_counter_readings(before), observer.without_counter_readings(after))

    def test_changed_priority_and_hook_fail(self):
        self.assert_change_fails(lambda items: items[3]["chain"].update(prio=20))
        self.assert_change_fails(lambda items: items[3]["chain"].update(hook="input"))

    def test_equal_priority_registration_order_is_not_ignored(self):
        self.assert_change_fails(lambda items: items[9]["chain"].update(prio=0))

    def test_rule_deletion_and_addition_fail(self):
        self.assert_change_fails(lambda items: items.pop(6))
        self.assert_change_fails(lambda items: items.append(copy.deepcopy(items[5])))

    def test_rule_reordering_and_expression_changes_fail(self):
        self.assert_change_fails(lambda items: items.__setitem__(slice(5, 7), items[5:7][::-1]))
        self.assert_change_fails(lambda items: items[5]["rule"]["expr"][0]["match"].update(right="eth0"))

    def test_static_and_pause_set_contents_are_retained(self):
        self.assert_change_fails(lambda items: items[8]["set"].update(elem=["192.168.1.123"]))
        self.assert_change_fails(lambda items: items[8]["set"].update(flags=[]))

    def test_only_the_clients_of_a_rate_meter_are_ignored(self):
        meter = {"set": {"family": "inet", "table": "minimalrouter", "name": "https_lan_rate", "type": "ipv4_addr",
                         "size": 65535, "flags": ["timeout", "dynamic"]}}
        client = {"elem": {"val": "192.168.1.50", "timeout": 10, "expires": 9,
                           "limit": {"rate": 30, "burst": 60, "per": "second", "inv": True}}}
        self.before["nftables"].insert(2, meter)
        busy = copy.deepcopy(self.before)
        busy["nftables"][2]["set"].update(elem=[client], count=1)
        self.assertEqual(observer.render(self.before), observer.render(busy))
        # The meter itself, an entry without rate state and a set that packets
        # cannot fill are still policy.
        self.assert_change_fails(lambda items: items.pop(2))
        self.assert_change_fails(lambda items: items[2]["set"].update(size=1))
        self.assert_change_fails(lambda items: items[2]["set"].update(elem=[client, "192.168.1.51"], count=2))
        self.assert_change_fails(lambda items: items[2]["set"].update(elem=[client], flags=["timeout"]))
        self.assert_change_fails(lambda items: items[9]["set"].update(elem=[client]))

    def test_revision_marker_is_not_ignored(self):
        self.assert_change_fails(lambda items: items[1]["counter"].update(name="mr_revision_8"))

    def test_missing_extra_duplicate_tables_and_unsupported_objects_fail(self):
        self.assert_change_fails(lambda items: items.pop(7))
        self.assert_change_fails(lambda items: items.append({"table": {"family": "inet", "name": "unowned"}}))
        self.assert_change_fails(lambda items: items.append(copy.deepcopy(items[0])))
        self.assert_change_fails(lambda items: items.append({"unknown": {"family": "inet", "table": "minimalrouter"}}))

    def test_empty_malformed_and_failed_capture_cannot_pass(self):
        for raw in ({}, {"nftables": []}, {"nftables": [{"error": "nft failed"}]}, {"nftables": None}):
            with self.subTest(raw=raw):
                with self.assertRaises(ValueError):
                    observer.canonical(raw)


if __name__ == "__main__":
    unittest.main()
