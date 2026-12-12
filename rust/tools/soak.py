"""Run the Rust API workload in a separate process and retain its resource samples.

Requires Python 3 and psutil. All output is local to the ignored Cargo target tree.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone

import psutil


ROOT = Path(__file__).resolve().parents[1]


def build(toolchain):
    cmd = ["cargo"]
    if toolchain:
        cmd.append("+" + toolchain)
    cmd += ["test", "--release", "--locked", "--test", "capacity", "--no-run", "--message-format=json"]
    output = subprocess.check_output(cmd, cwd=ROOT, text=True)
    for line in output.splitlines():
        item = json.loads(line)
        if item.get("reason") == "compiler-artifact" and item.get("target", {}).get("name") == "capacity" and item.get("executable"):
            return Path(item["executable"])
    raise RuntimeError("Cargo did not report the capacity test executable")


def write_status(path, state):
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", default=86400, type=int)
    parser.add_argument("--interval", default=30, type=int)
    parser.add_argument("--toolchain")
    options = parser.parse_args()
    if not 1 <= options.seconds <= 72 * 3600 or not 1 <= options.interval <= 60:
        parser.error("Choose a duration of 1–259200 seconds and an interval of 1–60 seconds")
    executable = build(options.toolchain)
    started = datetime.now(timezone.utc)
    run = ROOT / "target" / "soak" / started.strftime("%Y%m%dT%H%M%S.%fZ")
    run.mkdir(parents=True)
    # A copy keeps the Windows executable lock away from future Cargo builds.
    worker = Path(shutil.copy2(executable, run / executable.name))
    state = {"started_utc": started.isoformat(), "duration_s": options.seconds, "interval_s": options.interval,
             "status": "starting", "samples": 0, "peak_rss_bytes": 0, "peak_cpu_percent": 0, "max_gap_s": 0}
    status = run / "status.json"
    write_status(status, state)
    print(status, flush=True)
    t0 = time.monotonic()
    prev = t0
    with (run / "worker.log").open("w", encoding="utf-8") as log, (run / "samples.jsonl").open("w", encoding="utf-8") as samples:
        child = subprocess.Popen([str(worker), "--ignored", "--exact", "continuous_authenticated_reads", "--nocapture"],
                                 cwd=run, env={**os.environ, "MR_SOAK_SECONDS": str(options.seconds)},
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        try:
            proc = psutil.Process(child.pid)
            state.update(status="running", pid=child.pid)
            proc.cpu_percent()
            while child.poll() is None:
                now = time.monotonic()
                elapsed = now - t0
                if elapsed > options.seconds + 120:
                    raise TimeoutError("worker exceeded its time budget")
                try:
                    rss = proc.memory_info().rss
                    cpu = proc.cpu_percent()
                    sample = {"elapsed_s": round(elapsed, 2), "rss_bytes": rss, "cpu_percent": cpu,
                              "threads": proc.num_threads()}
                except psutil.NoSuchProcess:
                    child.wait(timeout=10)
                    break
                samples.write(json.dumps(sample) + "\n")
                samples.flush()
                state["samples"] += 1
                state["peak_rss_bytes"] = max(state["peak_rss_bytes"], rss)
                state["peak_cpu_percent"] = max(state["peak_cpu_percent"], cpu)
                state["max_gap_s"] = max(state["max_gap_s"], round(now - prev, 2))
                state["latest"] = sample
                prev = now
                write_status(status, state)
                try:
                    child.wait(timeout=options.interval)
                except subprocess.TimeoutExpired:
                    pass
            elapsed = time.monotonic() - t0
            state["max_gap_s"] = max(state["max_gap_s"], round(time.monotonic() - prev, 2))
            log.flush()
            result = (run / "worker.log").read_text(encoding="utf-8", errors="replace")
            passed = (child.returncode == 0 and "1 passed" in result and " finished" in result
                      and elapsed >= options.seconds and state["max_gap_s"] < 2 * options.interval + 5)
            state.update(status="passed" if passed else "failed", elapsed_s=round(elapsed, 2), exit_code=child.returncode)
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=10)
            if state["status"] in ("starting", "running"):
                state["status"] = "interrupted"
            state["ended_utc"] = datetime.now(timezone.utc).isoformat()
            write_status(status, state)
            worker.unlink(missing_ok=True)
    print(json.dumps(state))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
