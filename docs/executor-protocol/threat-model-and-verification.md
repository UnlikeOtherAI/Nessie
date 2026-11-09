# 11. Threat model and mandatory verification

| Threat | Required control |
| --- | --- |
| Stolen pairing link or key replay | Short-lived single-use code, rate-limited mint/claim, proof of possession, human fingerprint confirmation, live claimant authority, the machine naming the team that took it with one-click Remove (§4.2 trade-off), certificate/key rotation fencing. |
| Confused deputy through shared agent | Exact private human **and** agent assignment plus exact operation grant and immutable run context. |
| Browser/CLI SSRF or DNS bypass | Guest-only forced gateway, no direct DNS/UDP/QUIC, pinned fetch on every route/redirect. |
| Guest writes host team | COW only; daemon-owned `team.promote` with no-follow manifest validation, approval, fencing, journaled recovery. |
| Lost command acknowledgement | Durable receipts and `unknown_outcome` mapped to existing `needs_setup`, never presumed success. |
| PA prompt injection mutates access | Prepare/structural-confirm/step-up flow in PA DM only; actor user rechecked at commit. |
| Host credential exfiltration | No host CLI home/keychain mount; an owner-private Codex source is copied only through a transient root-only initrd leaf into the conformance-gated guest home; no broker/server copy or raw-data retention. |
| Terminal spoofing | Typed lifecycle events are authoritative; terminal/ANSI output is display-only. |

Contract tests must cover enrollment replay and race, descriptor rollback, dual
connection fencing, availability and roster non-leakage, final-admin
offboarding, grant/revoke during binding, stale candidate handles, receipt-loss
recovery, forced egress bypasses, future broker revocation, hostile promotion
manifests, interrupted promotion, and PA confirmation/step-up replay.
