# Native Finance policy discovery and Access rules

## Surface and supported choices

Admin → Advanced → Access rules (/admin/advanced/access-rules) owns rule authoring. Its existing Create rule dialog now offers the following native resources and only their supported actions. The existing list and Delete rule confirmation name native resources/actions in the selected language.

| Resource | Actions |
| --- | --- |
| finance_issuer | view, admin |
| finance_invoice | view, create, assign, edit |
| finance_credit | view, create |
| finance_settlement | view, create, link, revoke |
| finance_forecast | view, create |
| finance_cash | view, create, edit, link, revoke |

Invoice Edit covers dispute recording and full resolution. Preparation and legal
invoice lifecycle actions require Create; Assign remains reviewed association only.

Each action is independent. A native Create, Edit, Assign, Link, Revoke or Administer rule has no blanket View prerequisite. Cash receipt actions also require View because they operate on receipt evidence and may return a duplicate or related record. The [receipt guide](finance-cash-receipts.md#receipt-access-and-history) lists the grants to give each role. There are no default grants, role bypasses, Xero/books prerequisites, personal-account custody grants or Finance approval queues. Owner/admin management parity still comes from the existing organization-administration gate and shared policy evaluator. Drafts and books retain their existing action choices and requirements.

The facade derives team scope and scopeId from the current selected team. Missing team and invalid financial action pairs refuse before POST; arbitrary input scope, scopeId and priority cannot override the generated payload. The existing team-content mutation fence rejects a retired team's form. The API's normal current authorization and canonical native service guard remain the authority: this form is a rule authoring surface, not an operation-admission receipt.

## Effective-policy contract

The existing authenticated GET /api/policy/effective doorway returns all nineteen native resource/action pairs. The service’s optional resource/action filters intersect the valid native matrix. Empty selections return an empty decision list.

Native discovery and native batch checks use financePolicyActor, the same policy-only projection used by finance-native-access.ts. Only explicit organization/team/principal policy scopes participate; the ambient session project, channel, agent and tool cannot grant, deny or narrow native discovery. No selected team returns SCOPE_NOT_AVAILABLE. Other resource discovery, including existing drafts/books, retains its prior action set and scope behavior.

The shared evaluator still supplies policyRuleId, policySource, allow/deny, unmet-condition behavior and APPROVAL_REQUIRED. Discovery never treats conditional approval as an allow, manufactures a Finance approval or admits a financial effect. Native operations must still consume their original current human/delegated authority through finance-native-access.ts. A policy decision alone says nothing about document access, legal-rule admission, model admission, custody or supported delivery.

## Durable evaluations and parent wiring

All authored cases live under normal package discovery. They were not executed by the bounded worker; only source checks were permitted on Minis.

- api/test/finance-native-policy.test.ts: exact action discovery, no defaults/role bypass, canonical source metadata, independent actions, project/channel/tool/sibling/foreign exclusions, deny/approval/unmet conditions, missing team, invalid/empty selections and unchanged draft/books discovery. Its SQL fake models all bound org/resource/action/scope predicates.
- api/test/finance-native-policy-routes.test.ts: the real effective-policy route and response schema, settlement Link, conditional source metadata and authentication refusal. Its isolated authentication fixture does not establish live membership acceptance.
- api/test/finance-native-policy-db.test.ts: actual policy SQL reads for the matrix, selected-team/foreign scope isolation, independent grants, owner/admin binding equivalence and conditional/deny outcomes. It requires an exclusive migrated database whose name includes clients_finance; a skip is unverified. The fixture stores stable UOA references only and does not claim native financial admission.
- admin/test/finance-native-policy.test.ts: render-free exact choices, scope construction, invalid pairs, caller override rejection and seven-locale policy labels.
- admin/test/finance-native-policy-ui.test.tsx: local-only real PolicyPage/Create rule dialog, all supported POST pairs, translated options/list, invalid-action reset, denied submission/retry, owner/admin management parity, member refusal and retired-team mutation fencing. The ordinary admin unit selector excludes this rendering file.

The parent owns these proposed focused scripts and Turbo/catalog registration; this worker does not modify root/package/Turbo wiring:

| Package/task | Package command to register |
| --- | --- |
| API test:finance-native-policy | node --test --test-concurrency=1 --import tsx "test/finance-native-policy*.test.ts" |
| Admin test:finance-native-policy | node scripts/run-tests.mjs unit test/finance-native-policy.test.ts |
| Admin test:ui:finance-native-policy | node scripts/run-tests.mjs ui test/finance-native-policy-ui.test.tsx, local only |

Register normal dependency-build prerequisites and declared DATABASE_URL/TZ/hosted test ring for the API task. Database checks must not reuse a local cached pass. Run API/admin unit tasks through Turbo with an exclusive exported DATABASE_URL and TZ=UTC; run the component task locally, both alone and in normal UI discovery, after dependencies are built. These task names are proposed until the parent lands the wiring. Link this guide in the Clients–Finance focused catalog.

## Required rendered and manual evidence

The parent owns Maxis services, actual tests, browser/manual verification and evidence. This worker did not run package/Turbo tests, a database, server, browser, PDF or native build.

Changed visible states are limited to Access rules: the Create rule resource dropdown with five new choices; each native resource's action dropdown and independent-action explanation; native rule rows; and the native Delete rule confirmation. Capture matching base/final states at desktop 1280×900 and phone 390×844 in the same theme. The prior revision has no native choices/rows; label that absence in the corresponding Before cell. Do not capture unchanged navigation, draft/books forms or unrelated pages. Screenshots stay outside Git and belong side by side in the parent's final PR.

Manually enter through Admin → Advanced → Access rules, create/recover a fixture rule, inspect the resulting selected-team POST and list, open its Delete confirmation, then cancel or remove only that test-owned rule through the supported UI. Exercise independent non-view actions, a denied save/retry, resource switching from Link to a resource that cannot Link, owner/admin equivalence, member refusal and team retirement. Inspect the effective-policy endpoint for exact source/conditional outcomes. Record host, exact integrated revision and actual results; source checks are not this evidence.

No native application source, packaging, toolchain or dependency input is changed here. The parent must resolve the actual native input classifier for the integrated diff and follow its result; this policy/UI change does not itself claim a native build or release requirement. No canonical migration, live issue, settlement, bank action, customer message or learned-model admission is enabled.

## Bounded worker checks and self-review

At the assigned worktree on Minis, TypeScript transpile syntax checks passed for all nine scoped TypeScript/TSX files; this was not a semantic package typecheck. ESLint passed with zero errors/warnings using the unchanged repository config and existing local tool dependencies, without installing packages. The repository translation-source script passed all seven locales, and git diff --check passed. Package/Turbo, PostgreSQL, component, browser/manual and native checks remain unexecuted here.

Self-review checked that only supported native pairs enter discovery/form choices, scope generation cannot be overridden, ambient context cannot affect native policy lookup, the shared evaluator retains denial and conditional approvals, and draft/books options remain unchanged. No native access guard, seed, Prisma/candidate, identity store, navigation framework, package config, shared barrel or central acceptance file was edited. Native list/delete labels use the translated resource/action catalog. The parent must still validate real access freshness, rendered behavior, source typechecking and focused suites before product acceptance.
