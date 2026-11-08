# Native Finance implementation execution

The user authorised native implementation on 8 November 2026 after clarifying that Xero is only a functional reference. Native Finance has no connector prerequisite. This execution record supplements [the implementation sequence](implementation.md); it does not mark a capability or acceptance case complete.

## Foundation wave

Start from the integrated 48c10834e15b784a98ca5ed3d26c06a3ee5a6b4b source and this committed execution record. Each child uses its tool-prepared isolated worktree and branch. No child writes another checkout, creates a PR, merges, or edits central acceptance/progress files. Commit only scoped verified changes and push each commit immediately.

| Area | Owned source | Required output |
| --- | --- | --- |
| Native ledger persistence and contracts | New finance-native-ledger schemas, Prisma models/forward migration and database invariant cases | Actual issuer/series, immutable invoice/credit evidence, settlement/allocation/reversal and operation/event storage; exact downstream interfaces |
| UK/Czech document rules | Native rules schemas/service, issuer ruleset registry and country annex | Versioned supported issue/correction validation with exact rounding and explicit unsupported cases |
| Native authority | Native access service, existing authority refactor if needed, governance resources and focused cases | Canonical current human/delegated-agent permissions without copied identity or Xero grants |
| Native document rendering | Native renderer modules and focused cases | Versioned immutable invoice/credit output with escaped content and no remote resource reads |
| Forecast statistical assessment | Existing frozen forecast-assessment owner modules and focused cases | Computed statistical evidence under the existing frozen protocol; no fabricated model or live admission |
| Independent visual review | New scoped review report only | Inspect all 157 indexed images and report ranked first-time/returning-user findings with exact wording |

The linked-environment delegate tool does not support isolated worktrees. The ledger worker therefore uses an isolated local worktree and supplies its Prisma/contracts plus a migration candidate outside api/prisma/migrations. The coordinator transfers that committed candidate through Git into its own Maxis verification worktree, executes it against an isolated PostgreSQL database, then installs the verified SQL into a new canonical migration before that migration’s first commit. A candidate is not an applied or accepted migration. All workers perform bounded source checks only; the coordinator owns integrated heavy verification, host/resource reservations and bounded heaps/concurrency while preserving other sessions’ jobs and databases.

## Dependent implementation

After prerequisite commits are reviewed and integrated, start dependent work from the updated integration head. The bulk-work target is 20 coherent concurrent owners where contracts and independent ownership permit it, with no artificial cap. The initial foundation wave is smaller because dependent writers must use the landed database/schema and authority contracts. Do not report planned workers as running.

Dependent ownership covers issuer configuration, numbering/issuance, invoice reads, credits/corrections, settlement recording/allocation/reversals, native reconciliation, exact association remapping, authenticated document delivery, native schedule inputs/saved runs, agent parity, issuer UI, invoice inventory/detail, issue/correction controls, settlement/reconciliation UI, client summaries/home, localisation, focused transport/database coverage, headless user journeys, and independent security/brief/visual acceptance. Keep connected small changes together and assign each substantial tranche one owner.

## Native acceptance

- [ ] Configure a GB or CZ issuer and reach native issue from a CRM-linked saved draft, with no Xero connection or books declaration.
- [ ] Issue once under response loss/retry, retain immutable evidence and number, and recover the original receipt without another obligation.
- [ ] Create a supported full/partial correction through the actual document doorway before enabling issue.
- [ ] Record and allocate settlement, reverse it safely, and reproduce exact current balances without bank-payment execution.
- [ ] Reuse the same client-filtered Finance views, native ledger reads and deterministic schedule inputs through the product UI and supported agent interfaces.
- [ ] Preserve the frozen statistical admission conditions; insufficient permitted history keeps learned outputs unavailable.
- [ ] Complete current-team permission, recovery, source/amount, local headless and independent screenshot checks before release.

Every enabled native capability ships with its owning surface and contextual doorway. No work in this wave performs live issuance, real payments, customer messaging, production deployment, new UOA identity storage or automatic external sync. Actual product operations remain subject to their normal permissions.

## Renderer dependency wiring

The API pins pdf-lib 1.17.1, @pdf-lib/fontkit 1.1.1 and @fontsource/noto-sans 5.2.10 for local packaged Latin/Czech font bytes. The renderer uses no browser dependency or remote resource fetch. The parent owns api/package.json, pnpm-lock.yaml and the test:finance-native-render Turbo/catalog registration. Source implementation, actual PDF/Unicode/layout checks and API production packaging remain pending integration and Maxis verification. The ledger worker confirmed its clean isolated t3-959c186d worktree at 8d06b2a9ba; its candidate SQL remains unapplied outside canonical migration history.

Parent wiring checks on Minis: pinned pnpm 10.22.0 frozen lockfile validation passed; the new renderer Turbo dry-run resolves the API test command and its dependency builds; all 17 native-build-input regression cases passed with no skips. The actual lockfile classifier reports unchanged Windows and Linux native dependency inputs for this API-only addition. No renderer test, generated PDF, production image or native build is claimed by these setup checks.

## Native ledger source integration

The scoped ledger foundation 3f52d63e8114d1d8c3a0085e6ecdfac543121f48 is integrated as 79fff87f16. Parent review corrected malformed capacity readback and transaction-id comparison in 1dfa8be9f9. The three direct modules are exported through the shared schema barrel and test:finance-native-ledger is registered for schemas/API/Turbo and the focused catalog. Actual native-consumer auditing covers those browser/API contracts; the Prisma generator remains a separate build input. The SQL candidate remains outside canonical migrations, unapplied and unaccepted until isolated Maxis execution/drift/invariant checks. No issuance or UI capability is enabled.

## Native candidate verification in progress

The parent prepared the clean Maxis verification checkout at 18d6388c7d3ecb395e2ec49d9dc0b1267b62a881 on verify/native-finance-candidate-20261108. The SQL candidate digest is 938a9ce22bc081c71873a16950b61d835ffd95192d9b33c320479b6f45124451. It includes the one-issued-invoice-per-source-draft barrier across revisions. No canonical migration has been created or committed.

Native-candidate-1 timed out because the Windows pg_ctl launcher waited on inherited output handles; PostgreSQL had briefly reached ready but no SQL ran. Native-candidate-2 fixed that launcher and stopped its owned cluster normally after the old controller’s postgres role proved wrong for this retained cluster. The retained cluster manifest/launcher identifies clients_finance_owner. Native-candidate-3 uses that verified role, a fresh exclusive clients_finance_native database, 750 canonical migrations, candidate transaction, drift inspection, owned Prisma generation and focused Turbo cases. Its results are pending; no PostgreSQL or storage acceptance is claimed. Earlier logs and external state remain preserved.

## Remaining foundations integrated

Renderer d21a965e6248bbe79d663c3bd746c5ba42cc5984, country rules 8d10586baf5dd1f948db80436c46c10fddd7d7f5, frozen statistics c412f3b540480598bf4d695e317d5109d3f87817 and native access bf8603468cb3bf7831c7936d3ed243a3def91bfd are now integrated and pushed. Public country exports/subpath and focused rules/access tasks are registered; the five resource enum additions remain an unapplied candidate, with no grants. Canonical policy-form and dependent service/UI wiring are still required.

Native-candidate-3 executed all 750 migrations and the complete 13-table candidate transaction on Maxis PostgreSQL 16.15. Its whole-schema drift check stopped on 321 pre-existing schema/index differences; none names a native Finance table. This is not accepted drift verification or a PostgreSQL test pass. The corrected verifier must compare pristine baseline drift before the candidate with drift after it, then run the actual focused cases. It must not rewrite unrelated schema/indexes to make this task’s comparison empty.

The [dependent wave ownership](native-wave2.md) freezes ten coherent source/review scopes and the missing evidence/authority seams before actual effect handlers and their UI start. It records planned assignments only; tool acceptance determines actual running workers. Maxis native-foundations-4 stopped before SQL because pnpm requested a noninteractive modules refresh. The corrected native-foundations-5 reuses the verified owned hoisted linker/store and scopes CI=true to installation only; all 750 migrations and pristine baseline drift have completed, with candidate/Turbo results still pending.
