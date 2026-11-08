# Native execution authority

Execution issuer enrollment is a product delegation to a protected service key.
It does not copy UOA identities or memberships and does not confer source, target,
provider, or execution readiness. A paired daemon's offered public key is pending
metadata. Activation requires a signed protected local-owner-dialog proof and a
separate current UOA human action by the selected-team private executor owner.
The key is Ed25519, separate from retained-import signing. Receipt verification
uses only the stored enrollment key and exact UTF8 domain-newline-payload bytes.

The backend implementation is `authorization/native-execution-issuer.ts` in
executor-manage. Its functions and input schemas are root-exported for T07's
production routes. The home is the executor execution-key enrollment review;
the native protected dialog and selected-team enrollment review are its doorways.
UI rendering and tool registration belong to their assigned surface owners.
No new independent tool authorization path is introduced here.

The human browser doorway is Computer → Sessions → T3 execution permission.
Its shared browser contracts, current-owner discovery/list prerequisites,
private automation fences and unrun UI/manual qualification are documented in
[execution-key enrollment](../../testing/t3-execution-issuer-ui.md).

| Operation | Production path / consumer | Result and retry |
| --- | --- | --- |
| Offer service descriptor | Signed daemon `POST /api/executor-daemon/t3/native-execution`, `execution.issuer.offer` | Pending offer; same descriptor and connection epoch keep the original five-minute expiry |
| Create enrollment | `POST /api/t3/execution/issuer-enrollments` | `{offerId,requestId}`; exact owner/request retry returns original challenge |
| Poll protected challenge | Signed daemon `execution.issuer.pending` | At most 64 unexpired pending challenges; never approval |
| Submit local proof | Signed daemon `execution.issuer.proof` | Exact stored challenge, descriptor, signature and current executor epoch/revision; identical proof only |
| Review | `GET /api/t3/execution/issuer-enrollments/:id` | Current owner and selected team; status, key and custody fingerprints |
| Start UOA action | `POST /api/t3/execution/issuer-enrollments/:id/verification` | Canonical UOA verification bound to immutable challenge digest |
| Approve | `POST /api/t3/execution/issuer-enrollments/:id/approve` | `{keyId,ssoVerification}`; existing UOA verifier, local proof and current authority rechecked; older active issuer retired |
| Revoke | `DELETE /api/t3/execution/issuer-enrollments/:id` | Monotonic revocation; later phases must reconsume enrollment |

All operations are finite. Human endpoints take the actual server actor, never a
body-supplied actor or origin. Machine endpoints use the existing daemon signed
transport and executor lock. Proof rows precede executor locks. Issuer locks
follow the executor. UOA outages retain their unavailable classification.
The enrollment's upper bound is 24 hours, additionally fenced by current executor
revision and connection epoch. Renewal is a new challenge and approvals; retries
never extend a lifetime. Old keys and accepted evidence cannot be replaced.

Migration `20261108010000_t3_execution_authority` adds product issuer offers,
enrollments, non-executing inspections, signed graph observations and finite
reservations. SQL guards immutable bindings and monotonic evidence/revocation.
Inspection stores original input with the existing encrypted command codec,
protected authority reference, relay HMAC and its key version. No fake relay,
provider session ID or native ID is created by inspection or reservation.

Execution composition is still in progress. Graph receipt intake must bind the
actual protected managed graph, every original target, source root/generation,
operation SHA, HMAC and initiation. The graph has no launch digest. Only a later
protected preparation receipt can supply the actual held native process digest.
Normal command admission and native effects remain closed until these producers
are composed. T03C owns service output attestation; runtime owns the original
executing graph. Retained readiness and aliases cannot replace either proof.

Qualification: source-only checkpoint. The crypto fixtures are authored, not run.
Parent must run the focused authority Turbo gate with an isolated migrated
`DATABASE_URL`, Prisma validation/generation, executor-manage/API typechecks and
the real owner-dialog → UOA approval → graph → reserve → prepare → launch →
association journey, including expiry, wrong key, epoch change and revocation.
No native signing, installation, browser, database or runtime success is claimed.
