use rusqlite::{Connection, OptionalExtension, Transaction, params};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use super::*;
use crate::goish::errors::wrapf;
use crate::goish::time::Duration;

/// Just over a year, so "same month last year" works without unbounded growth.
const DEFAULT_RETENTION_MONTHS: i64 = 13;
/// Matches the nftables set size so neither side can outgrow the other.
pub(crate) const MAX_TRACKED_DEVICES: i64 = 512;
const RECENT_DAYS: i64 = 32;

/// Monthly per-device totals plus the last raw kernel counter for each host,
/// so a routerd restart cannot double-count traffic already recorded.
pub struct Store {
    conn: Mutex<Connection>,
    config: Option<Arc<crate::config::SQLiteStore>>,
}

impl Store {
    pub fn open(data_dir: &str) -> Result<Store> {
        std::fs::create_dir_all(data_dir).map_err(|e| wrapf("create accounting data directory", e))?;
        let path = std::path::Path::new(data_dir).join("accounting.db");
        let conn = Connection::open(&path).map_err(|e| wrapf("open accounting store", e))?;
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000; PRAGMA cache_size=-1000;")
            .map_err(|e| wrapf("initialize accounting store", e))?;
        crate::config::set_mode(&path.to_string_lossy(), 0o600).map_err(|e| wrapf("secure accounting store", e))?;
        migrate(&conn)?;
        Ok(Store { conn: Mutex::new(conn), config: None })
    }

    pub fn with_config(mut self, config: Arc<crate::config::SQLiteStore>) -> Self {
        self.config = Some(config);
        self
    }

    // Serialize the check with all traffic reads and writes. Acknowledge the
    // revision in the same database transaction that erases the counters.
    fn traffic(&self) -> Result<(MutexGuard<'_, Connection>, Option<u64>)> {
        let mut conn = self.lock();
        let Some(config) = &self.config else { return Ok((conn, None)) };
        let revision = config.accounting_clear_revision()?;
        if let Some(revision) = revision {
            let done: Option<u64> = conn.query_row("SELECT revision FROM traffic_cleared WHERE id=1", [], |r| r.get(0)).optional()?;
            if done != Some(revision) {
                let tx = conn.transaction()?;
                Self::delete_traffic(&tx)?;
                tx.execute("INSERT INTO traffic_cleared(id,revision) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision", [revision])?;
                tx.commit()?;
            }
        }
        Ok((conn, revision))
    }

    pub(crate) fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Folds one collection round into the monthly buckets. `generation`
    /// identifies the counter set the values were read from.
    pub fn record(&self, now: Time, rx: &[Counter], tx: &[Counter], retention_months: i64, generation: u64) -> Result<()> {
        let retention_months = if retention_months <= 0 { DEFAULT_RETENTION_MONTHS } else { retention_months };
        let limit = MAX_TRACKED_DEVICES.checked_mul(retention_months).ok_or_else(|| errorf!("accounting retention is too large"))?;
        let now = now.utc();
        let month = month_key(now);
        // Count this month and the preceding N-1. Subtracting months from
        // the 29th–31st can normalize back into the wrong month.
        let cutoff = Time::date_utc(now.year(), now.month(), 1).add_date(0, 1 - retention_months, 0).format("%Y-%m");
        let (mut conn, cleared) = self.traffic()?;
        // A sample begun before a disable may finish after the next enable.
        if cleared.is_some_and(|revision| generation <= revision) {
            return Ok(());
        }
        let txn = conn.transaction()?;
        let mut recent = HashMap::with_capacity(rx.len().max(tx.len()));
        record_counters(&txn, "rx", rx, generation, &mut recent).map_err(|e| wrapf("record download counters", e))?;
        record_counters(&txn, "tx", tx, generation, &mut recent).map_err(|e| wrapf("record upload counters", e))?;
        {
            let mut upsert = txn.prepare(
                "INSERT INTO device_month(address, month, rx_bytes, tx_bytes, last_seen) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(address, month) DO UPDATE SET rx_bytes = rx_bytes + excluded.rx_bytes,
                 tx_bytes = tx_bytes + excluded.tx_bytes, last_seen = excluded.last_seen",
            )?;
            for (address, (rx, tx)) in &recent {
                upsert.execute(params![address, month, rx, tx, now.unix()])?;
            }
        }
        record_insights(&txn, now, &recent).map_err(|e| wrapf("record recent traffic", e))?;
        // A router can boot with a stale clock. Keep newer monthly totals
        // until the clock catches up rather than erasing them at startup.
        txn.execute("DELETE FROM device_month WHERE month < ?", params![cutoff]).map_err(|e| wrapf("prune accounting history", e))?;
        if txn.query_row("SELECT COUNT(*) FROM device_month", [], |r| r.get::<_, i64>(0))? > limit {
            txn.execute(
                "DELETE FROM device_month WHERE rowid NOT IN (SELECT rowid FROM device_month ORDER BY month DESC, rx_bytes + tx_bytes DESC, address LIMIT ?)",
                params![limit],
            )
            .map_err(|e| wrapf("bound accounting rows", e))?;
        }
        txn.commit()?;
        Ok(())
    }

    /// The newest `limit` calendar months, devices sorted by total descending.
    pub fn months(&self, limit: i64) -> Result<List<MonthUsage>> {
        let limit = if limit <= 0 { 3 } else { limit };
        let (conn, _) = self.traffic()?;
        let mut stmt = conn.prepare(
            "SELECT address, month, rx_bytes, tx_bytes, last_seen FROM device_month WHERE month IN (SELECT DISTINCT month FROM device_month ORDER BY month DESC LIMIT ?) ORDER BY month DESC",
        )?;
        let rows = stmt.query_map(params![limit], |r| {
            let (rx, tx): (u64, u64) = (r.get(2)?, r.get(3)?);
            Ok((
                r.get::<_, String>(1)?,
                DeviceUsage { address: r.get(0)?, rx_bytes: rx, tx_bytes: tx, total_bytes: rx + tx, last_seen_utc: r.get(4)?, ..Default::default() },
            ))
        })?;
        // SQL already groups consecutive rows by month. Release the shared
        // connection before sorting the device lists for the dashboard.
        let mut out = List::<MonthUsage>::empty();
        for row in rows {
            let (month, usage) = row?;
            if let Some(bucket) = out.last_mut().filter(|bucket| bucket.month == month) {
                bucket.total_bytes = bucket.total_bytes.checked_add(usage.total_bytes).ok_or_else(|| errorf!("monthly traffic total overflow"))?;
                bucket.devices.push(usage);
            } else {
                out.push(MonthUsage { month, total_bytes: usage.total_bytes, devices: vec![usage].into() });
            }
        }
        drop(stmt);
        drop(conn);
        for bucket in out.iter_mut() {
            bucket.devices.sort_unstable_by(|a, b| b.total_bytes.cmp(&a.total_bytes).then_with(|| a.address.cmp(&b.address)));
        }
        Ok(out)
    }

    /// Clears all accounting history when the operator disables the feature.
    pub fn reset(&self) -> Result<()> {
        self.clear_history()
    }

    /// Deletes every per-device record and durably marks the disable as
    /// carried out in one transaction, so a failed clear is retried.
    pub fn clear_history(&self) -> Result<()> {
        let mut conn = self.lock();
        let txn = conn.transaction()?;
        Self::delete_traffic(&txn)?;
        txn.commit()?;
        Ok(())
    }

    fn delete_traffic(txn: &Transaction<'_>) -> Result<()> {
        for table in ["traffic_hour", "device_day", "traffic_clock", "device_month", "device_cursor"] {
            txn.execute(&format!("DELETE FROM {}", table), [])?;
        }
        txn.execute("INSERT INTO accounting_state(id, history_cleared) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET history_cleared = 1", [])?;
        Ok(())
    }

    /// Whether a disable has already been honored, so a restarted collector
    /// does not have to guess.
    pub fn history_cleared(&self) -> Result<bool> {
        let (conn, _) = self.traffic()?;
        match conn.query_row("SELECT history_cleared FROM accounting_state WHERE id = 1", [], |r| r.get::<_, i64>(0)).optional()? {
            Some(cleared) => Ok(cleared != 0),
            // A store carrying rows from a release that predates the flag
            // still has something to clear.
            None => Ok(conn.query_row("SELECT COUNT(*) FROM device_month", [], |r| r.get::<_, i64>(0))? == 0),
        }
    }

    pub fn mark_history_live(&self) -> Result<()> {
        self.traffic()?.0.execute("INSERT INTO accounting_state(id, history_cleared) VALUES (1, 0) ON CONFLICT(id) DO UPDATE SET history_cleared = 0", [])?;
        Ok(())
    }

    /// A bounded inventory projection with no destinations or DNS history.
    pub fn device_activity(&self, now: Time) -> Result<Vec<DeviceActivity>> {
        self.device_activity_page(now).map(|(rows, _)| rows)
    }

    /// Fetch one extra row to tell an exact fit from a truncated inventory.
    pub(crate) fn device_activity_page(&self, now: Time) -> Result<(Vec<DeviceActivity>, bool)> {
        let now = now.utc();
        let month = now.format("%Y-%m");
        let previous = Time::date_utc(now.year(), now.month(), 1).add_date(0, -1, 0).format("%Y-%m");
        let (conn, _) = self.traffic()?;
        let mut stmt = conn.prepare(
            "SELECT address, MAX(last_seen), SUM(CASE WHEN month = ? THEN rx_bytes + tx_bytes ELSE 0 END), MAX(CASE WHEN month = ? THEN 1 ELSE 0 END)
             FROM device_month WHERE month >= ? AND month <= ? GROUP BY address ORDER BY MAX(last_seen) DESC, address LIMIT ?",
        )?;
        let rows = stmt.query_map(params![month, previous, previous, month, MAX_TRACKED_DEVICES + 1], |r| {
            Ok(DeviceActivity { address: r.get(0)?, last_seen_epoch: r.get(1)?, month_bytes: r.get(2)?, new_this_month: r.get::<_, i64>(3)? == 0 })
        })?;
        let mut rows = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        let truncated = rows.len() > MAX_TRACKED_DEVICES as usize;
        rows.truncate(MAX_TRACKED_DEVICES as usize);
        Ok((rows, truncated))
    }

    /// Starts from a baseline after startup/reset or a collection gap; no
    /// pre-upgrade totals are assigned to the last 24 hours.
    pub fn record_firewall(&self, now: Time, generation: &str, seen: u64, accepted: u64) -> Result<()> {
        let mut conn = self.lock();
        let txn = conn.transaction()?;
        let clock: Option<(i64, String, u64, u64)> = txn
            .query_row("SELECT at,generation,seen,accepted FROM firewall_clock WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .optional()?;
        let (at, previous, old_seen, old_accepted) = clock.unwrap_or_default();
        let elapsed = now.unix() - at;
        if !generation.is_empty()
            && generation == previous
            && elapsed > 0
            && elapsed <= 180
            && seen >= old_seen
            && accepted >= old_accepted
            && seen - old_seen >= accepted - old_accepted
        {
            let allowed = accepted - old_accepted;
            let blocked = seen - old_seen - allowed;
            txn.execute(
                "INSERT INTO firewall_minute(minute,allowed,blocked,samples) VALUES(?,?,?,1) ON CONFLICT(minute) DO UPDATE SET allowed=allowed+excluded.allowed,blocked=blocked+excluded.blocked,samples=samples+1",
                params![now.utc().truncate(Duration::MINUTE).unix(), allowed, blocked],
            )?;
        }
        txn.execute(
            "INSERT INTO firewall_clock(id,at,generation,seen,accepted) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,generation=excluded.generation,seen=excluded.seen,accepted=excluded.accepted",
            params![now.unix(), generation, seen, accepted],
        )?;
        txn.execute("DELETE FROM firewall_minute WHERE minute<? OR minute>?", params![now.add(Duration::hours(-25)).unix(), now.add(Duration::MINUTE).unix()])?;
        txn.commit()?;
        Ok(())
    }

    pub fn firewall_activity(&self, now: Time) -> Result<FirewallActivity> {
        let until = now.utc().truncate(Duration::MINUTE).add(Duration::MINUTE);
        let from = until.add(Duration::hours(-24));
        let mut out = FirewallActivity { from, until: now.utc(), ..Default::default() };
        let mut conn = self.lock();
        let txn = conn.transaction()?;
        let last: i64 = txn.query_row("SELECT at FROM firewall_clock WHERE id=1", [], |r| r.get(0)).optional()?.unwrap_or(0);
        if last > 0 {
            out.collected_at = Some(Time::from_unix(last, 0));
            out.available = now.unix() - last >= 0 && now.unix() - last <= 180;
        }
        out.points = (0..48).map(|i| FirewallPoint { start: from.add(Duration::minutes(30 * i)), ..Default::default() }).collect();
        {
            let mut stmt = txn.prepare("SELECT minute,allowed,blocked,samples FROM firewall_minute WHERE minute>=? AND minute<? ORDER BY minute")?;
            let rows = stmt
                .query_map(params![from.unix(), until.unix()], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, u64>(1)?, r.get::<_, u64>(2)?, r.get::<_, i64>(3)?)))?;
            for row in rows {
                let (minute, allowed, blocked, samples) = row?;
                let point = &mut out.points[((minute - from.unix()) / 1800) as usize];
                point.allowed += allowed;
                point.blocked += blocked;
                point.samples += samples;
                out.allowed += allowed;
                out.blocked += blocked;
            }
        }
        txn.commit()?;
        Ok(out)
    }

    pub fn insights(&self, now: Time, period: &str) -> Result<Insights> {
        let mut result = Insights { period: period.into(), ..Default::default() };
        let (from, until, step) = insights_range(now, period)?;
        result.from = from;
        result.until = until;
        // One transaction, so panels agree during collection.
        let (mut conn, _) = self.traffic()?;
        let txn = conn.transaction()?;
        let clock: Option<(i64, i64)> =
            txn.query_row("SELECT started_at,last_at FROM traffic_clock WHERE id=1", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let (started, last) = clock.unwrap_or_default();
        if started > 0 {
            result.history_started_at = Some(Time::from_unix(started, 0));
        }
        if last > 0 {
            result.collected_at = Some(Time::from_unix(last, 0));
        }
        let point_end = if period == "today" { from.add(Duration::hours(24)) } else { until };
        let mut points: HashMap<i64, UsagePoint> = HashMap::new();
        let mut starts = Vec::new();
        let mut at = from;
        while at.before(&point_end) {
            points.insert(at.unix(), UsagePoint { start: at, ..Default::default() });
            starts.push(at.unix());
            at = at.add(step);
        }
        {
            let mut stmt =
                txn.prepare("SELECT hour,rx_bytes,tx_bytes,samples,observed_seconds,peak_mbps FROM traffic_hour WHERE hour>=? AND hour<? ORDER BY hour")?;
            let rows = stmt.query_map(params![from.unix(), until.unix()], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, u64>(1)?, r.get::<_, u64>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, f64>(5)?))
            })?;
            let step_seconds = step.0 / 1_000_000_000;
            for row in rows {
                let (hour, rx, upload, samples, seconds, peak) = row?;
                let key = from.unix() + (hour - from.unix()) / step_seconds * step_seconds;
                let Some(point) = points.get_mut(&key) else { continue };
                point.rx_bytes += rx;
                point.tx_bytes += upload;
                point.total_bytes += rx + upload;
                point.samples += samples;
                point.observed_seconds += seconds;
                result.rx_bytes += rx;
                result.tx_bytes += upload;
                result.total_bytes += rx + upload;
                result.observed_seconds += seconds;
                if result.peak_sample_mbps.is_none_or(|current| peak > current) {
                    result.peak_sample_mbps = Some(peak);
                }
            }
        }
        result.points = starts.iter().filter_map(|start| points.remove(start)).collect();
        {
            let mut stmt = txn.prepare(
                "SELECT address,SUM(rx_bytes),SUM(tx_bytes),MAX(last_seen) FROM device_day WHERE day>=? AND day<=? GROUP BY address ORDER BY SUM(rx_bytes)+SUM(tx_bytes) DESC,address LIMIT ?",
            )?;
            let rows = stmt.query_map(params![from.format("%Y-%m-%d"), until.add(Duration(-1)).format("%Y-%m-%d"), MAX_TRACKED_DEVICES], |r| {
                let (rx, tx): (u64, u64) = (r.get(1)?, r.get(2)?);
                Ok(DeviceUsage { address: r.get(0)?, rx_bytes: rx, tx_bytes: tx, total_bytes: rx + tx, last_seen_utc: r.get(3)?, ..Default::default() })
            })?;
            result.devices = rows.collect::<rusqlite::Result<_>>()?;
        }
        txn.commit()?;
        result.available = true;
        result.enabled = true;
        Ok(result)
    }
}

/// A bounded inventory projection, not a second copy of the monthly report.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeviceActivity {
    pub address: String,
    pub last_seen_epoch: i64,
    pub month_bytes: u64,
    pub new_this_month: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FirewallPoint {
    pub start: Time,
    pub allowed: u64,
    pub blocked: u64,
    pub samples: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FirewallActivity {
    pub available: bool,
    pub from: Time,
    pub until: Time,
    pub collected_at: Option<Time>,
    pub points: Vec<FirewallPoint>,
    pub allowed: u64,
    pub blocked: u64,
}

/// Aggregate byte deltas observed in a UTC hour/day. A point with no samples
/// is a gap, not proof of zero traffic.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct UsagePoint {
    pub start: Time,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub total_bytes: u64,
    pub samples: i64,
    pub observed_seconds: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Insights {
    pub available: bool,
    pub enabled: bool,
    pub period: String,
    pub from: Time,
    pub until: Time,
    pub history_started_at: Option<Time>,
    pub collected_at: Option<Time>,
    pub points: Vec<UsagePoint>,
    pub devices: Vec<DeviceUsage>,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub total_bytes: u64,
    pub peak_sample_mbps: Option<f64>,
    pub observed_seconds: i64,
}

/// UTC calendar boundaries, consistently with monthly usage.
pub fn insights_range(now: Time, period: &str) -> Result<(Time, Time, Duration)> {
    let now = now.utc();
    let today = Time::date_utc(now.year(), now.month(), now.day());
    match period {
        "today" => Ok((today, now, Duration::HOUR)),
        "yesterday" => Ok((today.add_date(0, 0, -1), today, Duration::HOUR)),
        "7d" => Ok((today.add_date(0, 0, -6), now, Duration::hours(24))),
        "30d" => Ok((today.add_date(0, 0, -29), now, Duration::hours(24))),
        _ => Err(errorf!("period must be today, yesterday, 7d or 30d")),
    }
}

/// Each successful read is a complete set for one direction. A quiet counter
/// can outlive its last monthly row, while a removed and re-added address
/// starts at zero even if its first reading exceeds the old counter.
fn record_counters<'a>(
    txn: &Transaction<'_>,
    direction: &str,
    counters: &'a [Counter],
    generation: u64,
    recent: &mut HashMap<&'a str, (u64, u64)>,
) -> rusqlite::Result<()> {
    let mut select = txn.prepare("SELECT address, last_raw, generation FROM device_cursor WHERE direction = ?")?;
    let mut previous = select
        .query_map([direction], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, u64>(1)?, r.get::<_, u64>(2)?))))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    let mut save = txn.prepare(
        "INSERT INTO device_cursor(address, direction, last_raw, generation) VALUES (?, ?, ?, ?)
         ON CONFLICT(address, direction) DO UPDATE SET last_raw = excluded.last_raw, generation = excluded.generation",
    )?;
    // A counter is cumulative. If an address is repeated in the snapshot,
    // only its final reading belongs to this collection round.
    let current: HashMap<_, _> = counters.iter().map(|c| (c.address.as_str(), c.bytes)).collect();
    for (address, bytes) in current {
        let old = previous.remove(address);
        if old == Some((bytes, generation)) {
            continue;
        }
        let (raw, old_generation) = old.unwrap_or((0, generation));
        let added = delta_across_generations(old_generation, generation, raw, bytes);
        save.execute(params![address, direction, bytes, generation])?;
        if added > 0 {
            let usage = recent.entry(address).or_default();
            if direction == "rx" {
                usage.0 = added;
            } else {
                usage.1 = added;
            }
        }
    }
    let mut remove = txn.prepare("DELETE FROM device_cursor WHERE address = ? AND direction = ?")?;
    for address in previous.keys() {
        remove.execute(params![address, direction])?;
    }
    Ok(())
}

/// Recent history begins with a fresh baseline: counters spanning an outage
/// cannot be assigned to an hour. Monthly totals keep those deltas.
fn record_insights(txn: &Transaction<'_>, now: Time, devices: &HashMap<&str, (u64, u64)>) -> rusqlite::Result<()> {
    let last: i64 = txn.query_row("SELECT last_at FROM traffic_clock WHERE id=1", [], |r| r.get(0)).optional()?.unwrap_or(0);
    let epoch = now.unix();
    let day = now.format("%Y-%m-%d");
    let elapsed = epoch - last;
    if last > 0 && elapsed > 0 && elapsed <= 600 {
        let (mut rx, mut upload) = (0u64, 0u64);
        let mut upsert = txn.prepare(
            "INSERT INTO device_day(address,day,rx_bytes,tx_bytes,last_seen) VALUES(?,?,?,?,?)
             ON CONFLICT(address,day) DO UPDATE SET rx_bytes=rx_bytes+excluded.rx_bytes, tx_bytes=tx_bytes+excluded.tx_bytes,last_seen=excluded.last_seen",
        )?;
        for (address, (downloaded, uploaded)) in devices {
            rx += downloaded;
            upload += uploaded;
            upsert.execute(params![address, day, downloaded, uploaded, epoch])?;
        }
        let peak = (rx + upload) as f64 * 8.0 / elapsed as f64 / 1e6;
        txn.execute(
            "INSERT INTO traffic_hour(hour,rx_bytes,tx_bytes,samples,observed_seconds,peak_mbps) VALUES(?,?,?,1,?,?) ON CONFLICT(hour) DO UPDATE SET rx_bytes=rx_bytes+excluded.rx_bytes,tx_bytes=tx_bytes+excluded.tx_bytes, samples=samples+1,observed_seconds=observed_seconds+excluded.observed_seconds,peak_mbps=MAX(peak_mbps,excluded.peak_mbps)",
            params![now.utc().truncate(Duration::HOUR).unix(), rx, upload, elapsed, peak],
        )?;
    }
    txn.execute(
        "INSERT INTO traffic_clock(id,started_at,last_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET last_at=excluded.last_at",
        params![epoch, epoch],
    )?;
    let cutoff = Time::date_utc(now.year(), now.month(), now.day()).add_date(0, 0, 1 - RECENT_DAYS);
    txn.execute("DELETE FROM traffic_hour WHERE hour < ? OR hour > ?", params![cutoff.unix(), epoch])?;
    txn.execute("DELETE FROM device_day WHERE day < ? OR day > ?", params![cutoff.format("%Y-%m-%d"), day])?;
    let limit = MAX_TRACKED_DEVICES * RECENT_DAYS;
    if txn.query_row("SELECT COUNT(*) FROM device_day", [], |r| r.get::<_, i64>(0))? > limit {
        txn.execute(
            "DELETE FROM device_day WHERE rowid NOT IN (SELECT rowid FROM device_day ORDER BY day DESC, rx_bytes+tx_bytes DESC, address LIMIT ?)",
            params![limit],
        )?;
    }
    Ok(())
}

fn migrate(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
    CREATE TABLE IF NOT EXISTS device_month (
        address TEXT NOT NULL, month TEXT NOT NULL, rx_bytes INTEGER NOT NULL DEFAULT 0, tx_bytes INTEGER NOT NULL DEFAULT 0,
        last_seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (address, month));
    CREATE INDEX IF NOT EXISTS idx_device_month_month ON device_month(month);
    CREATE TABLE IF NOT EXISTS device_cursor (
        address TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('rx','tx')), last_raw INTEGER NOT NULL DEFAULT 0,
        generation INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (address, direction));
    CREATE TABLE IF NOT EXISTS traffic_cleared (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS accounting_state (id INTEGER PRIMARY KEY CHECK(id = 1), history_cleared INTEGER NOT NULL DEFAULT 0);
    ",
    )
    .map_err(|e| wrapf("migrate accounting store", e))?;
    // Older databases predate the generation column.
    if let Err(err) = conn.execute("ALTER TABLE device_cursor ADD COLUMN generation INTEGER NOT NULL DEFAULT 0", [])
        && !err.to_string().contains("duplicate column name")
    {
        return Err(wrapf("migrate accounting cursors", err));
    }
    conn.execute_batch(
        "
    CREATE TABLE IF NOT EXISTS traffic_clock(id INTEGER PRIMARY KEY CHECK(id=1), started_at INTEGER NOT NULL, last_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS traffic_hour(hour INTEGER PRIMARY KEY, rx_bytes INTEGER NOT NULL DEFAULT 0, tx_bytes INTEGER NOT NULL DEFAULT 0,
      samples INTEGER NOT NULL DEFAULT 0, observed_seconds INTEGER NOT NULL DEFAULT 0, peak_mbps REAL NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS device_day(address TEXT NOT NULL, day TEXT NOT NULL, rx_bytes INTEGER NOT NULL DEFAULT 0,
      tx_bytes INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL, PRIMARY KEY(address,day));
    CREATE INDEX IF NOT EXISTS idx_device_day_day ON device_day(day);
    CREATE TABLE IF NOT EXISTS firewall_clock(id INTEGER PRIMARY KEY CHECK(id=1), at INTEGER NOT NULL, generation TEXT NOT NULL, seen INTEGER NOT NULL, accepted INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS firewall_minute(minute INTEGER PRIMARY KEY,allowed INTEGER NOT NULL,blocked INTEGER NOT NULL,samples INTEGER NOT NULL);
    ",
    )?;
    super::dns::migrate_dns(conn)
}

#[cfg(test)]
pub(super) fn test_store() -> Store {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    Store { conn: Mutex::new(conn), config: None }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counter(bytes: u64) -> Counter {
        Counter { address: "192.0.2.1".into(), bytes }
    }

    #[test]
    fn interrupted_history_migration_preserves_existing_rows_and_retries_failed_deletes() {
        let dir = std::env::temp_dir().join(format!("mr-traffic-clear-{}-{}", std::process::id(), Time::now().unix_nano()));
        let path = dir.to_str().unwrap();
        let config = Arc::new(crate::config::SQLiteStore::new(path).unwrap());
        let mut cfg = config.get_latest_config().unwrap();
        cfg.revision += 1;
        cfg.accounting.enabled = true;
        config.save_config(&cfg).unwrap();
        let store = Store::open(path).unwrap().with_config(config.clone());
        store.record(Time::now(), &[counter(12)], &[], 1, cfg.revision).unwrap();
        store.set_dns_settings(&DNSSettings { enabled: true, retention_days: 7 }).unwrap();
        // Simulate an upgrade stopped after the first new table was created.
        store.lock().execute_batch("DROP TABLE dns_clear").unwrap();
        drop(store);
        let store = Store::open(path).unwrap().with_config(config.clone());
        assert_eq!(store.months(1).unwrap()[0].total_bytes, 12);
        assert_eq!(store.dns_settings().unwrap().retention_days, 7);
        assert!(store.pending_dns_clear().unwrap().is_none());
        cfg.revision += 1;
        cfg.accounting.enabled = false;
        config.save_config(&cfg).unwrap();
        cfg.revision += 1;
        cfg.accounting.enabled = true;
        config.save_config(&cfg).unwrap();
        store.lock().execute_batch("CREATE TEMP TRIGGER reject_ack BEFORE INSERT ON traffic_cleared BEGIN SELECT RAISE(ABORT, 'disk full'); END").unwrap();
        assert!(store.months(1).is_err());
        assert!(store.insights(Time::now(), "today").is_err());
        assert!(store.device_activity(Time::now()).is_err());
        assert!(store.mark_history_live().is_err());
        assert_eq!(store.lock().query_row("SELECT COUNT(*) FROM device_month", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        drop(store);
        let store = Store::open(path).unwrap().with_config(config);
        store.mark_history_live().unwrap();
        assert!(store.months(1).unwrap().is_empty());
        drop(store);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn retention_counts_the_current_utc_month_even_on_a_short_month_boundary() {
        let store = test_store();
        for month in 1..=3 {
            store.record(Time::date_utc(2026, month, 1), &[counter(month as u64 * 10)], &[], 2, 1).unwrap();
        }
        for day in [1, 31] {
            store.record(Time::date_utc(2026, 3, day), &[counter(30)], &[], 2, 1).unwrap();
            let months = store.months(6).unwrap();
            assert_eq!(months.iter().map(|m| m.month.as_str()).collect::<Vec<_>>(), ["2026-03", "2026-02"]);
        }
    }

    #[test]
    fn monthly_devices_are_ranked_consistently_across_equal_totals() {
        let store = test_store();
        let now = Time::date_utc(2026, 3, 1);
        let second = Counter { address: "192.0.2.2".into(), bytes: 20 };
        let third = Counter { address: "192.0.2.3".into(), bytes: 40 };
        store.record(now, &[second, third, counter(5)], &[counter(15)], 2, 1).unwrap();
        let months = store.months(1).unwrap();
        assert_eq!(months[0].total_bytes, 80);
        assert_eq!(months[0].devices.iter().map(|d| d.address.as_str()).collect::<Vec<_>>(), ["192.0.2.3", "192.0.2.1", "192.0.2.2"]);
    }

    #[test]
    fn temporary_clock_rollback_preserves_newer_monthly_totals() {
        let store = test_store();
        let now = Time::date_utc(2026, 3, 1);
        store.record(now, &[counter(100)], &[], 2, 1).unwrap();
        store.record(Time::from_unix(0, 0), &[counter(100)], &[], 2, 1).unwrap();
        store.record(now.add(Duration::minutes(5)), &[counter(110)], &[], 2, 1).unwrap();
        assert_eq!(store.months(2).unwrap()[0].total_bytes, 110);
    }

    #[test]
    fn idle_counter_survives_month_pruning_but_an_expired_counter_starts_fresh() {
        let store = test_store();
        let feb = Time::date_utc(2026, 2, 1);
        store.record(feb.add(Duration::minutes(-5)), &[counter(100)], &[counter(50)], 1, 1).unwrap();
        store.record(feb, &[counter(100)], &[counter(50)], 1, 1).unwrap();
        assert!(store.months(3).unwrap().is_empty());
        store.record(feb.add(Duration::minutes(5)), &[counter(110)], &[counter(70)], 1, 1).unwrap();
        store.record(feb.add(Duration::minutes(10)), &[], &[counter(75)], 1, 1).unwrap();
        store.record(feb.add(Duration::minutes(15)), &[counter(120)], &[counter(80)], 1, 1).unwrap();
        store.record(feb.add(Duration::minutes(20)), &[counter(140)], &[counter(90)], 1, 2).unwrap();
        let monthly = store.months(3).unwrap();
        let daily = store.insights(feb.add(Duration::minutes(21)), "today").unwrap();
        assert_eq!((daily.rx_bytes, daily.tx_bytes, daily.total_bytes), (270, 120, 390));
        assert_eq!(monthly[0].total_bytes, daily.total_bytes);
        assert_eq!(monthly[0].devices, daily.devices.into());
    }

    #[test]
    fn device_history_keeps_exactly_32_utc_dates() {
        let store = test_store();
        let start = Time::date_utc(2026, 1, 1);
        store.record(start, &[counter(1)], &[], 13, 1).unwrap();
        store.record(start.add(Duration::minutes(5)), &[counter(2)], &[], 13, 1).unwrap();
        let count = || store.lock().query_row("SELECT COUNT(*) FROM device_day", [], |r| r.get::<_, i64>(0)).unwrap();
        store.record(start.add_date(0, 0, 31), &[], &[], 13, 1).unwrap();
        assert_eq!(count(), 1);
        store.record(start.add_date(0, 0, 32), &[], &[], 13, 1).unwrap();
        assert_eq!(count(), 0);
    }

    #[test]
    fn failed_round_does_not_advance_counters_or_partially_apply_totals() {
        let store = test_store();
        let now = Time::date_utc(2026, 12, 1);
        store.record(now, &[counter(10)], &[counter(50)], 13, 1).unwrap();
        assert!(store.record(now, &[counter(20)], &[counter(u64::MAX)], 13, 1).is_err());
        assert!(store.record(now, &[], &[], i64::MAX, 1).is_err());
        store.record(now.add(Duration::minutes(5)), &[counter(30), counter(30)], &[counter(55)], 13, 1).unwrap();
        assert_eq!(store.months(3).unwrap()[0].total_bytes, 85);
        assert_eq!(store.insights(now.add(Duration::minutes(6)), "today").unwrap().total_bytes, 25);
    }

    #[test]
    fn dns_batches_preserve_existing_pairs_and_count_overflow_once() {
        let store = test_store();
        let now = Time::date_utc(2026, 3, 1).add(Duration::HOUR);
        let day = utc_day(now);
        let limit = super::super::dns::MAX_DNS_DAILY_ROWS;
        let mut batch = DNSFlush::default();
        let key = |n| DNSDailyKey { day, address: "192.0.2.1".into(), site: format!("site-{n:05}.test") };
        let count = |lookups| DNSDailyCount { lookups, first_seen: day, last_seen: now.unix() };
        for n in 0..=limit {
            batch.daily.insert(key(n), count(1));
        }
        batch.daily.insert(key(limit), count(3));
        let hour = DNSHourlyKey { hour: day, address: "192.0.2.1".into() };
        batch.hourly.insert(hour.clone(), limit as u64 + 3);
        store.record_dns(now, &batch).unwrap();
        batch.daily.clear();
        batch.daily.insert(key(limit), count(2));
        batch.daily.insert(key(limit - 1), count(7));
        batch.hourly.insert(hour, 9);
        store.record_dns(now, &batch).unwrap();
        let activity = store.dns_activity(now, &DNSQuery { period: "today".into(), ..Default::default() }).unwrap();
        assert_eq!(activity.site_count, limit);
        assert_eq!(activity.total_lookups, limit as u64 + 12);
        assert_eq!(activity.points[0].lookups, activity.total_lookups);
        assert_eq!(activity.unitemized_lookups, 8);
        assert_eq!(activity.sites[0].site, key(limit).site);
        assert_eq!(activity.sites[0].lookups, 5);
    }
}
