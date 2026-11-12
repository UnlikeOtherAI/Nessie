# MCP refresh-family replay — decision pending

Finding 9 is held. This candidate does not change refresh replay, revoke a
successor when an old refresh token is reused, or add a reconnect requirement.
The current one-winner refresh compare-and-swap remains in place.

Proposed implementation, subject to the coordinator's recovery decision:

1. Give each OAuth credential one family. Retain only hashes of consumed
   refresh tokens, their credential/client binding, rotation time and expiry.
   Prune after the family's expiry plus the agreed replay-detection window.
2. Lock the family during refresh. A valid current token rotates once and
   records its predecessor hash in the same transaction. A known consumed
   hash must never issue another successor.
3. If the decision is to revoke on replay, atomically revoke the credential
   family when a matching client's consumed hash is presented. Access-token
   verification and refresh must both observe that revocation. Unknown tokens
   and another client's tokens must not revoke an unrelated family.
4. Agree how concurrent refreshes and a lost successful response are handled.
   Strict replay revocation ends the connection in either case and requires
   the person to authorize again through Security → Programs / the client's
   existing Connect flow. A retry grace period needs a distinct, bounded,
   authenticated retry proof; returning tokens from a consumed bearer hash
   alone would preserve the attack. Never retain raw tokens as a shortcut.

Pending acceptance tests (not implemented or passed): attacker-first rotation
followed by legitimate old-token use; two concurrent refreshes; response lost
after commit; authority outage before rotation; foreign-client replay; expired
lineage cleanup; manual revocation; successor access and refresh rejection;
and the existing clickable reconnect path after family revocation.

No migration or automatic family revocation should ship until the concurrency
and retry behavior is decided. This is a proposed change, not a completion claim.
