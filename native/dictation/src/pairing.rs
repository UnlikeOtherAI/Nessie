//! One pairing offer at a time: a long QR secret and a six-digit fallback code,
//! both valid for two minutes and both spent by the first successful pairing.
//! Wrong attempts are limited across all callers, so a LAN guesser gets at
//! most five tries a minute against the one-in-a-million code.
use crate::service::equal_token;
use rand_core::{OsRng, RngCore};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};

pub const VALID_FOR: Duration = Duration::from_secs(120);
const FAILURE_WINDOW: Duration = Duration::from_secs(60);
const FAILURES_ALLOWED: usize = 5;

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// No live offer, an expired one, or a wrong code: 401.
    Wrong,
    /// More than five wrong codes in the last minute: 429.
    Limited,
}

pub struct Offer {
    pub secret: String,
    pub code: String,
}

#[derive(Default)]
pub struct Pairing {
    offer: Option<(Offer, Instant)>,
    failures: VecDeque<Instant>,
}

pub fn random_hex(bytes: usize) -> Result<String, String> {
    let mut value = vec![0u8; bytes];
    OsRng.try_fill_bytes(&mut value).map_err(|_| "runtime")?;
    Ok(value.iter().map(|b| format!("{b:02x}")).collect())
}

fn six_digits() -> Result<String, String> {
    // Rejection sampling keeps every code equally likely.
    loop {
        let mut bytes = [0u8; 4];
        OsRng.try_fill_bytes(&mut bytes).map_err(|_| "runtime")?;
        let value = u32::from_le_bytes(bytes);
        if value < 4_294_000_000 {
            return Ok(format!("{:06}", value % 1_000_000));
        }
    }
}

/// Device tokens are stored only as this digest; the token itself is 256 random bits.
pub fn digest(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

impl Pairing {
    /// A new offer replaces any earlier one.
    pub fn offer(&mut self, now: Instant) -> Result<&Offer, String> {
        let offer = Offer {
            secret: random_hex(16)?,
            code: six_digits()?,
        };
        Ok(&self.offer.insert((offer, now + VALID_FOR)).0)
    }
    pub fn active(&self, now: Instant) -> bool {
        self.offer.as_ref().is_some_and(|(_, expires)| now < *expires)
    }
    pub fn cancel(&mut self) {
        self.offer = None;
    }
    pub fn redeem(&mut self, code: &str, now: Instant) -> Result<(), Refusal> {
        while self
            .failures
            .front()
            .is_some_and(|failed| now.duration_since(*failed) >= FAILURE_WINDOW)
        {
            self.failures.pop_front();
        }
        if self.failures.len() >= FAILURES_ALLOWED {
            return Err(Refusal::Limited);
        }
        let accepted = self.offer.as_ref().is_some_and(|(offer, expires)| {
            now < *expires
                && (equal_token(code.as_bytes(), offer.secret.as_bytes())
                    | equal_token(code.as_bytes(), offer.code.as_bytes()))
        });
        if accepted {
            self.offer = None;
            Ok(())
        } else {
            self.failures.push_back(now);
            Err(Refusal::Wrong)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_offer_pairs_once_with_either_secret() {
        let now = Instant::now();
        let mut pairing = Pairing::default();
        let code = pairing.offer(now).unwrap().code.clone();
        assert_eq!(code.len(), 6);
        assert!(code.bytes().all(|b| b.is_ascii_digit()));
        assert!(pairing.active(now));
        assert_eq!(pairing.redeem(&code, now), Ok(()));
        assert!(!pairing.active(now));
        assert_eq!(pairing.redeem(&code, now), Err(Refusal::Wrong), "single use");
        let secret = pairing.offer(now).unwrap().secret.clone();
        assert_eq!(secret.len(), 32);
        assert_eq!(pairing.redeem(&secret, now), Ok(()));
    }
    #[test]
    fn an_offer_expires_after_two_minutes() {
        let now = Instant::now();
        let mut pairing = Pairing::default();
        let code = pairing.offer(now).unwrap().code.clone();
        assert!(pairing.active(now + VALID_FOR - Duration::from_secs(1)));
        assert!(!pairing.active(now + VALID_FOR));
        assert_eq!(pairing.redeem(&code, now + VALID_FOR), Err(Refusal::Wrong));
    }
    #[test]
    fn a_new_offer_replaces_the_old_one() {
        let now = Instant::now();
        let mut pairing = Pairing::default();
        let old = pairing.offer(now).unwrap().secret.clone();
        pairing.offer(now).unwrap();
        assert_eq!(pairing.redeem(&old, now), Err(Refusal::Wrong));
    }
    #[test]
    fn more_than_five_wrong_codes_a_minute_are_refused() {
        let now = Instant::now();
        let mut pairing = Pairing::default();
        let secret = pairing.offer(now).unwrap().secret.clone();
        for _ in 0..5 {
            assert_eq!(pairing.redeem("not it", now), Err(Refusal::Wrong));
        }
        assert_eq!(pairing.redeem("not it", now), Err(Refusal::Limited));
        // Even the right code waits until the window has passed.
        assert_eq!(pairing.redeem(&secret, now), Err(Refusal::Limited));
        let later = now + FAILURE_WINDOW;
        assert_eq!(pairing.redeem(&secret, later), Ok(()));
    }
    #[test]
    fn device_tokens_are_kept_as_digests() {
        let token = random_hex(32).unwrap();
        let stored = digest(&token);
        assert_eq!(stored.len(), 64);
        assert_ne!(stored, token);
        assert_eq!(stored, digest(&token));
    }
}
