# Original-linked native credit writer

Review a finalized invoice to obtain its retained commercial facts, remaining net and tax components, and the sequence of its last finalized credit. `prepareNumberedFinanceCredit(db, actor, command, { crm, files, authority })` checks those facts against the original bill-to and evaluates the proposed correction. It then numbers and freezes that credit under a `credit.prepare` receipt.

Other prepared credits do not consume the invoice's correction capacity. Finalization compares the original reviewed sequence with the latest finalized credit and checks every affected effective-date balance. A concurrent change to that sequence refuses finalization. The earlier preparation, frozen evidence and number remain available for inspection. A successful `credit.issue` event opens the credit for allocation or refund. [Legal finalization](finance-native-legal.md)

<details>
<summary>Archived qualification of the original source package</summary>

The following notes describe the source package before integration of the numbered document lifecycle.

Native credit source implementation is present; legal issue remains unavailable.
The public service refuses a new effect with
`FinanceNativeCreditLegalAdmissionError` until the canonical legal lifecycle
owner supplies actual admission. Accepted commercial content, a download and an
arbitrary responsibility or recipient-effort UUID cannot satisfy that gate.
Existing exact committed attempts can still recover their original receipt.
This tranche adds no route, tool, screen, default grant, customer message, payment
execution or public share.

## Ownership and doorways

Section 02 of [native wave three](../plans/2026-11-07-clients-finance/native-wave3.md)
owns `api/src/services/finance-native-credit/`, the dedicated credit evaluations
and this guide. The owning human surface is the native credit document reader;
the in-context doorway is Credit on the original invoice. The document/action,
transport and Finance composition owners supply those doorways. Their presence
must not enable the action before legal, retention, artifact/output and commit
authority admission have passed integrated verification.

## Direct interfaces

Import public services from
[finance-native-credit/index.ts](../../api/src/services/finance-native-credit/index.ts).
The existing `FinanceNativeCreditCommitSchema` remains the one command contract;
no weaker duplicate command or transaction kernel was added.

| Export | Arguments after PrismaClient and the original AuthorizedActionContext | Result |
| --- | --- | --- |
| issueFinanceNativeCredit | unknown strict FinanceNativeCreditCommit; optional FinanceNativeRuntime | Promise of the existing FinanceNativeMutationResult; new effects currently refuse legal_lifecycle_unavailable |
| readFinanceNativeCreditReview | unknown strict {ledgerId, originalInvoiceId}; optional runtime | Promise of FinanceNativeCreditReview |
| FinanceNativeCreditReviewQuerySchema | strict read request parser | Zod schema |
| FinanceNativeCreditLegalAdmissionError | fixed structural core rules_refused subtype | blocker: legal_lifecycle_unavailable |

`FinanceNativeCreditReview` is inferred from the actual reader. It contains the
ledger ID; original invoice ID/number/date, original issuer reference, economic
debtor, commercial content, accepted calculation and retained floor/hold;
`expectedCorrectionSequence`; actual `priorCredits`; and literal
`capacityBasis: cumulative_issued_components`,
`customerAvailability: not_asserted`, `issueReadiness: unavailable`.
It creates no prospective operation ID, current human proof, availability record,
refund evidence or tax recognition. Its issuer reference is the original version;
the effect requires the separately selected current issuer version.

The review is an explicit invoice read under current `finance_invoice/view`.
It uses one selected-team, read-only REPEATABLE READ snapshot and rechecks protected
success/error delivery. A credit create grant alone does not authorize this read.
The mutation uses `finance_credit/create` through the existing kernel; it adds no
independent view prerequisite to the effect or its receipt. Agent output retains
the existing exact source/sink requirement and refuses unsupported delivery.

The internal `prepareFinanceNativeCredit(context, command)` in
`preparation.ts` is trusted service composition under the kernel's ledger lock.
It returns `{resultId, original, evidence, calculation, apply}`. It is deliberately
absent from the public index. Never expose it as a request callback or runtime
option. The test fixture composes this internal preparer solely to create
synthetic commercial records in the isolated database; that bypasses the missing
legal gate for storage evaluation and never establishes legal issue acceptance.

## Admission and immutable effects

The public writer parses the full strict commitment and delegates to
`executeFinanceNativeMutation`. The kernel owns current original human authority,
ledger locking, ledger/key collisions across actions and actors, final authority
consumption, immutable operation/event and protected receipt delivery. Same-key
exact replay runs before issuer, correction-watermark, capacity and lifecycle
checks. A timeout or failed delivery is not proof of rejection: reconcile that
original key or perform a newly authorized read-only recovery.

Preparation checks the exact latest issuer version, country/ruleset/retention
policy, complete commercial profile, stable country/legal form/regime/VAT status,
current dated VAT interval, legal particulars and unchanged registration evidence.
It requires an existing credit series for the same issuer and the supported
numbering policy. A caller's vatStatusUnchanged field cannot override those reads.
Issuer changes do not rewrite the original commercial or legal input.

The original must be an immutable invoice in this ledger. Admission validates its
full sealed input/result, original operation/event, supported country result,
economic debtor/binding, content, calculation, policies, original draft reference,
retention floor/hold and every stored component. Current CRM names, display
associations and saved-draft edits are never substituted for original evidence.
Reading retained Finance evidence here does not fetch or copy current CRM data.

Every previous correction is loaded with its actual immutable event, legal
snapshot and components. The loader verifies its original link, original debtor,
input/result commitment, known-order prior credited components, commercial
projection and accepted amounts. Coverage is complete or refused. The supported
finite history is at most 1,000 corrections per original; creation of the 1,001st
refuses. Fetching 1,001 existing rows also refuses rather than returning partial capacity.

The exact correction watermark is the latest credit event for this original,
not the ledger's latest settlement/association event. Full/partial country policy
runs through `prepareFinanceNativeCorrectionEvidence`, which reloads the actual
cumulative components under the same lock. Positive issued net/tax components
consume correction capacity permanently, independent of allocation, reversal or
refund usage. Unknown/incompatible components, unsupported country cases and
exceeded capacity refuse without changing the saved attempt.

A new correction is the latest known prefix. Every effective-date boundary at or
after its issue date is checked, grouping records on the same date. The loader
also rechecks each retained insertion's affected boundaries. Exact bigint
arithmetic enforces component capacity, proportional cumulative tax, supported
VAT concordance and Czech document-group residuals. For example, a GB invoice
with net 0.07/tax 0.01 can have an existing 0.02/tax 0.00 reduction followed by
0.03/tax 0.01. Moving the second reduction to an earlier effective date leaves
current totals unchanged but violates that earlier prefix, so it refuses.

The internal effect appends one credit document, its exact net/tax components,
initial original-debtor association and sealed full legal evidence. The database
owns the number; rollback restores it with the operation/event/evidence. Original
quantity and unit price remain historical particulars. The accepted calculation
contains the reduction; the service invents no replacement unit price. Minimum
retention is the longer original/correction floor and an inherited hold cannot be
removed. Later lifecycle extensions/holds still need the canonical lifecycle
chain before enablement. Czech correction event retention never settles
recipient-effort recognition. No allocation, refund, destructive void/reissue or
original-row mutation is performed.

## Authored evaluations and parent wiring

All authored package and database evaluations are **UNEXECUTED** in this worker.
The parent owns task/package/Turbo/catalog registration and the actual Maxis run.
Suggested focused task: `test:finance-native-credit --filter=@nessie/api`, with
`DATABASE_URL` exported for an exclusive migrated `clients_finance` database,
`TZ=UTC`, forced local database execution and bounded concurrency. This name is a
wiring request, not a claim that a task already exists.

Owned files:

- `api/test/finance-native-credit.test.ts`: strict full intent, supported country
  partial/final components, immutable original particulars, corrupt component
  refusals and the independently calculated historical rounding counterexample.
- `api/test/finance-native-credit-db.test.ts`: public legal refusal/no number,
  GB/CZ synthetic partial/final credits, inherited retention/hold, original input,
  current issuer/VAT changes, exact replay, response loss, rollback and scoped
  review/current authority.
- `api/test/finance-native-credit-races-db.test.ts`: two verified PostgreSQL lock
  waiters for same/different keys and policy/human-authority withdrawal while held.
- `api/test/finance-native-credit-economic-db.test.ts`: issued capacity after
  allocation/full reversal/refund, immutable debtor after display remapping and
  draft edits, and a rejected backdated prefix without consuming a number.
- `api/test/finance-native-credit.fixture.ts` and
  `api/test/finance-native-credit-db.fixture.ts`: explicitly synthetic supported
  facts; the database fixture retains failed history and closes only resources.

No new SQL or Prisma model is needed by this tranche. The parent must bind the
canonical lifecycle admission in `index.ts` in place of the fixed refusal,
including original legal evidence and current retention/hold extension. It must
retain replay order, invoke the prepared apply only after actual admission and
keep the public signature unchanged. Owner 16's authority serialization protocol,
owner 08's frozen artifact/output chain, owner 14's strict transport and owner 11's
review UI remain separate prerequisites. Shared schema/package/barrel/gate,
canonical migration, locale registration and route files were not edited. No new
UI strings or locale namespace were added here.

## Source verification and limits

Initial checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-acfeef24`,
branch `t3/acfeef24`, clean status, exact required base
`37660de36560fa645cba1f03c2a42e2455a7389d` before edits.
Unslop was read from the existing local nessie-skills checkout after unauthenticated
GitHub CLI retrieval failed. No ChatterBox evidence is claimed.

Executed on Minis only: owned-file TypeScript syntax transpilation and exact
current-worktree ESLint configuration with the existing installed dependencies,
each in a 256 MiB Node process; Git whitespace/scope and line-cap review. Initial
lint found line lengths; the corrected pass has zero errors/warnings. This is
source QA, not a workspace typecheck or a package-suite pass. The installed local
Prisma declarations lack these native models, so no generated-client typecheck
is claimed. No install or generation was attempted.

Unexecuted here: package/Turbo suites, workspace compile/build, PostgreSQL,
transaction races, actual authority/lifecycle/artifact delivery, server/browser,
PDF/native/manual user flows and release checks. The parent must exercise those
at the integrated revision on Maxis and report what happened before enabling
native issue. No heavy job, SSH workload, live financial effect, PR, merge,
deployment or cleanup was performed by this worker.

</details>
