# Clients SMS Admin: review record

This records the first implementation for UI review, with an isolated HTTP mock
and normal Admin routing. It is not live Twilio acceptance. The full acceptance
contract remains [the evaluation](clients-sms-ui-evaluation.md); documented
provider claims and settings dispositions are in [the provider contract](clients-sms-provider-contract.md).

## Reachable surfaces

| Home | Route | In-context doorway |
| --- | --- | --- |
| Organisation legal businesses | `/admin/businesses` | Admin organisation menu; Add business; business row |
| Legal details, evidence and applications | `/admin/businesses/:businessId` | Business row and its tabs; `/new` creates a business |
| Organisation number inventory | `/admin/phone-numbers` | Admin organisation menu; number/application rows |
| Country choice | `/admin/phone-numbers/new` | Add number |
| Requirements, verification, review and inventory | `/admin/phone-numbers/applications/:applicationId` | Application row or country wizard; `step` persists in URL |
| Number details, destinations and service settings | `/admin/phone-numbers/:numberId` | Inventory row; `tab` persists in URL |
| Team assignment | `/admin/teams/:teamId?tab=phoneNumbers` | Existing Team settings Phone numbers tab |
| Responsible agent | `/admin/teams/:teamId/phone-numbers/:numberId` | Allocated number row; selected team required |
| Existing Clients inbox | `/comms/inbox` and `/comms/conversations/:id` | Existing account list and conversation rows |

All business/number administration is dev-review gated. Production contains no
mock API route and no enabled SMS setup doorway. The shared Clients provider
contract recognises SMS; no SMS delivery worker is enabled by this change.

## First-time review and disposition

An Opus reviewer inspected 17 desktop/phone screenshots from the real Admin on
Minis. The review was read-only in a dedicated worktree. These findings drove
changes before the final browser run:

| Finding | Disposition |
| --- | --- |
| Ownership/status columns lost on narrow screens | Shared DataTable fixed layout; phone rows retain all decision data; destination controls stay beside their country |
| QR precedes demo warning and same-device action | Warning moved above instructions and QR; same-device link before QR; scanning explicitly means another device |
| Expired verification still asks to scan | Expiry-specific instruction and fresh-link action; no scanning instructions until a new inquiry exists |
| Read-only old conversation is unexplained | Shared Clients composer explains unavailable SMS sending while retaining internal notes |
| Rejection detached from its field | Provider issue remains visible in summary and is attached to the relevant FormField error |
| Team/business subject missing | Team number detail identifies business, country and team; existing RecipientBar retained |
| Generic release confirmation | Number included in dialog title; destructive action labelled Release number; cancellation exercised |
| Expired document hidden by ready count | Business row shows expired evidence when present; all evidence/statuses remain in Documents |
| Native upload misaligned | Upload controls form one vertical sequence |
| Singular segment grammar | Meter uses “Estimated SMS segments: 1”; encoding and pre-Smart-Encoding qualification retained because they affect the estimate |
| Missing review screenshots | Runner includes organisation allocation, service settings, desktop inventory and phone destinations |

Not adopted: a second card-based mobile table renderer would fork the shared
DataTable. Germany remains unavailable in the supplied pack rather than claiming
qualifying German evidence exists. Enabling its application from a document pack
needs a complete regulation/evidence response from the real adapter. The review
does not imply that a UK business can never qualify. Exact relative-expiry
wording, automatic currency formatting and the shell's existing resizing/tab
behaviour remain follow-up design polish. The existing shared agent picker and
navigation were retained; no separate picker or cross-section shortcut was added.

The broad legacy Clients runner encountered stale CRM-settings Back and saved
reply link expectations, followed by a removed local Team dropdown. The broad
Meta runner passed its desktop walk after the fixture repair below, then stopped
at a stale phone Add channel menu expectation. These full suites are **FAIL**,
not a green regression result. Their unrelated navigation/setting controls were
not changed for SMS. The focused `test:e2e:clients-sms-providers` runner exercises
email, Facebook and Instagram on the affected reader/composer at 1280 and 390 px.
The shared mail/Clients HTTP fixture also lacked the shell's current theme
catalogue response. It now supplies an empty catalogue with the normal default,
so the regression suites retain their strict unexpected-request assertion.

## Evidence and acceptance boundary

### Executed verification on 8 October 2026

All browser runs and package checks ran on Minis; screenshots were inspected
at desktop and phone sizes. The final documentation commit does not change the
tested implementation.

| Check | Result and revision |
| --- | --- |
| Real Admin SMS browser flow | PASS at `def60869f`: 13 assertion groups, 24 screenshots, no runtime errors or Twilio requests |
| Existing email, Facebook and Instagram reader/composer | PASS at `9c1304ca1`: four groups across 1280 × 900 and 390 × 844; strict runtime/unhandled-request checks |
| Admin unit tests through Turbo | 2,363 passed, zero failed or skipped; final unit run at `b571e86da` |
| Shared schemas through Turbo | 569 passed, zero skipped; unchanged inputs replayed from cache in the final unit run |
| Admin typecheck | PASS at `7ebb3a040`; subsequent changes affect fixtures, browser runners and documentation only |
| Focused ESLint and Markdown structure | PASS at `def60869f` |
| Translation and navigation gates | PASS; seven locale catalogues and registered real Admin routes |
| Broad legacy Clients / Meta browser suites | FAIL on unrelated stale controls described above; not counted as a pass |
| Live Twilio integration and full acceptance catalogue | NOT RUN; boundaries below apply |

The Turbo unit run exported `DATABASE_URL` and completed all 11 tasks (ten
cached); these selected packages contain no live database verification. The
preview was also opened through a localhost SSH forward and visibly verified
in the in-app browser. Review state is reset after the successful SMS run.

The headless runner writes its Git revision, explicit PASS/FAIL outcome,
assertion groups, runtime errors and provider-request count to `results.json`
beside the screenshots in `~/.nessie/testing/clients-sms-admin` on Minis.
An interrupted run is FAIL even if earlier assertion groups passed.

The focused groups cover: legal-business creation and reload; metadata-only
document upload; UK dynamic fields and skipping an unneeded identity step;
country refusals; purchase from existing approval; team allocation; QR and
same-device completion, expiry and regeneration; separate pending review;
rejection correction; team agent setting; provider restrictions; service queue
validity; existing Clients composer and segment estimate; phone layouts;
pause/release; reallocation/private history; member refusal and admin parity.

These groups are narrower than the 141 acceptance cases and ten full E2E
scripts in the evaluation. Original case IDs not independently recorded as
complete remain **NOT RUN**, even where a focused group exercises part of them.
The ten full E2E scripts remain **NOT RUN as complete scripts**. In particular,
purchase-response reconciliation across reload, live document upload/privacy,
qualifying German evidence, international delivery, provider opt-out/agent
execution, fee/funding failures, stale concurrent edits, every locale/zoom/theme
and real auth/webhook enforcement are not certified by this UI review.

Live hosted/embedded identity handoff is **BLOCKED on provider confirmation**;
owner: the Twilio adapter implementation. The mock QR demonstrates the interface
only. This boundary is intentional for a review with mock data and must not be
removed merely because the browser checks pass.
