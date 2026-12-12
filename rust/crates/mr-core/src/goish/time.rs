//! `time` package compatibility: RFC3339Nano JSON encoding of `time.Time`,
//! `time.ParseDuration`, `Duration.String` and the `15:04` clock layout.

use ::time::format_description::{parse_strftime_borrowed, well_known::Rfc3339};
use ::time::macros::{datetime, format_description};
use ::time::{Date, Month, OffsetDateTime, PlainDateTime, SignedDuration, UtcOffset};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::time::{Duration as StdDuration, Instant};

/// A Go `time.Time` value. The zero value is `0001-01-01T00:00:00Z`.
///
/// Like Go, a value from [`Time::now`] also carries a monotonic clock reading,
/// and `sub`, `before` and `after` use it when both sides have one. Rate limit
/// windows, session timeouts and confirmation deadlines therefore do not move
/// when the wall clock is stepped (NTP, a wrong RTC, an operator). Any other
/// way of making a `Time` (parsing, `from_unix`, `utc`, `truncate`) drops the
/// reading, and equality, ordering and hashing look at the wall clock only.
#[derive(Clone, Copy)]
pub struct Time(pub OffsetDateTime, Option<Instant>);

impl PartialEq for Time {
    fn eq(&self, other: &Time) -> bool {
        self.0 == other.0
    }
}

impl Eq for Time {}

impl PartialOrd for Time {
    fn partial_cmp(&self, other: &Time) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Time {
    fn cmp(&self, other: &Time) -> std::cmp::Ordering {
        self.0.cmp(&other.0)
    }
}

impl std::hash::Hash for Time {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.0.hash(state);
    }
}

/// `a - b` for two monotonic readings, signed like a Go duration.
fn mono_delta(a: Instant, b: Instant) -> Duration {
    if a >= b { Duration::from_std(a - b) } else { Duration(-Duration::from_std(b - a).0) }
}

fn mono_shift(reading: Instant, ns: i64) -> Option<Instant> {
    if ns >= 0 { reading.checked_add(StdDuration::from_nanos(ns as u64)) } else { reading.checked_sub(StdDuration::from_nanos(ns.unsigned_abs())) }
}

impl fmt::Debug for Time {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Time({})", self.rfc3339_nano())
    }
}

const ZERO_INSTANT: OffsetDateTime = datetime!(0001-01-01 00:00 UTC);

impl Default for Time {
    fn default() -> Self {
        Time::from_wall(ZERO_INSTANT)
    }
}

impl Time {
    /// A value without a monotonic reading.
    pub fn from_wall(wall: OffsetDateTime) -> Time {
        Time(wall, None)
    }

    pub fn now() -> Time {
        Time(OffsetDateTime::now_local().unwrap_or_else(|_| OffsetDateTime::now_utc()), Some(Instant::now()))
    }

    pub fn now_utc() -> Time {
        Time::from_wall(OffsetDateTime::now_utc())
    }

    pub fn zero() -> Time {
        Time::default()
    }

    pub fn is_zero(&self) -> bool {
        self.0 == ZERO_INSTANT
    }

    pub fn utc(&self) -> Time {
        Time::from_wall(self.0.to_offset(UtcOffset::UTC))
    }

    pub fn unix(&self) -> i64 {
        self.0.unix_timestamp()
    }

    pub fn unix_nano(&self) -> i64 {
        self.0.unix_timestamp_nanos().try_into().unwrap_or(i64::MIN)
    }

    pub fn from_unix(secs: i64, nanos: u32) -> Time {
        let wall = OffsetDateTime::from_unix_timestamp(secs).and_then(|t| t.replace_nanosecond(nanos));
        Time::from_wall(wall.unwrap_or(OffsetDateTime::UNIX_EPOCH))
    }

    /// Go `time.Date` in UTC, normalizing month and day overflow.
    pub fn date_utc(year: i64, month: i64, day: i64) -> Time {
        Time::from_wall(normalized_date(year, month, day).midnight().assume_utc())
    }

    /// Go `Time.AddDate`: calendar arithmetic with overflow normalization
    /// (March 31 minus one month is March 3 in a non-leap year).
    pub fn add_date(&self, years: i64, months: i64, days: i64) -> Time {
        let date = normalized_date(self.year() + years, self.month() + months, self.day() + days);
        Time::from_wall(self.0.replace_date(date))
    }

    /// Go `Time.Truncate`: rounds down relative to the zero time, so minute,
    /// hour and day multiples align with UTC boundaries.
    pub fn truncate(&self, d: Duration) -> Time {
        if d.0 <= 0 {
            return Time::from_wall(self.0);
        }
        const UNIX_TO_ZERO: i128 = 62_135_596_800 * 1_000_000_000;
        let abs = self.0.unix_timestamp_nanos() + UNIX_TO_ZERO;
        let truncated = abs - abs.rem_euclid(d.0 as i128) - UNIX_TO_ZERO;
        let wall = OffsetDateTime::from_unix_timestamp_nanos(truncated).ok().and_then(|t| t.checked_to_offset(self.0.offset()));
        Time::from_wall(wall.unwrap_or(self.0))
    }

    /// strftime formatting in the value's own offset.
    pub fn format(&self, layout: &str) -> String {
        match layout {
            "%Y-%m" => self.0.format(format_description!("[year]-[month]")),
            "%Y-%m-%d" => self.0.format(format_description!("[year]-[month]-[day]")),
            "%Y/%m/%d %H:%M:%S" => self.0.format(format_description!("[year]/[month]/[day] [hour]:[minute]:[second]")),
            _ => self.0.format(&parse_strftime_borrowed(layout).expect("valid strftime layout")),
        }
        .expect("complete date and time")
    }

    /// HTTP dates always use GMT, including local file modification times.
    pub fn http_date(&self) -> String {
        self.utc().0.format(format_description!("[weekday repr:short], [day] [month repr:short] [year] [hour]:[minute]:[second] GMT")).unwrap()
    }

    pub fn year(&self) -> i64 {
        self.0.year() as i64
    }

    pub fn month(&self) -> i64 {
        self.0.month() as i64
    }

    pub fn day(&self) -> i64 {
        self.0.day() as i64
    }

    pub fn add(&self, d: Duration) -> Time {
        Time(self.0.saturating_add(SignedDuration::nanoseconds(d.0)), self.1.and_then(|reading| mono_shift(reading, d.0)))
    }

    pub fn sub(&self, other: &Time) -> Duration {
        if let (Some(a), Some(b)) = (self.1, other.1) {
            return mono_delta(a, b);
        }
        let nanos = (self.0 - other.0).whole_nanoseconds();
        Duration(nanos.clamp(i64::MIN as i128, i64::MAX as i128) as i64)
    }

    pub fn before(&self, other: &Time) -> bool {
        match (self.1, other.1) {
            (Some(a), Some(b)) => a < b,
            _ => self.0 < other.0,
        }
    }

    pub fn after(&self, other: &Time) -> bool {
        match (self.1, other.1) {
            (Some(a), Some(b)) => a > b,
            _ => self.0 > other.0,
        }
    }

    /// Go `time.RFC3339Nano` formatting.
    pub fn rfc3339_nano(&self) -> String {
        self.0.format(&Rfc3339).unwrap_or_else(|_| {
            // Historical timestamps can have a negative year or an offset
            // with seconds. Keep Go's minute precision for such offsets.
            let mut text = self.local_string().replacen(' ', "T", 1);
            if self.0.offset().is_utc() {
                text.push('Z');
            } else {
                text.push_str(&self.0.format(format_description!("[offset_hour sign:mandatory]:[offset_minute]")).unwrap());
            }
            text
        })
    }

    /// Go `time.RFC3339` formatting (whole seconds).
    pub fn rfc3339(&self) -> String {
        Time::from_wall(self.0.replace_nanosecond(0).unwrap()).rfc3339_nano()
    }

    pub fn parse_rfc3339(value: &str) -> Option<Time> {
        let wall = OffsetDateTime::parse(value, &Rfc3339).ok()?;
        wall.checked_to_offset(UtcOffset::UTC)?;
        Some(Time::from_wall(wall))
    }

    fn local_string(&self) -> String {
        if self.0.nanosecond() == 0 {
            self.0.format(format_description!("[year]-[month]-[day] [hour]:[minute]:[second]")).unwrap()
        } else {
            self.0.format(format_description!("[year]-[month]-[day] [hour]:[minute]:[second].[subsecond]")).unwrap()
        }
    }
}

impl Serialize for Time {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.rfc3339_nano())
    }
}

impl<'de> Deserialize<'de> for Time {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = Option::<String>::deserialize(deserializer)?;
        match value {
            // Go leaves the value unchanged on JSON null.
            None => Ok(Time::default()),
            Some(text) => Time::parse_rfc3339(&text).ok_or_else(|| serde::de::Error::custom(format!("parsing time \"{}\" as RFC3339", text))),
        }
    }
}

/// A Go `time.Duration`: signed nanoseconds.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Default)]
pub struct Duration(pub i64);

impl Duration {
    pub const NANOSECOND: Duration = Duration(1);
    pub const MICROSECOND: Duration = Duration(1_000);
    pub const MILLISECOND: Duration = Duration(1_000_000);
    pub const SECOND: Duration = Duration(1_000_000_000);
    pub const MINUTE: Duration = Duration(60 * 1_000_000_000);
    pub const HOUR: Duration = Duration(3600 * 1_000_000_000);

    pub const fn secs(n: i64) -> Duration {
        Duration(n * 1_000_000_000)
    }

    pub const fn millis(n: i64) -> Duration {
        Duration(n * 1_000_000)
    }

    pub const fn minutes(n: i64) -> Duration {
        Duration(n * 60 * 1_000_000_000)
    }

    pub const fn hours(n: i64) -> Duration {
        Duration(n * 3600 * 1_000_000_000)
    }

    pub fn as_secs_f64(&self) -> f64 {
        self.0 as f64 / 1e9
    }

    pub fn seconds(&self) -> f64 {
        self.as_secs_f64()
    }

    pub fn to_std(&self) -> StdDuration {
        if self.0 <= 0 { StdDuration::ZERO } else { StdDuration::from_nanos(self.0 as u64) }
    }

    pub fn from_std(d: StdDuration) -> Duration {
        Duration(d.as_nanos().min(i64::MAX as u128) as i64)
    }

    pub fn truncate(&self, m: Duration) -> Duration {
        if m.0 <= 0 { *self } else { Duration(self.0 - self.0 % m.0) }
    }

    pub fn round(&self, m: Duration) -> Duration {
        if m.0 <= 0 {
            return *self;
        }
        let mut r = self.0 % m.0;
        if self.0 < 0 {
            r = -r;
            if r + r < m.0 {
                return Duration(self.0 + r);
            }
            return Duration(self.0 - m.0 + r);
        }
        if r + r < m.0 {
            return Duration(self.0 - r);
        }
        Duration(self.0 + m.0 - r)
    }
}

impl std::ops::Add for Duration {
    type Output = Duration;
    fn add(self, rhs: Duration) -> Duration {
        Duration(self.0 + rhs.0)
    }
}

impl std::ops::Mul<i64> for Duration {
    type Output = Duration;
    fn mul(self, rhs: i64) -> Duration {
        Duration(self.0 * rhs)
    }
}

impl fmt::Display for Duration {
    /// `Duration.String()`, e.g. `1h2m3.5s`, `150ms`, `0s`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&duration_string(self.0))
    }
}

fn fmt_frac(v: u64, prec: usize) -> (String, u64) {
    let mut digits = Vec::new();
    let mut v = v;
    let mut printed = false;
    for _ in 0..prec {
        let digit = v % 10;
        printed = printed || digit != 0;
        if printed {
            digits.push((b'0' + digit as u8) as char);
        }
        v /= 10;
    }
    let mut out = String::new();
    if printed {
        out.push('.');
        out.extend(digits.iter().rev());
    }
    (out, v)
}

fn duration_string(d: i64) -> String {
    let neg = d < 0;
    let u = d.unsigned_abs();
    let body = if u < 1_000_000_000 {
        if u == 0 {
            return "0s".into();
        }
        let (prec, unit) = if u < 1_000 {
            (0, "ns")
        } else if u < 1_000_000 {
            (3, "µs")
        } else {
            (6, "ms")
        };
        let (frac, int) = fmt_frac(u, prec);
        format!("{}{}{}", int, frac, unit)
    } else {
        let (frac, mut v) = fmt_frac(u, 9);
        let secs = v % 60;
        v /= 60;
        let mut out = format!("{}{}s", secs, frac);
        if v > 0 {
            let mins = v % 60;
            v /= 60;
            out = format!("{}m{}", mins, out);
            if v > 0 {
                out = format!("{}h{}", v, out);
            }
        }
        out
    };
    if neg { format!("-{}", body) } else { body }
}

/// `time.ParseDuration`.
pub fn parse_duration(input: &str) -> Result<Duration, String> {
    let err = || format!("time: invalid duration \"{}\"", input);
    let mut s = input;
    let mut neg = false;
    if let Some(rest) = s.strip_prefix('-') {
        neg = true;
        s = rest;
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest;
    }
    if s == "0" {
        return Ok(Duration(0));
    }
    if s.is_empty() {
        return Err(err());
    }
    let mut total: u64 = 0;
    while !s.is_empty() {
        let b = s.as_bytes();
        if !(b[0] == b'.' || b[0].is_ascii_digit()) {
            return Err(err());
        }
        // Integer part.
        let int_len = b.iter().take_while(|c| c.is_ascii_digit()).count();
        let pre = int_len > 0;
        let mut v: u64 = 0;
        for &c in &b[..int_len] {
            if v > (1u64 << 63) / 10 {
                return Err(err());
            }
            v = v * 10 + (c - b'0') as u64;
            if v > 1u64 << 63 {
                return Err(err());
            }
        }
        s = &s[int_len..];
        // Fraction.
        let mut f: u64 = 0;
        let mut scale: f64 = 1.0;
        let mut post = false;
        if let Some(rest) = s.strip_prefix('.') {
            s = rest;
            let frac_len = s.bytes().take_while(|c| c.is_ascii_digit()).count();
            post = frac_len > 0;
            let mut overflow = false;
            for c in s[..frac_len].bytes() {
                if overflow {
                    continue;
                }
                if f > (1u64 << 63) / 10 {
                    overflow = true;
                    continue;
                }
                let y = f * 10 + (c - b'0') as u64;
                if y > 1u64 << 63 {
                    overflow = true;
                    continue;
                }
                f = y;
                scale *= 10.0;
            }
            s = &s[frac_len..];
        }
        if !pre && !post {
            return Err(err());
        }
        // Unit.
        let unit_len = s.bytes().take_while(|c| *c != b'.' && !c.is_ascii_digit()).count();
        if unit_len == 0 {
            return Err(format!("time: missing unit in duration \"{}\"", input));
        }
        let unit = &s[..unit_len];
        s = &s[unit_len..];
        let multiplier: u64 = match unit {
            "ns" => 1,
            "us" | "µs" | "μs" => 1_000,
            "ms" => 1_000_000,
            "s" => 1_000_000_000,
            "m" => 60 * 1_000_000_000,
            "h" => 3600 * 1_000_000_000,
            _ => return Err(format!("time: unknown unit \"{}\" in duration \"{}\"", unit, input)),
        };
        if v > (1u64 << 63) / multiplier {
            return Err(err());
        }
        v *= multiplier;
        if f > 0 {
            v += (f as f64 * (multiplier as f64 / scale)) as u64;
            if v > 1u64 << 63 {
                return Err(err());
            }
        }
        total += v;
        if total > 1u64 << 63 {
            return Err(err());
        }
    }
    if neg {
        // total is at most 2^63, so its negation always fits an i64.
        return Ok(Duration((-(total as i128)) as i64));
    }
    if total > (1u64 << 63) - 1 {
        return Err(err());
    }
    Ok(Duration(total as i64))
}

/// `time.Parse("15:04", value)`: hour of one or two digits, minute of exactly two.
pub fn parse_clock(value: &str) -> Option<(u32, u32)> {
    let b = value.as_bytes();
    let (hour, rest) = getnum(b, false)?;
    if hour >= 24 {
        return None;
    }
    let rest = rest.strip_prefix(b":")?;
    let (minute, rest) = getnum(rest, true)?;
    if minute >= 60 || !rest.is_empty() {
        return None;
    }
    Some((hour, minute))
}

fn getnum(s: &[u8], fixed: bool) -> Option<(u32, &[u8])> {
    if s.is_empty() || !s[0].is_ascii_digit() {
        return None;
    }
    if s.len() < 2 || !s[1].is_ascii_digit() {
        if fixed {
            return None;
        }
        return Some(((s[0] - b'0') as u32, &s[1..]));
    }
    Some((((s[0] - b'0') * 10 + (s[1] - b'0')) as u32, &s[2..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations_match_go() {
        assert_eq!(parse_duration("12h").unwrap(), Duration::hours(12));
        assert_eq!(parse_duration("1m").unwrap(), Duration::MINUTE);
        assert_eq!(parse_duration("1.5h").unwrap(), Duration::minutes(90));
        assert_eq!(parse_duration("1h30m").unwrap(), Duration::minutes(90));
        assert_eq!(parse_duration("0").unwrap(), Duration(0));
        assert!(parse_duration("12").is_err());
        assert!(parse_duration("").is_err());
        assert!(parse_duration("1d").is_err());
        assert!(parse_duration(".h").is_err());
        assert_eq!(Duration::minutes(90).to_string(), "1h30m0s");
        assert_eq!(Duration::millis(150).to_string(), "150ms");
        assert_eq!(Duration(1_500_000_000).to_string(), "1.5s");
        assert_eq!(Duration(0).to_string(), "0s");
    }

    #[test]
    fn clock_layout_matches_go() {
        assert_eq!(parse_clock("09:05"), Some((9, 5)));
        assert_eq!(parse_clock("9:05"), Some((9, 5)));
        assert_eq!(parse_clock("23:59"), Some((23, 59)));
        assert_eq!(parse_clock("24:00"), None);
        assert_eq!(parse_clock("12:5"), None);
        assert_eq!(parse_clock("12:05x"), None);
    }

    #[test]
    fn time_json_matches_go() {
        assert_eq!(Time::default().rfc3339_nano(), "0001-01-01T00:00:00Z");
        let t = Time::parse_rfc3339("2026-10-26T12:00:00.120000000+02:00").unwrap();
        assert_eq!(t.rfc3339_nano(), "2026-10-26T12:00:00.12+02:00");
        assert!(Time::default().is_zero());
    }

    #[test]
    fn calendar_arithmetic_preserves_offsets_and_normalizes_day_overflow() {
        let local = Time::parse_rfc3339("2026-03-31T00:14:15.123456789+05:45").unwrap();
        assert_eq!(local.add_date(0, -1, 0).rfc3339_nano(), "2026-03-03T00:14:15.123456789+05:45");
        assert_eq!(local.utc().rfc3339(), "2026-03-30T18:29:15Z");
        assert_eq!(local.truncate(Duration::HOUR).rfc3339(), "2026-03-30T23:45:00+05:45");
        assert_eq!(local, local.utc());
        assert_eq!(local.format("%Y%m%dT%H%M%SZ"), "20260331T001415Z");
        assert_eq!(local.format("%Y/%m/%d %H:%M:%S"), "2026/03/31 00:14:15");
        assert_eq!(local.http_date(), "Mon, 30 Mar 2026 18:29:15 GMT");
        assert_eq!(Time::from_unix(-1, 999_999_999).unix_nano(), -1);
        assert_eq!(Time::date_utc(-1, 1, 1).rfc3339(), "-0001-01-01T00:00:00Z");
        assert!(Time::parse_rfc3339("9999-12-31T23:59:59-01:00").is_none());
    }
}

impl Time {
    /// Go `Time.String()` without a monotonic reading, which is how the
    /// pure-Go SQLite driver persists `time.Time` arguments:
    /// `2006-01-02 15:04:05.999999999 -0700 MST`.
    pub fn go_string(&self) -> String {
        let offset = self.0.offset().whole_seconds();
        let base = self.local_string();
        let sign = if offset < 0 { '-' } else { '+' };
        let abs = offset.abs();
        let numeric = format!("{}{:02}{:02}", sign, abs / 3600, (abs % 3600) / 60);
        let name = if offset == 0 { "UTC".to_string() } else { numeric.clone() };
        format!("{} {} {}", base, numeric, name)
    }

    /// Parses the text forms the pure-Go SQLite driver accepts for DATETIME
    /// columns: `Time.String()` output and the ISO-like layouts.
    pub fn parse_sqlite(value: &str) -> Option<Time> {
        let text = match value.find("m=") {
            Some(i) if i > 0 => &value[..i],
            _ => value,
        }
        .trim();
        // "2006-01-02 15:04:05.999999999 -0700 MST"
        if let Some((candidate, _)) = text.rsplit_once(' ') {
            let layout =
                format_description!("[year]-[month]-[day] [hour]:[minute]:[second][optional [.[subsecond]]] [offset_hour sign:mandatory][offset_minute]");
            if let Ok(t) = OffsetDateTime::parse(candidate, layout) {
                t.checked_to_offset(UtcOffset::UTC)?;
                return Some(Time::from_wall(t));
            }
        }
        if let Some(t) = Time::parse_rfc3339(text) {
            return Some(t);
        }
        let trimmed = text.strip_suffix('Z').unwrap_or(text);
        let layout = format_description!("[year]-[month]-[day][first [ ][T]][hour]:[minute][optional [:[second][optional [.[subsecond]]]]]");
        if let Ok(local) = PlainDateTime::parse(trimmed, layout) {
            return Some(Time::from_wall(local.assume_utc()));
        }
        let date = Date::parse(trimmed, format_description!("[year]-[month]-[day]")).ok()?;
        Some(Time::from_wall(date.midnight().assume_utc()))
    }
}

#[cfg(test)]
mod monotonic_time_tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_workers_use_the_configured_local_offset() {
        // Set TZ before the child starts. Changing the environment of a
        // multithreaded process would interfere with other tests.
        const ZONE: &str = "UTC-05:45";
        if std::env::var("TZ").as_deref() == Ok(ZONE) {
            let offset = std::thread::spawn(|| Time::now().0.offset()).join().unwrap();
            assert_eq!(offset.whole_minutes(), 345);
            return;
        }
        let result =
            std::process::Command::new(std::env::current_exe().unwrap()).env("TZ", ZONE).arg("linux_workers_use_the_configured_local_offset").status().unwrap();
        assert!(result.success());
    }

    /// The lab found a login lockout that outlived a clock step: a window
    /// opened while the wall clock was two hours ahead stayed "in the future"
    /// after the clock was put back. Intervals between two `Time::now()`
    /// values must follow the monotonic clock, as in Go.
    #[test]
    fn intervals_ignore_a_wall_clock_step() {
        let opened = Time::now();
        let mut later = Time::now();
        later.0 -= SignedDuration::hours(2);
        assert!(later.sub(&opened) > Duration::hours(-1), "elapsed time went negative with the wall clock");
        assert!(!later.before(&opened));

        let mut ahead = Time::now();
        ahead.0 += SignedDuration::hours(2);
        assert!(ahead.sub(&opened) < Duration::minutes(1), "a forward clock step must not look like elapsed time");
        assert!(!ahead.after(&opened.add(Duration::minutes(1))));
    }

    #[test]
    fn add_keeps_the_reading_and_other_constructors_drop_it() {
        let start = Time::now();
        let deadline = start.add(Duration::secs(30));
        assert_eq!(deadline.sub(&start), Duration::secs(30));
        assert_eq!(start.sub(&deadline), Duration::secs(-30));
        assert!(deadline.after(&start) && start.before(&deadline));

        // Without a reading on either side the wall clock decides, as before.
        let wall = Time::from_unix(1_000, 0);
        let moved = Time::from_unix(1_030, 0);
        assert_eq!(moved.sub(&wall), Duration::secs(30));
        assert_eq!(start.utc().sub(&wall), start.sub(&wall));
        assert_eq!(start.truncate(Duration::MINUTE).1, None);
    }

    #[test]
    fn equality_and_ordering_use_the_wall_clock_only() {
        let now = Time::now();
        let copy = Time::from_wall(now.0);
        assert_eq!(now, copy);
        assert_eq!(now.cmp(&copy), std::cmp::Ordering::Equal);
        let mut hasher_a = std::collections::hash_map::DefaultHasher::new();
        let mut hasher_b = std::collections::hash_map::DefaultHasher::new();
        std::hash::Hash::hash(&now, &mut hasher_a);
        std::hash::Hash::hash(&copy, &mut hasher_b);
        assert_eq!(std::hash::Hasher::finish(&hasher_a), std::hash::Hasher::finish(&hasher_b));
    }
}

#[cfg(test)]
mod sqlite_time_tests {
    use super::*;

    #[test]
    fn reads_legacy_offsets_fractional_seconds_and_utc_dates() {
        for (stored, expected) in [
            ("2024-02-29 12:34:56.000000001 -0330 NST m=+0.1", "2024-02-29T12:34:56.000000001-03:30"),
            ("2024-02-29 12:34:56.789+01:30", "2024-02-29T12:34:56.789+01:30"),
            ("2024-02-29T12:34:56.780", "2024-02-29T12:34:56.78Z"),
            ("2024-02-29 12:34", "2024-02-29T12:34:00Z"),
            ("2024-02-29T12:34Z", "2024-02-29T12:34:00Z"),
            ("2024-02-29", "2024-02-29T00:00:00Z"),
        ] {
            let parsed = Time::parse_sqlite(stored).unwrap_or_else(|| panic!("invalid date {stored}"));
            assert_eq!(parsed.rfc3339_nano(), expected);
            assert_eq!(Time::parse_sqlite(&parsed.go_string()), Some(parsed));
        }
        assert!(Time::parse_sqlite("2025-02-29").is_none());
        assert!(Time::parse_sqlite("2024-02-29T25:00Z").is_none());
    }

    #[test]
    fn go_string_round_trips_through_sqlite_parser() {
        let t = Time::parse_rfc3339("2026-10-26T12:34:56.120Z").unwrap();
        assert_eq!(t.go_string(), "2026-10-26 12:34:56.12 +0000 UTC");
        assert_eq!(Time::parse_sqlite(&t.go_string()).unwrap(), t);
        let whole = Time::parse_rfc3339("2026-10-26T12:34:56Z").unwrap();
        assert_eq!(whole.go_string(), "2026-10-26 12:34:56 +0000 UTC");
        assert_eq!(Time::parse_sqlite("2026-10-26T12:34:56Z").unwrap(), whole);
    }
}

fn normalized_date(year: i64, month: i64, day: i64) -> Date {
    let total = year * 12 + (month - 1);
    let month = Month::try_from((total.rem_euclid(12) + 1) as u8).unwrap();
    let year = i32::try_from(total.div_euclid(12)).unwrap_or_default();
    let first = Date::from_calendar_date(year, month, 1).unwrap_or(OffsetDateTime::UNIX_EPOCH.date());
    first.saturating_add(SignedDuration::days(day - 1))
}
