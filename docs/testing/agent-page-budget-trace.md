# Agent page statement budget on Minis

The request context owns all page facts. The table is the allocation for the
joined implementation. Each entry is one emitted SQL statement, including its
nested relations. Counts below are source-derived, not a database test result.
The orchestrator runs qualification on Maxis; Minis runs no package tests.

| # | Reader (statement call site) | Facts | Members fed |
| --- | --- | --- | --- |
| 1 | `packages/runtime/src/uoa-live-entitlements.ts:151` | Local organisation identity mode | Reader proof, all members |
| 2 | `packages/runtime/src/uoa-live-entitlements.ts:160` | Local reader's stable principal binding | Reader proof, all members |
| 3 | `packages/runtime/src/uoa-live-entitlements.ts:162` | Active local organisation membership | Reader proof, all members |
| 4 | `packages/team-admin/src/agent-page-entity.ts:33` | Entitled agent, owner principal/membership, visible bindings; canonical reachability, mailbox and PA-author visibility predicates | Record; authority for every optional member |
| 5 | `api/src/services/agent-page-activity-facts.ts:48` | Indexed latest record message/run/tool; latest status message/active run/root tool; latest task per child via lateral LIMIT 1, exact child source, trigger and run provenance | Record, status; bounds the viewer's required material |
| 6 | `packages/knowledge/src/agent-page-document-facts.ts:15` | Existing document home/members, migration marker, source mappings/pages/spaces/versions/basis/lineage and attachment metadata | Instructions, core documents, publication standing |
| 7 | `packages/runtime/src/knowledge-user-read-facts.ts:43` | Reader's local standing, selected-team membership, only referenced projects/agents/channels, exact required project content and mailbox audiences | Documents, publication standing, status provenance, mailbox and PA attention authority |
| 8 | `api/src/services/agent-page-account-facts.ts:16` | Current funding grant/bindings/residency/tier plan; exact mailbox/signature/display references; grouped failure and stopped-trigger counts | Current model label/funding, mailbox line, attention |
| 9 | `packages/team-admin/src/local-inference-page-facts.ts:28` | Referenced binding/host/computer/share/policy, owner and custody source facts | Availability |
| 10 | `packages/runtime/src/disclosure-grant-absence.ts:18` (only when a status subject is withheld) | One grouped EXISTS against both live grant ledgers for all status subjects; absence only, never authority to release data | Status, including child provenance |
| 11–12 | `packages/runtime/src/uoa-human-admission.ts:217,238` (only configured inference owners needing saved originals) | Two canonical batched source/custody reads around the existing admission decision | Availability |

The local four-reader fixture has an existing canonical document pair, no
histories, mailbox, listing or inference binding. Its expected statements are:
owner **9**, admin **9**, read-only member **9**, denied reader **4**. The denied
reader stops before optional members. The strict assertions remain twelve and
four, respectively. Named parity subtests run before the final budget assertions.

For ordinary channel histories with no live grant candidates, any number of
children shares statement 5, and a withheld subject adds statement 10 once:
**10**. Configured inference authority may add at most two batched statements:
**12** in this allocation. A carried admitted UOA proof replaces statements 1–3
in the handler; real GET admission has its own budget of at most three statements.
These admission statements must be included when measuring the whole HTTP request.

## Deferred member

Full publication state (listing/version/store origin) loads when its existing
About section enters the viewport. The header's Publish verdict remains in the
page as `publicationStanding`, from the same canonical operation and facts.
This removes four standalone publication reads in the local source trace;
publication standing adds zero. No other member moved. The original `/store`
endpoint and facade key still own refreshes and mutations. The browser fixture
asserts one page request on open, no About read on tab return, one deferred store
read when scrolled into view, and no repeat on a later return.

## Exceptions still requiring canonical checks

This allocation is not a claimed universal bound for these independently revalidated originals:

- A live grant candidate enters the existing grant-policy, audience and original
  issuer revalidation in `packages/runtime/src/disclosure-access.ts` and
  `packages/runtime/src/disclosure-granters.ts:17`. These currently add
  data-dependent statements. On a cold UOA process, a grant by another person
  calls `prepareSavedActorAuthority` (`disclosure-granters.ts:33`): that person's
  current original is independent of the reader's admission. Reusing the
  reader's proof, a roster or a display cache would weaken this check. The new
  absence read avoids those calls only when neither ledger has a live candidate.
- A child task sourced from agent email still enters `canReadAgentMailbox` at
  `packages/runtime/src/run-disclosure.ts:146`, preserving principal/privacy and
  current mailbox authority. Its per-child mailbox reads remain additional.
- Configured local inference's saved editor/host original may belong to someone
  other than the reader. `readMany` batches its two source/custody statements,
  but its cold admission can still call UOA for that independent human. This is
  existing availability authority, not the removed funding display lookup.

Therefore the universal twelve-statement/no-extra-UOA requirement remains open
for those cases. No assertion, freshness window, grant policy or mailbox check
has been weakened to conceal them.

## Read-only document behavior

Opening the page never provisions a home, migrates legacy sources, repairs empty
bytes or writes document rows. Missing sources are reported as missing. Core
validation still checks both canonical roles, source hashes, archive state and
version authority; prepared file metadata only removes duplicate attachment reads.

The standalone `/docs` doorway retains its historical provisioning/migration and
provably-empty-source repair, as documented in `docs/standards/agent-documents.md`.
Creation, cloning, Finder repair and run admission also use the provisioner. The
page read does not depend on their side effects.

## Previous measurements

Maxis at `198d9ee0af`, before the joined redesign: owner **54**, admin **46**,
read-only member **53**, UOA calls **0**. These are measured values for the old
revision. They are not measurements of this branch's new table.
