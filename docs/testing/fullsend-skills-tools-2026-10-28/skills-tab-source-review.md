# Skills-tab not-found: source review

The coordinator observed About working for the shared FullSend evaluation agent
`c5b6f8f9-fe85-4b1f-a1a6-0e7bd0366716`, while `?tab=skills` reported not found
after reload. Private evaluation agents had shown the same failure. This review
traces source at `b94e4826eebacead8bb5c536098068baf827fdfa`; it does not execute a
regression test, change policy or prove the exact live exception.

## Likely cause

The Skills authorization helper drops the request's original UOA authority
carrier before resolving membership. With modern assurance credentials this
can turn unavailable authority custody into an authoritative-looking 404.
Changing an agent from private to shared does not repair that path.

1. The Skills tab calls `/api/agents/:agentId/skills`, with additional catalogue
   and category reads. All these routes receive the original actor from
   `requireActorContext` and call the shared skills authorization helper.
2. `authorizeAgentSkillPolicy` calls legacy `resolveLiveEntitlements` with a new
   object containing only organization ID, user ID and `uoaIdentity`. It does
   not consume the original actor's prepared authority or supply its application
   assurance resolver.
3. The lower-level UOA read builds a subject assertion. When the identity has
   `assuranceCredentialId`, `resolveUoaAssuranceReference` requires the
   app-owned resolver. Without it, it throws
   `UOA_ASSURANCE_CUSTODY_UNAVAILABLE` before a roster request can succeed.
4. That unavailable error is recognized by `resolveLiveEntitlementsInternal`,
   but legacy `resolveLiveEntitlements` collapses unavailable to `{kind:'denied'}`.
5. The Skills helper turns that denied value into
   `PlatformSkillError(404, 'Agent not found')`. It also passes the denied result
   to the otherwise canonical agent predicate, preventing that predicate from
   consuming the original actor's correct authority.

About takes a different route: `/api/agents/:agentId` calls `findEntitledAgent`
with `sourceActor: actorContext`. The shared agent-access boundary likewise
consumes the original actor's authority and distinguishes unavailable custody
from a genuine access refusal. This is consistent with an existing agent loading
in About while its Skills reads fail.

The Skills helper's editor object also omits `sourceActor`. A proper repair
must preserve original authority for read and edit checks, including the check
inside the write transaction. Supplying a process-global resolver or weakening
UOA/selected-team checks would violate the existing custody contract.

## Why current coverage can miss it

`api/test/agent-skills-routes.test.ts` uses a synthetic local actor and a local
organisation-member row, with no modern UOA identity or private authority
carrier. Its positive path therefore does not exercise this custody loss.
It does cover foreign teams, inactive local membership, built-in immutability,
strict policy payloads and stale revisions. Those protections should remain.
The controlled browser fixture can return a not-found response, but that alone
does not exercise the live route's UOA authority handling.

## Focused regression cases to add in a repair

- Prepare a real request-scoped UOA actor through the existing canonical test
  fixture. For an entitled shared agent and the caller's own private agent,
  verify policy, catalogue, categories and reader routes succeed; verify the
  same actor can save one scoped policy change with the expected revision.
- Verify the GET agent detail and Skills endpoints agree for that same actor,
  agent and selected team. A refreshed page must retain the same entitlement.
- Retain denial for another team, another person's private agent, revoked
  membership and forbidden built-in edits. No policy rows change on refusal.
- Missing, expired or wrong-factory custody and UOA unavailability must remain
  fail-closed and distinguishable from not-found. Assert the existing canonical
  unavailable status/error rather than converting those cases to 404 or 200.
- Exercise the edit under its transaction lock using the original prepared
  authority. Do not reconstruct a human proof from copied identity fields or
  perform an unbounded network read under the lock.
- Locally and headlessly, open the actual shared agent page, switch About →
  Skills, change one test-owned switch, reload, and read it back. Cover a useful
  retry state for an unavailable authority response. UI suites remain outside CI.

These are proposed checks only. The current A/C skill intervention remains
blocked through the observed product surface; it must not be manufactured by
editing database policy rows or bypassing authorization during this evaluation.

## Source pointers

- [Skills routes](../../../api/src/routes/agent-skills.ts)
- [Skills authorization and policy writer](../../../packages/knowledge/src/agent-skill-policy.ts)
- [Agent detail route](../../../api/src/routes/agent-index.ts)
- [Original actor authority carrier](../../../packages/runtime/src/actor-human-authority.ts)
- [Canonical agent access](../../../packages/runtime/src/agent-access.ts)
- [Agent edit authority](../../../packages/runtime/src/agent-edit-authority.ts)
- [Legacy and tri-state entitlement resolution](../../../packages/runtime/src/uoa-live-entitlements.ts)
- [App-owned assurance custody](../../../packages/runtime/src/uoa-assurance-custody.ts)
- [Current Skills route tests](../../../api/test/agent-skills-routes.test.ts)
- [Platform-skills contract](../../standards/platform-skills.md)
