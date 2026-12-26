import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { RouterdStarter } from "../../.opencode/plugins/routerd-starter.ts";

test("the preview starter passes project paths as separate shell arguments", async () => {
  const worktree = join("example projects", "router's copy");
  const calls = [];
  const hooks = await RouterdStarter({
    worktree,
    $: async (_, ...args) => {
      calls.push(args);
      return { stdout: "down" };
    },
  });
  await hooks["server.connected"]();
  const binary = join(worktree, "bin", "routerd");
  assert.ok(calls[0][0] === binary);
  const [script, web, executable, log] = calls[1];
  assert.ok(!script.includes(worktree));
  assert.equal(web, join(worktree, "web", "dist"));
  assert.equal(executable, binary);
  assert.equal(log, join(worktree, "data", "routerd.log"));
});

test("CI uses pinned image indexes, including both secret scans", () => {
  for (const [file, name, count] of [
    ["ci", "alpine", 1],
    ["deep-validation", "rhysd/actionlint", 1],
    ["secret-scan", "ghcr.io/gitleaks/gitleaks", 2],
  ]) {
    const workflow = readFileSync(new URL(`../../.github/workflows/${file}.yml`, import.meta.url), "utf8");
    const images = workflow.split(/[\s"]+/).filter(token => token.startsWith(name + ":"));
    assert.equal(images.length, count, file);
    assert.equal(new Set(images).size, 1, file);
    assert.match(images[0], /@sha256:[a-f0-9]{64}$/);
  }
});
