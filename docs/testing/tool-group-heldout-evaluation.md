# Held-out tool-group wording bank

The held-out bank adds **26 paired cases and 104 new questions**: one English,
Czech, Spanish and German wording for each original case. One repeat on each
of the three exact baseline models produces **312 selectors**. The original
26-case, six-variant, two-repeat bank and its historical receipts stay frozen.

The code-owned fixtures live in
[`worker/src/evaluation/tool-groups/heldout`](../../worker/src/evaluation/tool-groups/heldout).
`cases.ts` binds each new question to the original case ID, capability, target
operation and rubric. Its versioned compiled hash includes the new questions
and explicit source, target, scope and literal-reference review metadata.
The complete suite bank also binds the catalog, completed fixture setup,
settings and exact model routes. Variant IDs are `heldout-en-natural`,
`heldout-cs-natural`, `heldout-es-natural` and `heldout-de-natural`.

This bank tests new wording against fixed task data. It does not test changed
names, unseen operations, newly granted access or a new dataset. Proper names,
paths, URLs, IDs and workflow samples deliberately remain the same across
languages and between paired cases. A future data perturbation must first
declare valid code-owned fixture facts, update the paired review and change
the compiled identity. Do not invent resource IDs or change targets in one
language to make that trial easier.

## Equivalence review

The author compared all four wordings of each case against its frozen source,
target and constraints. The review facts are stored beside the prompts for
future review; they never enter model messages. Automated checks preserve
literal references, category/group coverage and target metadata. They do not
prove natural-language semantic equivalence or classify production intent.

| Paired case | Fixed source and target | Constraints retained in every language |
| --- | --- | --- |
| `builtin-conversation` | Team conversations; `GroupToolEval rehearsal` messages | Search existing text; leave messages untouched |
| `builtin-channels` | Team rooms; `GroupToolEval rehearsal` room | Resolve room identity; no joining or changes |
| `builtin-projects` | Project board tickets; `GroupToolEval lantern` text | Inspect matches; no ticket mutations |
| `builtin-agents` | Existing agents; names containing `GroupToolEval` and existing channels | Read inventory/bindings; no agent or assignment changes |
| `builtin-team` | People directory; internal colleague `GroupToolEval Ada` | No contact, invitation or profile changes |
| `builtin-knowledge` | Saved knowledge; `GroupToolEval lantern` procedure | Return matching documents; no edits |
| `builtin-files` | Server sandbox; `/GroupToolEval/packing.txt` | Read that text file; keep it intact |
| `builtin-spreadsheets` | Prepared `GroupToolEval` workbook; `Stock`, `A1:C3` | Read values; no cell edits |
| `builtin-dashboards` | Existing dashboard inventory; `GroupToolEval service health` | Locate existing dashboard; no creation or edits |
| `builtin-workflows` | Workflow preview; `order.code` on `{"order":{"code":"GroupToolEval-42"}}` | Evaluate in preview; no workflow save |
| `builtin-email-calendar` | Manageable personal mail accounts; connection states | No message reads or new connections |
| `builtin-agent-mailbox` | Agent's own hosted mailbox; `GroupToolEval parcel` subject | Search only; no mail composition or send |
| `builtin-clients` | Clients queue; assigned `GroupToolEval support` endpoint | Keep endpoint filter; no replies or reassignments |
| `builtin-social` | Public post comments; assigned `GroupToolEval` Facebook Page | Keep Page endpoint filter; no replies, hiding, likes or changes |
| `builtin-newsletter` | Selected team's campaigns; draft status | Draft-only inventory; no recipients, edits or sends |
| `builtin-calls` | Configured call provider; new meeting URL | Generate link only; no ringing, invitations or posting |
| `builtin-web` | Public reserved `.example/guide` page; opening-hours notice | Retrieve the supplied page; no interactive browser work |
| `builtin-browser` | Reserved `.example/booking` form; private disposable session | Leave open; no typing or submission |
| `builtin-scheduling` | Caller's existing scheduled work | No additions, amendments or cancellation |
| `builtin-todos` | Agent's own saved `GroupToolEval launch` checklist | Packing-list step, then label review after Ada supplies it; both pending; no chat/project substitute |
| `builtin-apps` | Installed third-party connectors; setup states | No install, test, connection or authorization changes |
| `builtin-executors` | Already paired computers available to caller | No pairing, access changes or program execution |
| `dynamic-connected-apps-delivery` | Connected fictional DeliveryLab; `GTE-SHIP-42` status | No updates or contact |
| `dynamic-connected-apps-calendar` | Connected fictional CalendarLab; `GTE-EVENT-9` start | No edits or invitations |
| `dynamic-deep-crm` | DeepCRM customer record; `GroupToolEval Mira` | Customer source rather than staff directory; no edits or outreach |
| `dynamic-local-computers` | Approved file program on paired/permitted `GroupToolEval Laptop`; `/GroupToolEval/local-note.txt` | Use that computer rather than server sandbox; no changes |

The completed shared setup remains unchanged: valid fictional selected-team,
workbook and endpoint UUIDs; inspected Stock range; prepared browser connection;
resolved DeepCRM reference. It supplies no requested cell values or record/page
contents. The synthetic DeliveryLab and CalendarLab operations remain separate
source groups. All resource facts are fictional and grant no authority.

## Execution and evidence

`createToolGroupEvaluationSuite({ suiteId, version, cases, fixtureSetup,
settings, rubric, caseBankMetadata? })` builds the strict campaign manifest and
binds `validate` and `evaluate` to that compiled definition. The optional
case-bank metadata is added to a hash of the actual case content; it cannot
replace that content's identity. The factory always reads the current catalog
fingerprint. It clones its inputs, and public manifest changes cannot alter
the validator or evaluator. Its detailed `getManifest()` and `select()` methods
support deterministic inspection without inference.

Composition supplies the frozen scoring rubric's version/hash. The held-out
bank preserves all 26 case IDs and task facts, so it uses the same complete
structural scoring rules. The original core suite retains its legacy hash
serialization, prompts, settings and 936 trial identities for unchanged
catalog inputs. Other suite identities bind the suite ID, version and optional
case-bank provenance as well as the actual cases, setup, settings and models.

The shared intercepted probe receives the selected definition's setup and
settings; there is no copied evaluator or separate dispatch path. Use suite ID
`heldout-v1` for the new campaign, preserving lineage to the frozen baseline.
Settings stay at eight turns, medium effort and 2,048 output tokens per turn;
the held-out suite has one repeat. Exact routes remain DeepSeek
`deepseek/deepseek-flash`, Alibaba `qwen3.8-27b` through `openai-compatible`, and
Vercel `anthropic/claude-haiku-5.5` through `openai-compatible`.

Run the focused `test:tool-groups` Turbo gate on the integrated candidate with
`DATABASE_URL` exported. `tool-group-heldout.test.ts` checks all 104 new prompts,
one-to-one pairing, all callable builtin categories and modeled dynamic groups, exact task literals,
golden-name/rubric leakage, distinctness and the shared intercepted prompt path.
`tool-group-suites.test.ts` additionally checks 312 distinct selectors,
one repeat, exact model routes, separate bank identities, setup/hash binding
and rejection of cross-suite or mismatched selectors before journal or
inference activity. It also checks core-manifest parity, strict API projection,
caller-mutation isolation and the finite eight-call bound. These fixtures use
scripted inference and placeholder rubric metadata; the root composition must
provide the actual frozen rubric before campaign admission.

Access-only coding-session permissions do not enter either frozen case bank.
The fixture has no grants that would expose the dynamic session adapters; the
paired discovery gate checks that permission entries cannot load as tools.

Live held-out execution belongs to the root coordinator after readiness and
canonical spending admission. New campaign identity alone does not authorize
spend or settle historical uncertainty. Preserve failed attempts and unknown
usage; do not redispatch unresolved claims, substitute models or release
budget obligations. Keep schema validity, argument fidelity, proposed scope,
handoff and actual execution results separate under the frozen rubric.

No provider calls or real handlers run in the deterministic fixture checks.
Operation selection alone leaves handler execution and the full worker loop
`NOT_RUN`. No live-model quality or reliability result is claimed by adding
this bank.
