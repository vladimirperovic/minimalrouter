//! A sliding-window budget for wrong guesses of a secret.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// An attempt is charged before it is checked, so parallel requests cannot
/// outrun the limit, and refunded when it turns out not to be a wrong guess.
/// Normal use therefore never consumes the budget.
pub(crate) struct GuessBudget {
    limit: usize,
    window: Duration,
    spent: Mutex<HashMap<String, Vec<Instant>>>,
}

impl GuessBudget {
    pub(crate) fn new(limit: usize, window: Duration) -> GuessBudget {
        GuessBudget { limit, window, spent: Mutex::new(HashMap::new()) }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Vec<Instant>>> {
        self.spent.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn charge(&self, key: &str) -> bool {
        self.charge_at(key, Instant::now())
    }

    fn charge_at(&self, key: &str, now: Instant) -> bool {
        let mut spent = self.lock();
        // Keys are sessions and credential generations: few, but they must not
        // outlive their window.
        spent.retain(|_, times| {
            times.retain(|t| now.saturating_duration_since(*t) < self.window);
            !times.is_empty()
        });
        let times = spent.entry(key.to_string()).or_default();
        if times.len() >= self.limit {
            return false;
        }
        times.push(now);
        true
    }

    pub(crate) fn refund(&self, key: &str) {
        if let Some(times) = self.lock().get_mut(key) {
            times.pop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_wrong_guesses_inside_the_window_use_the_budget() {
        let budget = GuessBudget::new(3, Duration::from_secs(60));
        let start = Instant::now();
        for _ in 0..10 {
            assert!(budget.charge_at("session-a", start));
            budget.refund("session-a");
        }
        for _ in 0..3 {
            assert!(budget.charge_at("session-a", start));
        }
        assert!(!budget.charge_at("session-a", start), "a fourth wrong guess was admitted");
        assert!(budget.charge_at("session-b", start), "one session spent the budget of another");
        assert!(!budget.charge_at("session-a", start + Duration::from_secs(59)));
        assert!(budget.charge_at("session-a", start + Duration::from_secs(60)));
        assert_eq!(budget.lock().len(), 1, "expired keys must not accumulate");
    }

    #[test]
    fn parallel_guesses_cannot_outrun_the_limit() {
        let budget = GuessBudget::new(5, Duration::from_secs(60));
        let admitted = std::sync::atomic::AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..32 {
                scope.spawn(|| {
                    if budget.charge("session") {
                        admitted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    }
                });
            }
        });
        assert_eq!(admitted.into_inner(), 5);
    }
}
