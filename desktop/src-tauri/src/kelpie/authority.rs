use std::sync::atomic::{AtomicU64, Ordering};

/// Assigned before blocking work is scheduled, independently of helper lifetime.
#[derive(Default)]
pub struct AuthorityGeneration(AtomicU64);

impl AuthorityGeneration {
    pub fn ingress(&self, revoke: bool) -> u64 {
        if revoke {
            self.0.fetch_add(1, Ordering::SeqCst) + 1
        } else {
            self.0.load(Ordering::SeqCst)
        }
    }

    pub fn is_current(&self, generation: u64) -> bool {
        self.0.load(Ordering::SeqCst) == generation
    }
}

/// The helper's event-routing fence follows the same ingress order as grants.
pub struct AuthorityFence {
    generation: u64,
    session: String,
}

impl AuthorityFence {
    pub fn new(session: String) -> Self {
        Self {
            generation: 0,
            session,
        }
    }

    pub fn advance(&mut self, generation: u64, session: Option<&str>) -> bool {
        if generation < self.generation {
            return false;
        }
        self.generation = generation;
        if let Some(session) = session {
            self.session = session.to_owned();
        }
        true
    }

    pub fn session(&self) -> &str {
        &self.session
    }
}

#[cfg(test)]
mod tests {
    use super::{AuthorityFence, AuthorityGeneration};

    #[test]
    fn superseded_work_cannot_replace_the_helpers_event_fence() {
        let mut fence = AuthorityFence::new("original".into());
        assert!(fence.advance(1, None));
        assert!(!fence.advance(0, Some("stale")));
        assert_eq!(fence.session(), "original");
        assert!(fence.advance(1, Some("current")));
        assert!(fence.advance(1, None));
        assert!(!fence.advance(0, Some("stale")));
        assert_eq!(fence.session(), "current");
    }

    #[test]
    fn delayed_authorization_cannot_adopt_the_revoked_generation() {
        let authority = AuthorityGeneration::default();
        let queued_open = authority.ingress(false);
        let queued_authorize = authority.ingress(false);
        let deauthorize = authority.ingress(true);
        assert!(!authority.is_current(queued_open));
        assert!(!authority.is_current(queued_authorize));
        assert!(authority.is_current(deauthorize));
        let new_authorize = authority.ingress(false);
        assert_eq!(new_authorize, deauthorize);
        assert!(authority.is_current(new_authorize));
        authority.ingress(true);
        assert!(!authority.is_current(new_authorize));
    }
}
