"""Keep the REST inventory and the two MCP modes aligned without extra CI dependencies."""

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
API = ROOT / "rust/crates/mr-api/src/api"


def documented_operations():
    """Read the block-style path and method declarations used by this spec."""
    path = None
    paths = set()
    for line in (ROOT / "api/openapi.yaml").read_text(encoding="utf-8").splitlines():
        if match := re.fullmatch(r"  (/[^\s:]*):\s*", line):
            path = match[1]
            if path in paths:
                raise AssertionError(f"Duplicate OpenAPI path {path}")
            paths.add(path)
        elif path and (match := re.fullmatch(r"    (get|post|put|patch|delete|head|options):\s*", line)):
            yield f"{match[1].upper()} {path}"


def inventory():
    for line in (ROOT / "docs/API-COVERAGE.md").read_text(encoding="utf-8").splitlines():
        if line.startswith("| `"):
            yield tuple(s.strip(" `") for s in line.strip("|").split("|"))


class ApiInventoryTests(unittest.TestCase):
    def test_all_registered_operations_are_documented_once(self):
        source = (API / "routes.rs").read_text(encoding="utf-8")
        routes = re.findall(r'\("([A-Z]+) /api/v1(/[^"]+)",\s*Server::(handle_\w+)\)', source)
        operations = [f"{method} {path}" for method, path, _ in routes]
        self.assertTrue(operations)
        self.assertEqual(len(operations), len(set(operations)))
        self.assertCountEqual(operations, documented_operations())
        self.assertCountEqual(operations, (row[0] for row in inventory()))
        handlers = {
            name for path in API.glob("*.rs")
            for name in re.findall(r"\bfn (handle_\w+)\(", path.read_text(encoding="utf-8"))
        }
        self.assertEqual(handlers, {name for _, _, name in routes})

    def test_inventory_identifies_the_advertised_modes(self):
        source = (ROOT / "rust/src/bin/minimalrouter-mcp.rs").read_text(encoding="utf-8")
        catalog = source.split("fn build_tools(", 1)[1].split("\n}", 1)[0]
        read, admin = catalog.split("if allow_mutations {")
        rows = list(inventory())
        for column, code in [(2, read), (3, admin)]:
            advertised = re.findall(r'\btool\(\s*"(\w+)"', code)
            self.assertTrue(advertised)
            self.assertEqual(set(advertised), {row[column] for row in rows if row[column] != "—"})
        for operation, _, reader, _ in rows:
            if reader != "—":
                self.assertTrue(operation.startswith("GET "), operation)
