# Integrated Finance drafts: security review

Disposition: changes required. Three source-backed findings remain at the assigned integration revision: missing canonical human-authority consumption (P1), protected failure metadata returned after policy revocation (P2), and an acquired stream left open on delivery refusal (P2). No product code was changed.

## Revision, ownership and evidence boundary

- Worktree: C:\Users\ondre\.t3\worktrees\Nessie\t3-d99a4d8c.
- Branch: t3/finance-drafts-security-review.
- Exact assigned and reviewed HEAD: 8db9ace690a9cfec9b0beb19073faad82df87a5d.
- Initial git status --porcelain=v1 was empty; the branch initially had no upstream.
- Sole owned output: docs/plans/2026-11-07-clients-finance/build-reviews/drafts-security.md.
- Review host: Minis, Windows; PATH Node reports v24.17.0. No remote machine was used.
- Coordinator-owned Maxis verification remains frozen at 13ca6d20b4dc4cdbfbde576557fbe20697584693. This review supplies no evidence for that running verification.
- All 117 central acceptance cases remain unchecked. evaluations.md, build-progress.md and shared gates were not edited.

This reviews the integrated implementation, including the root fixes in 6cc0689bc5288a86f1127749d4f97df4e02e3faf. The earlier design reviews are not implementation evidence. Source locations below refer to the exact assigned HEAD, not a subsequent integration branch tip.

Read AGENTS.md, the accepted plan's authority, operation, permission and evaluation contracts, docs/testing/finance-drafts.md, the Clients–Finance focused catalog, and the applicable team-model, UOA session-assurance, organisation-administration, CRM, file-storage and testing standards. Composition follows [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), blob 354fe6c1020d41673b3615a80cd2da2f74339f18, retrieved through the GitHub connector. The requested gh api fetch failed because the CLI has no authenticated session; no credentials were copied.

## Findings

### DRAFT-SEC-01 — P1: draft services never consume the original human-authority receipt

Committed locations:

- [access.ts:13–27](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/access.ts#L13-L27): the complete service access gate.
- [service.ts:78–96](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/service.ts#L78-L96): the post-lock write gate passes the root Prisma client and the same actor snapshot.
- [service.ts:147–174](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/service.ts#L147-L174): successful output gates use that same function.

Canonical boundary: packages/runtime/src/actor-human-authority.ts:58–64 consumes the private carrier; packages/runtime/src/uoa-human-admission.ts:181–230 checks the original deadline, stable person/team bindings and locked custody. api/src/services/request-admission.ts:89–99 prepares that carrier and copies its then-current roles into the actor. The UOA session-assurance standard explicitly requires protected effects to consume it in their owning transaction.

Proven behavior: requireFinanceDraftAccess checks actorType, effectiveUserId, visibleCommsTeamIds, the live local pilot flag and current PolicyRule rows. For a UOA-bound team, visibleCommsTeamIds reaches packages/runtime/src/comms-team-membership.ts:27–34, which trusts the supplied uoaTeamRoles keys against the stable team binding. Policy matching uses actor.actor.roles. Neither path checks receipt expiry, custody revocation, subject consistency or refreshed role authority. There is no consumeActorHumanAuthority call anywhere in the draft service or route. Supplying a JSON/schema-reconstituted actor also passes these gates when its public claims and grants match.

Concrete sequence:

1. A platform pilot user with an explicit Finance grant begins a permitted delete or save. HTTP admission prepares their exact UOA proof and copies its roles.
2. Hold that work after admission, for example at the native team lock. Revoke its original custody or advance beyond the receipt's absolute recheckBy. For a role-scoped grant, let the next authoritative admission report the user's demotion while the held actor still contains the old role.
3. Release the wait. The draft gate re-reads product rules and the pilot flag, but uses the original role/team maps. A delete needs no CRM call to reject the revoked proof, and the SQL draft guards do not inspect human authority.
4. The protected mutation can reach its commit; retained get/list/receipt/file results have the same missing consumption boundary. Later independent HTTP requests still undergo normal admission; this finding concerns held work and direct service reuse.

Bounded direct-interface evidence: the actual access, membership and policy source admitted a no-carrier actor for revoke, while the actual canonical consumeActorHumanAuthority returned expired for it. With an actor carrying an admission whose consume returned denied, the canonical consumer refused but Finance access still allowed without invoking consume. Agent actors and a different effectiveUserId were refused, and an explicit Finance deny overrode an admin role. These probes prove the missing boundary, not an authenticated production exploit or real UOA timing.

Minimal remedy: use the existing app-owned human-authority preparation/consumption contract. Preserve the original actor carrier; prepare or refresh outside effect locks, consume with tx inside the write transaction, and derive policy roles from its canonical entitlement decision. Refuse missing/serialized/mismatched/expired carriers rather than trusting their public fields. Consume at protected read/delivery boundaries too. Handle expiry through the existing bounded re-preparation path outside locks; add no local membership mirror, Finance token or alternative sponsor identity. Retain the separate explicit Finance grants and pilot checks. Update the fixture to prepare real authority rather than exempting tests.

- [ ] DRAFT-SEC-E01 — W05/W06 refinement of SEC-008/SEC-011: use the actual per-app admission factory and a dedicated migrated database. Exercise exact live proof, no carrier, serialized actor, wrong subject, changed team, revoked custody and expired receipt. Pause a delete after admission and before commit; revoke custody independently, then release. Expect no draft revision, operation, event or audit effect. Repeat get/list/receipt/file at delivery expiry and after a role demotion that removes the applicable role binding. Record original proof and actor IDs, revision and refusal; preserve the original work rather than substituting a newer login.

Closure evidence: deterministic real-custody tests plus supported authenticated API use showing the refused held operation and unchanged native rows. A policy-rule-only revocation test does not close this finding.

### DRAFT-SEC-02 — P2: error paths bypass the post-wait policy check and disclose protected state

Committed locations:

- [service.ts:36–40](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/service.ts#L36-L40): current throws a tombstone with revision and deletedAt before get's final gate.
- [service.ts:49–58](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/service.ts#L49-L58) and [82–95](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/service.ts#L82-L95): replay errors and revision/gone errors precede the fresh gate.
- [receipts.ts:33–36](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/receipts.ts#L33-L36): changed input throws key conflict before returning to the caller's check.
- [routes/finance-drafts.ts:40–43](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/routes/finance-drafts.ts#L40-L43): the route forwards these typed details directly.

Concrete sequence: begin a permitted mutation, hold it behind the native team lock, then revoke its Finance view rule without changing identity, team or pilot eligibility. If a previously committed own key exists but the retried body differs, replay throws FINANCE_DRAFT_KEY_CONFLICT before the added policy recheck. For a pending delete whose expected revision became stale, the transaction returns FINANCE_DRAFT_REVISION_CONFLICT with the new revision before line 95. A get whose row read finishes after view revocation can return FINANCE_DRAFT_GONE with the current revision and deletion time before line 155.

Observable failure: a caller no longer allowed to view the draft receives current revision/tombstone information, or a different exact-key existence response, instead of a uniform policy refusal. This is structural activity/existence metadata, not commercial content, another principal's receipt, a new write or a cross-team payload. The key namespace still restricts recovery to the original actor.

Bounded direct-interface evidence: actual service/access/receipt code with explicit policy responses and read/lock hooks returned revision 2 after revocation at the second lock, key conflict after revocation at the receipt lock, and a deleted revision 3 plus its deletion timestamp after revocation during the row read. The same exact-body replay correctly returned FINANCE_DRAFT_POLICY_DENIED. Thus the named root fix protects the successful replay but leaves the failure branches.

Minimal remedy: after waits and before interpreting protected operation/row state, perform the current authority/policy gate. Ensure typed protected failures also pass delivery authorization; do not merely sanitize successful DTOs. Preserve conflict/gone details for a still-authorized reader and exact-body recovery behavior. Avoid wrapping database/provider failures in an unconditional success or claiming not-applied.

- [ ] DRAFT-SEC-E02 — W06/W12 refinement of SEC-004/SEC-013: hold exact-key replay, changed-body replay, revision-conflicting delete and tombstone get separately. Revoke view while each is held; release and expect the same current-access refusal with no key, revision, deletedAt or other protected details. Compare nonexistent keys/IDs under that revoked actor. Keep authorized controls proving useful conflict/gone diagnostics still work and exact-body replay creates no second effect.

Closure evidence: real-route response assertions at deterministic barriers, including body/status equality for denied variants. Unit assertions limited to a successful exact replay are insufficient.

### DRAFT-SEC-03 — P2: a failed final delivery check abandons an already acquired stream

Committed locations:

- [files.ts:23–28](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/files.ts#L23-L28) opens the FileService stream.
- [service.ts:167–174](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/services/finance-drafts/service.ts#L167-L174) can throw after opening it, without destruction.
- [routes/finance-drafts.ts:96–101](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/8db9ace690a9cfec9b0beb19073faad82df87a5d/api/src/routes/finance-drafts.ts#L96-L101) destroys only a stream the service returned before the route's final pilot refusal.

Concrete sequence: permit Finance and the original file holder; pause FileService.openStream, revoke Finance view, then return its acquired stream. The final requireFinanceDraftAccess throws. The route catches the typed refusal but never receives that stream, so its existing destroy branch cannot run.

Proven failure: a direct service probe using a real Node Readable and the actual service/file code observed FINANCE_DRAFT_POLICY_DENIED while stream.destroyed remained false. The probe explicitly destroyed it afterward. FileService itself obtains the backend stream at packages/runtime/src/files/index.ts:334–349. Unconsumed filesystem descriptors or storage responses may accumulate during repeated late refusals; the exact production backend resource cost was not measured. No bytes were observed reaching an unauthorized response.

Minimal remedy: the service owns the stream until successful handoff. On any failed post-open authority/policy check, destroy it and rethrow; preserve route cleanup after handoff. Cover dependency-error refusal as well as explicit deny. Keep bytes in FileService and avoid buffering the download to solve cleanup.

- [ ] DRAFT-SEC-E03 — W06/W12 refinement of SEC-014: return a tracked stream after revoking Finance view during openStream; expect the refusal and exactly one disposal before handoff, no response bytes, and successful unaffected downloads afterward. Repeat final-check dependency failure and pilot refusal. Separately assert normal streams close through the response lifecycle; do not label prior delivered bytes retractable.

Closure evidence: tracked-stream destruction assertions through the service and HTTP error path, plus one bounded real FileService/backend lifecycle check. Production descriptor or connection exhaustion remains a hypothesis until measured.

## Runnable focused regression proposals

These are proposed additions, not committed tests or passed evaluations. The snippets can be combined in api/test/finance-drafts-security-db.test.ts and discovered by the existing test:finance-drafts glob. Once DRAFT-SEC-01 is fixed, the shared fixture must prepare actual original human authority for positive paths; do not add a test-only bypass to the service.

~~~typescript
import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { createFinanceDraftService } from '../src/services/finance-drafts/service.js'
import { lockFinanceDraftTeam } from '../src/services/finance-drafts/receipts.js'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const deferred = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

dbTest('a serialized actor cannot replace original human admission', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request()
  await f.drafts.save(f.state.actor, body)
  const serialized = JSON.parse(JSON.stringify(f.state.actor))
  await assert.rejects(f.drafts.get(serialized, body.draftId))
  assert.equal(await f.prisma.financeDraftOperation.count({
    where: { draftId: body.draftId },
  }), 1)
})

dbTest('changed-body replay refuses after view revocation during its lock wait', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request(); await f.drafts.save(f.state.actor, body)
  const held = deferred(); const release = deferred(); const entering = deferred()
  const holder = f.prisma.$transaction(async tx => {
    await lockFinanceDraftTeam(tx, f.org.id, f.team.id)
    held.release(); await release.promise
  }, { timeout: 15000 })
  await held.promise
  const observed = new Proxy(f.prisma, {
    get(target, property) {
      if (property === '$transaction') return (...args: unknown[]) => {
        entering.release()
        return Reflect.apply(target.$transaction, target, args)
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const replica = createFinanceDraftService({ ...f.deps, prisma: observed })
  const changed = structuredClone(body)
  changed.content.terms = { value: 'Changed terms', source: { kind: 'entered' } }
  // Attach rejection handling immediately, before releasing the held transaction.
  const result = assert.rejects(replica.save(f.state.actor, changed), {
    code: 'FINANCE_DRAFT_POLICY_DENIED',
  })
  try {
    await entering.promise // Initial service policy admission has completed.
    await f.prisma.policyRule.update({
      where: { id: f.grants.find(rule => rule.action === 'view')!.id },
      data: { effect: 'deny' },
    })
  } finally {
    release.release(); await holder
  }
  await result
  assert.equal(await f.prisma.financeDraftOperation.count({
    where: { draftId: body.draftId },
  }), 1)
})

dbTest('a final policy refusal disposes the opened stream', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const source = await f.linkedFile(); const body = f.request()
  body.content.evidence = [{ attachmentId: source.attachment.id, purpose: 'supporting' }]
  await f.drafts.save(f.state.actor, body)
  const opened = Readable.from(['document bytes']); t.after(() => opened.destroy())
  const replica = createFinanceDraftService({ ...f.deps, fileService: {
    ...f.deps.fileService,
    openStream: async () => {
      await f.prisma.policyRule.update({
        where: { id: f.grants.find(rule => rule.action === 'view')!.id },
        data: { effect: 'deny' },
      })
      return { stream: opened, attachment: source.attachment }
    },
  } })
  await assert.rejects(replica.file(f.state.actor, body.draftId, source.attachment.id), {
    code: 'FINANCE_DRAFT_POLICY_DENIED',
  })
  assert.equal(opened.destroyed, true)
})
~~~

Coordinator-only invocation, after the normal Maxis reservation and provisioning; not executed here:

~~~powershell
if (-not $env:DATABASE_URL) { throw 'A dedicated migrated clients_finance database is required.' }
$env:TZ = 'UTC'
$env:TURBO_FORCE = 'true'
pnpm.cmd exec turbo run test:finance-drafts --filter=@nessie/schemas --filter=@nessie/api --concurrency=1
~~~

Use the existing hosted test encryption-ring configuration without printing its values. Check that database cases actually execute. Add the real-custody scenarios beside packages/runtime/test/uoa-human-admission-postgres.test.ts and the original-carrier cases in packages/runtime/test/actor-human-authority.test.ts as appropriate; coordinate gate wiring with the owner. The snippets above cover three first regressions, not every closure condition.

## Areas challenged without a new substantiated finding

- Selected-team scope: list/get/load and operation lookup use actor organisation/team, not ambient project, creator, all memberships or CRM labels. Optional client filtering requires the full identity tuple. Source resolution checks foreign reference scope before provider work. The missing proof-consumption finding does not establish an independent cross-team SQL/filter defect.
- Policy: Finance uses the existing deny-default evaluator with separate view plus create/edit/revoke. Admin is not implicit draft read. Ambient project/channel/agent/tool scopes are removed. No Finance default grant is seeded. The Access rules page's hook creates finance_draft rules with scope team and the selected team ID (admin/src/facades/policy/hooks.ts:29–35), using the existing policy writer. Its role bindings retain canonical owner/admin parity. No runtime UI claim is made.
- Effective actor and sponsorship: a non-user actor and a different effectiveUserId are explicitly refused. There is no dedicated draft MCP/WebMCP/worker read registration at this revision. Public claims still cannot substitute for the missing canonical receipt; that is DRAFT-SEC-01. A future sponsor adapter needs exact source/destination authority and must not silently cast an agent to its sponsor.
- Current CRM redaction and derived labels: finance-clients/roles.ts:35–48 nulls displayName when its configured source name field is redacted and omits redacted contact fields. acceptFinanceDraftSources accepts only projected names and explicit delivery-person email/phone, checking current versions/value for a new copy. No arbitrary CRM address/tax reader or turnover-derived Finance value was found. Upstream correctness of the canonical projection is inherited and was not live-tested.
- Root copy fix: content.ts:49–54 verifies the field's source reference matches its current party before the unchanged-field shortcut. A bounded actual-source probe refused an unchanged old copy after bill-to reassignment. A fresh hidden-name copy and an unsupported commercial CRM field were also refused. Service saves resolve every current party and verify its role before this function. Names may remain as explicitly entered document evidence; that is an accepted transcription, not a CRM permission claim.
- Historical evidence: unchanged accepted fields may remain after CRM rename/redaction; list/get/receipt perform no CRM fetch. This matches the independent Finance historical-evidence contract and supports outage reads without filling current CRM UI. A new save still needs permitted canonical resolution; delete does not. The source review found no new directory/profile replication or UOA identity store: operator attribution stores stable ID/subject, and commercial JSON follows the document allowlist.
- Files: Finance requires a supported original holder before calling canonical canAccessAttachment and FileService. Bare uploads and Knowledge-only holders are deliberately unavailable. Evidence links add no byte grant, storage URL or accounted copy; a second Finance reader still needs original-holder rights. The plan explicitly treats an already admitted stream as prior delivery (operations.md:69), with best-effort interruption. Therefore a holder change during an already admitted stream is not reported as a new disclosure defect. Disposal on a refusal is a separate, proven issue.
- Reference fencing: namespace/authority/binding locks precede the team draft lock. The fence checks exact namespace, active binding, organisation/team and observed local authority revision. SQL separately guards referenced team/binding scope and retained lineage. DeepCRM changes after its read are not a distributed transaction; the guide states that limit. No unsupported remote atomicity guarantee is inferred.
- Replay and deletion: actor/team-scoped keys, canonical input hashes, CAS, tombstones and append-only operation/events are present. Native writes and their receipt/event/audit share a transaction; unknown barriers refuse deletion. Exact successful replay now rechecks policy after waiting/receipt assembly. Later authorized receipt lookup can recover an old committed result after write revocation while view remains; this is intentional. DRAFT-SEC-02 concerns denied error outputs, not a duplicate-effect claim.
- Audit hygiene: service.ts:125–129 sends structural IDs, revisions, hashes and event sequence to the canonical audit writer. Commercial content is kept in protected native history, not copied into audit metadata. Routes sanitize unexpected SQL/provider errors. Logging/tracing outside these inspected paths was not exercised with sensitive markers.
- Capability limits: issueReadiness stays unavailable and obligation false; this tranche has no issue/send/payment/extraction/provider-dispatch path. Jurisdictional retention, remapping, successor provider reconciliation, learned predictions and full P2 draft navigation remain later capabilities. Their absence is not manufactured into a security defect in this backend tranche. Do not advertise full P2 or assistant parity from these routes.

## Checks actually run and limits

Performed using the installed Node REPL fs/execFile fallback in the owned worktree:

1. Git top-level/status/HEAD/branch/upstream and bounded source/rg reads. Shell exec was rejected with OS error 5 before execution.
2. Native Node stripTypeScriptTypes plus vm.SourceTextModule syntax parsing for nine files: the draft schema, HTTP route, and access/content/files/fence/service/receipts/errors modules. This is syntax parsing, not TypeScript semantic checking or lint.
3. In-memory source-interface probes for access, membership, canonical policy, human carrier, draft service/receipts/files and content provenance. Real source modules were loaded after native type stripping. Database/transactions/locks, storage ACL answers, schema parse calls, clock rows and provider responses were controlled test doubles; no database connection or workspace package runner ran. The canonical policy evaluator and actor-carrier functions were actual source. The probes demonstrated the three findings and the explicit-deny/agent/effective-user, exact-replay and retained-copy controls described above. They cannot establish SQL isolation, HTTP admission, real custody validation, strict Zod parsing or production storage behavior.
4. One harness-only counter assertion failed because a prior REPL closure did not track a later primitive rebinding; it was corrected to shared mutable probe state and rerun. A provenance setup initially shared an object reference between party and source; the corrected probe replaced the party reference independently. These were probe defects, not product failures or formal suite results.

No install, package/Turbo suite, database/migration execution, dependency build, server, browser, native app, provider mutation or remote verification ran. The owned checkout has no node_modules; no semantic typecheck or ESLint pass is claimed. No ChatterBox registration/inbox tools were callable; no native identity was invented. No subagent, PR, merge or cleanup was created. No screenshots were produced. The review changes documentation only; product translation, UI and native checks are outside this change.

The review is complete as a source assessment with bounded direct-interface evidence. The product findings remain open, all local evaluation boxes above remain unchecked, and all 117 central cases remain unchecked. Commit/push and clean upstream evidence are supplied in the final coordinator handoff.
