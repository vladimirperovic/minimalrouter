//! Downloaded block lists stored as two alternating SQLite slots per category.

use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{BufRead, Read, Write};

use super::policy::{MAX_FEED_BYTES, MAX_FEED_DOMAINS, Source, domain};
use crate::errorf;
use crate::goish::errors::Result;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Catalog {
    pub category: String,
    pub label: String,
    pub url: String,
    pub hash: String,
    pub entries: i64,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub error: String,
}

pub(crate) fn catalog_path(dir: &std::path::Path, id: &str, slot: usize) -> std::path::PathBuf {
    dir.join(format!("{}-{}.db", id, slot))
}

fn open_catalog(path: &std::path::Path, readonly: bool) -> Result<Connection> {
    let conn = if readonly { Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)? } else { Connection::open(path)? };
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA cache_size=-512; PRAGMA max_page_count=16384; PRAGMA busy_timeout=1000;")?;
    if !readonly {
        conn.query_row("PRAGMA journal_mode=OFF", [], |_| Ok(()))?;
        conn.execute_batch("PRAGMA synchronous=OFF;")?;
    }
    Ok(conn)
}

fn meta_for(source: &Source) -> Catalog {
    Catalog { category: source.id.into(), label: source.label.into(), url: source.url(), ..Default::default() }
}

pub(crate) struct CatalogIndex {
    pub meta: Catalog,
    conn: std::sync::Mutex<Connection>,
}

impl CatalogIndex {
    pub fn find(&self, name: &str) -> Result<String> {
        catalog_match(&self.conn.lock().unwrap_or_else(|e| e.into_inner()), name)
    }
}

pub(crate) fn read_catalog(path: &std::path::Path, source: &Source) -> Result<CatalogIndex> {
    let mut meta = meta_for(source);
    let conn = open_catalog(path, true)?;
    (meta.hash, meta.entries, meta.updated_at) =
        conn.query_row("SELECT hash,entries,updated_at FROM metadata", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    if meta.entries < 1 || meta.entries > MAX_FEED_DOMAINS as i64 || meta.hash.len() != 64 {
        return Err(errorf!("invalid catalog metadata"));
    }
    Ok(CatalogIndex { meta, conn: std::sync::Mutex::new(conn) })
}

pub(crate) fn build_catalog(
    path: &std::path::Path,
    source: &Source,
    body: impl Read,
    allow_write: Option<&(dyn Fn() -> bool + Send + Sync)>,
) -> Result<Catalog> {
    let mut meta = meta_for(source);
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
        _ => {}
    }
    let mut conn = open_catalog(path, false)?;
    conn.execute_batch("CREATE TABLE domains(domain TEXT PRIMARY KEY) WITHOUT ROWID; CREATE TABLE metadata(hash TEXT, entries INTEGER, updated_at INTEGER)")?;
    let tx = conn.transaction()?;
    {
        let mut insert = tx.prepare("INSERT OR IGNORE INTO domains(domain) VALUES (?)")?;
        let mut limited = body.take(MAX_FEED_BYTES as u64 + 1);
        let mut reader = std::io::BufReader::with_capacity(4096, &mut limited);
        let (mut bad, mut total) = (0usize, 0usize);
        let mut line = Vec::new();
        loop {
            line.clear();
            let n = reader.read_until(b'\n', &mut line)?;
            if n == 0 {
                break;
            }
            // bufio.Scanner with a 4 KiB buffer rejects longer tokens.
            let text = String::from_utf8_lossy(&line);
            let text = text.strip_suffix('\n').unwrap_or(&text);
            let text = text.strip_suffix('\r').unwrap_or(text);
            if text.len() > 4096 {
                return Err(errorf!("bufio.Scanner: token too long"));
            }
            let entry = text.strip_prefix('\u{feff}').unwrap_or(text).trim();
            if entry.is_empty() || entry.starts_with('#') {
                continue;
            }
            total += 1;
            if total > MAX_FEED_DOMAINS * 2 {
                return Err(errorf!("list exceeds row limit"));
            }
            if total % 2048 == 0 && allow_write.is_some_and(|f| !f()) {
                return Err(errorf!("list refresh paused by storage pressure"));
            }
            let Some(d) = domain(entry) else {
                bad += 1;
                continue;
            };
            meta.entries += insert.execute(params![d])? as i64;
            if meta.entries > MAX_FEED_DOMAINS as i64 {
                return Err(errorf!("list exceeds appliance domain limit"));
            }
        }
        drop(reader);
        if limited.limit() == 0 {
            return Err(errorf!("list exceeds download limit"));
        }
        if meta.entries < 1 || bad * 100 > total {
            return Err(errorf!("empty or invalid domain list"));
        }
        // Extra names are added only to a download that is already valid.
        for extra in source.extra {
            let d = domain(extra).ok_or_else(|| errorf!("invalid built-in domain"))?;
            meta.entries += insert.execute(params![d])? as i64;
        }
        if meta.entries > MAX_FEED_DOMAINS as i64 {
            return Err(errorf!("list exceeds appliance domain limit"));
        }
        let mut hash = Sha256::new();
        let mut stmt = tx.prepare("SELECT domain FROM domains ORDER BY domain")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let d: String = row.get(0)?;
            hash.update(d.as_bytes());
            hash.update(b"\n");
        }
        meta.hash = hex::encode(hash.finalize());
    }
    meta.updated_at = crate::goish::time::Time::now().unix();
    tx.execute("INSERT INTO metadata VALUES (?,?,?)", params![meta.hash, meta.entries, meta.updated_at])?;
    tx.commit()?;
    drop(conn);
    let file = std::fs::OpenOptions::new().read(true).write(true).open(path)?;
    crate::config::set_mode(&path.to_string_lossy(), 0o600)?;
    file.sync_all()?;
    Ok(meta)
}

pub(crate) fn download_catalog(
    path: &std::path::Path,
    source: &Source,
    previous: &Catalog,
    allow_write: Option<&(dyn Fn() -> bool + Send + Sync)>,
) -> Result<Catalog> {
    let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(180)).redirects(0).build();
    let mut url = source.url();
    let mut response = None;
    // Follow at most three redirects, and only within cdn.jsdelivr.net.
    for _ in 0..4 {
        match agent.get(&url).call() {
            Ok(r) if (300..400).contains(&r.status()) => {
                let next = r.header("location").unwrap_or("").to_string();
                if !next.starts_with("https://cdn.jsdelivr.net/") {
                    return Err(errorf!("list redirect refused"));
                }
                url = next;
            }
            Ok(r) => {
                response = Some(r);
                break;
            }
            Err(ureq::Error::Status(code, _)) => return Err(errorf!("list download returned HTTP {}", code)),
            Err(e) => return Err(errorf!("{}", e)),
        }
    }
    let response = response.ok_or_else(|| errorf!("list redirect refused"))?;
    if response.status() != 200 {
        return Err(errorf!("list download returned HTTP {}", response.status()));
    }
    let result = build_catalog(path, source, response.into_reader(), allow_write).and_then(|meta| {
        if previous.entries > 0 && meta.entries < previous.entries / 2 {
            return Err(errorf!("list shrank by more than half; previous list retained"));
        }
        Ok(meta)
    });
    if result.is_err() {
        let _ = std::fs::remove_file(path);
    }
    result
}

pub(crate) fn emit_catalog(path: &std::path::Path, w: &mut dyn Write) -> Result<()> {
    let conn = open_catalog(path, true)?;
    let mut stmt = conn.prepare("SELECT domain FROM domains ORDER BY domain")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let d: String = row.get(0)?;
        w.write_all(d.as_bytes())?;
        w.write_all(b"\n")?;
    }
    Ok(())
}

fn catalog_match(conn: &Connection, name: &str) -> Result<String> {
    let mut candidate = name;
    while candidate.contains('.') {
        let found: Option<String> = conn.query_row("SELECT domain FROM domains WHERE domain=?", params![candidate], |r| r.get(0)).optional()?;
        if let Some(found) = found {
            return Ok(found);
        }
        candidate = &candidate[candidate.find('.').unwrap() + 1..];
    }
    Ok(String::new())
}

#[cfg(test)]
#[test]
#[ignore = "builds two 300,000-domain SQLite catalogs"]
fn full_catalog_round_trips_and_rejects_an_oversized_refresh() {
    let dir = std::env::temp_dir().join(format!("mr-full-catalog-{}-{}", std::process::id(), crate::goish::time::Time::now().unix_nano()));
    std::fs::create_dir(&dir).unwrap();
    let source = &super::policy::sources()[0];
    let active = catalog_path(&dir, source.id, 0);
    let next = catalog_path(&dir, source.id, 1);
    let mut body = Vec::new();
    for i in 0..MAX_FEED_DOMAINS {
        writeln!(&mut body, "item-{i:06}.example.org").unwrap();
    }
    let start = std::time::Instant::now();
    let meta = build_catalog(&active, source, &body[..], None).unwrap();
    assert_eq!(meta.entries, MAX_FEED_DOMAINS as i64);
    assert_eq!(meta.hash, hex::encode(Sha256::digest(&body)));
    let build_time = start.elapsed();
    let mut emitted = Vec::new();
    emit_catalog(&active, &mut emitted).unwrap();
    assert_eq!(body.len(), emitted.len());
    assert!(body == emitted);
    let index = read_catalog(&active, source).unwrap();
    assert_eq!(index.meta.hash, meta.hash);
    assert_eq!(index.find("sub.item-000000.example.org").unwrap(), "item-000000.example.org");
    assert!(index.find("absent.example.org").unwrap().is_empty());
    eprintln!("{} entries, build {build_time:?}, total including export {:?}", meta.entries, start.elapsed());

    writeln!(&mut body, "overflow.example.org").unwrap();
    let error = build_catalog(&next, source, &body[..], None).unwrap_err();
    assert!(error.to_string().contains("domain limit"));
    assert!(read_catalog(&next, source).is_err());
    let last = format!("item-{:06}.example.org", MAX_FEED_DOMAINS - 1);
    assert_eq!(index.find(&last).unwrap(), last);
    drop(index);
    assert_eq!(read_catalog(&active, source).unwrap().meta.hash, meta.hash);
    std::fs::remove_dir_all(dir).unwrap();
}
