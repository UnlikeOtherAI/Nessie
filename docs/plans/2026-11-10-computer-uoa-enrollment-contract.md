# UOA contract needed for unattended Computer enrollment

Status: required upstream contract, not an implemented UOA endpoint. This is the
authority dependency of [one Computer installation](2026-11-10-computer-installation-connections.md).
UOA must own it; Nessie must not implement a substitute identity or membership
authority. Endpoint names and wire schemas remain upstream decisions.

## Why the existing contract cannot do this

The exact inspected source is UnlikeOtherAI/UnlikeOtherAuthenticator
`3cda997dead4e0e1ce79b7733c645e891c517472`, linked by retained deployment evidence
to `uoa-auth-00367-s9g`. The source assertions below are verified from that
revision, not from an older local checkout or a newly executed authority call.

| Source | Contract |
| --- | --- |
| `API/src/services/session-assurance.service.ts:48-73` | The exact reference, person, client, organization, team and credential epoch must match. The user must be active with that current epoch; an active row in the original exact refresh family must cover the assurance deadline. |
| `session-assurance.service.ts:55-109` | Every ancestor must retain the same source and immutable authentication fields; current org/team, SSO policy/connection and independent-source admission remain required. |
| `session-assurance.service.ts:119-127` | A successor cannot change the parent's source, epoch or authentication evidence, or outlive the parent's absolute deadline. |
| `API/src/services/refresh-token.service.ts:353-395` | Ordinary transport rotation inherits its TTL and atomically replaces its predecessor. It does not authorize changing a Computer's captured original. |
| `refresh-token.service.ts:119-137,158-176,416-457` | Replay/corruption security invalidation can increment the person's epoch. Explicit family revocation normally takes that security path unless its caller requests family-only revocation. An epoch mismatch must not be dismissed as cache staleness. |
| `API/src/services/oauth/native-refresh.service.ts` | Registered native apps use the same human refresh-family, replay and credential-epoch machinery. Registering another native client is not a machine standing-authorization contract. |
| `API/src/services/confidential-assurance-validation.service.ts` | Original validation admits the exact captured human scope; it does not exchange an old original for the latest login. |

The inspected schema, OAuth and credential service inventory has no verified
general-purpose device-key-bound standing grant for Computer team connections.
The existing native refresh and purpose-specific job/financial grants cannot be
reused for this purpose. A valid ordinary human refresh may preserve an already
valid original within its deadline; it does not provide indefinite unattended
machine authority. Nessie's pairing record does not itself hold the original
UOA rotating human refresh token as a separate device enrollment.

The retained originals for two current recovery cases have a current epoch
mismatch. Their original family/deadline and structural checks passed in the
retained metadata. Neither the time nor the unique cause of the epoch change
was established. This contract cannot silently grandfather those originals.

## Required upstream authority

### Explicit creation and exact binding

UOA issues a separately revocable standing enrollment only after a human action
authorizes a named Computer installation for one exact product, organization and
team. Creation needs both current human assurance/entitlement and a fresh proof
of possession from the protected service-scoped installation key. Native account
admission does not stand in for UOA authentication.

The immutable authorization identifies the UOA subject, client/product audience,
organization and team, installation key binding, authorization purpose and the
original consent/authentication provenance. UOA stores the authority. Nessie may
store an encrypted opaque UOA-issued rotating credential/reference and stable
product references; no user profile, org hierarchy or membership mirror.

Creation and response-loss reconciliation must be idempotent for the same exact
request. Reusing its key for a different installation, owner or team refuses.
Adding another team or organization requires its own authorization; current
membership or a later unrelated login cannot imply that grant.

### Original machine lineage and ordinary renewal

The device presents the original enrollment's credential and key proof to renew
only that enrollment. UOA checks live account, device, product, org/team,
entitlement and applicable enterprise policy. Rotation preserves the original
grant identity, owner, key, purpose and consent; it does not recreate the grant.
The successor references the original lineage and expected generation.

Concurrent rotations and lost replies must reconcile to the same committed
successor. Persist the exact successor/receipt before acknowledging it. A replay
outside the supported window or a mismatched client/key is denied under defined
security policy. A client must not mint a fresh enrollment to recover a rotation.
Expiry, inactivity limits, key rotation and absolute reauthentication policy are
UOA-owned and explicit; Nessie never locally extends a deadline.

UOA must explicitly distinguish ordinary browser transport rotation/logout from
device revocation and account security reset. The current epoch semantics are
security-authoritative and cannot be reinterpreted by Nessie. If a new machine
grant is independent of an ordinary browser family, that independence is an
upstream policy with its own revoke-all/reset fences. Account reset, stolen-key
response, device revoke, team/org removal and enterprise-policy revocation must
stop affected machine admission. Merely adding a device identifier to the
current ephemeral human family does not meet this requirement.

### Fresh decisions and consume fencing

The authenticated validation response must bind the exact original grant,
audience, subject, installation key, org/team, current generation and policy
revision. It carries an absolute expiry and `recheck_by` deadline. An allowed
response must never be reusable after a revocation or beyond that deadline.
The precise maximum propagation delay must be documented and tested.

Nessie's integration needs preparation outside database locks and consumption
under its local original-grant/connection locks, as existing human admission
does. A process-local receipt cannot be serialized, borrowed between app
instances or applied to another source. Upstream must define how a revocation
or rotation races an in-flight authority decision; its delivery/version contract
must let the product fence prepared work without performing HTTP under locks.

### Typed failure and explicit recovery

Return finite, safe decision categories over the authenticated original-grant
interface. This is a required semantic contract; field names remain upstream's.

| Decision | Product behavior |
| --- | --- |
| Allowed | Maintain this exact enrollment automatically until its authoritative deadline; no routine ownership button. |
| Temporarily unavailable | Hold new work and retry the original request. Preserve the enrollment, queue, reservations and uncertainty. Do not ask for a new grant just because UOA is unavailable. |
| Reauthorization required | Supply an actionable safe reason and a one-purpose continuation bound to the same installation and exact team. A human must complete current UOA authentication and authorization. |
| Revoked | Stop new work. Never silently replace the proof. Device/key revocation may require a deliberately new enrollment; old history and references stay retained. |
| Team/org access removed | Stop the connection. Sign-in alone cannot restore a membership or promise renewed access. |

Public reasons must be supported by the actual checked predicate. The current
generic `INVALID_SUBJECT_TOKEN` 401 does not distinguish security reset, expired
family, removed team or policy changes. Never infer those reasons from status,
display name, another login's epoch or an unrelated grant.

An explicit reauthorization produces a scoped successor linked to the retained
enrollment, without mutating its original event. UOA must say whether and how
old human-pairing originals can be adopted after that action. Until then they
remain held. It must not reauthorize separate binding-editor, run-authorizer,
automation or provider-consent originals by implication.

### Revocation and durable recovery

Authenticated events and bounded pull reconciliation must cover per-device and
per-enrollment revocation, subject security reset, product disablement, team/org
removal and relevant enterprise policy changes. Include monotonic source
versions and idempotent event identities; do not publish profile data or secret
references. Conflicting repeated event IDs refuse. Cursor expiry needs a bounded
full reconciliation with a pre-walk high-water mark.

A delayed event cannot revoke a genuinely authorized newer successor merely by
arrival order. A stale allow cannot revive a revoked grant. Restart, lost event,
replica races and response loss must preserve the same original authority and
its explicit revocation outcome. Historical result receipts remain settlement
authority only, never permission to start or replay work.

## Upstream acceptance needed before consumer activation

Test real persistence and the supported authenticated interface for:

- Explicit key-bound creation; same request replay; wrong audience, person,
  installation, organization, team, purpose, key and expired challenge.
- Concurrent renewal/response loss with one successor; predecessor replay,
  family/lineage corruption, expired credential and unsupported key rotation.
- Ordinary browser rotation/logout under the declared policy, plus independent
  device revoke, revoke-all, security reset, member removal and SSO policy change.
- Validation/revocation and rotation/revocation races, finite decision reasons,
  deadline expiry, unavailable upstream and denied retry. No stale allow reuse.
- Revocation event duplication, conflict, delay, loss, cursor expiry and restart.
- Explicit reauthorization of a held legacy original, with immutable history
  and no implicit renewal of unrelated human or automation grants.

The parent coordinates this upstream work and supplies its verified source,
contract, compatibility floor and acceptance evidence. This task makes no UOA
source write, top-level UOA thread, new grant or production request.
