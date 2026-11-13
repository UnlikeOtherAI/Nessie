# Retained import page tools

The shared `ExecutorSessionCatalog` owns `useRetainedImportSiteAgent` on its
outer non-sidebar root. The tools are registered for one concrete computer with
source `t3` or `all`. Cross-computer lists, native-source filters and the sidebar
do not register them. The existing Computer Sessions query doorway remains the
review home; a review link is navigation metadata, never permission.

This is source implementation, not qualified delivery. The parent must compose
the catalog owner's `createRetainedImportTransport` and the MCP owner's public
`RETAINED_IMPORT_TOOL_OPERATIONS`/`projectRetainedImportToolResult` exports.
No sibling source is copied or cherry-picked. The admitted base is private
`e348c5e800b910a3567d651fea6ddd4e6430a811` with public checkout
`c02b036a9f49058d4bcb4def352288515072d604`; the indexed private gitlink remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8` for parent integration.
The shared public tool/projection export signatures were read from pushed
`bd48133a8b67fb05119aed985e3d28b6a190259b` using Git objects; they match the
adapter. That checkpoint has not been independently merged into this checkout.
UI checkpoint `1ea2dfe14f8fd807d0c3a6a8ee154c16cde9a3cb` was also read through
Git objects. Its transport types, generation-scoped keys and narrow doorway
hunk match the agreed composition. It has not been independently merged here.

Read-only review found a page-retirement race in that transport: each mutation
performs its own asynchronous read after the adapter's dispatch check. The
parent owns the canonical correction: optional `{signal?: AbortSignal}` on all
four mutations, checks before/after internal preflight, POST options forwarding,
and normal third-argument request options on `ApiClient.delete`. This adapter
now passes the existing combined registry/call signal on all four mutations.
It does not create another fetch path or change canonical admission.

The authored `page retirement during the transport internal preflight` regression
covers all four mutations; the additional cancellation cases verify the signal
reaches both POST and DELETE and cancellation after dispatch remains unknown.
These cases are unrun and require the parent's canonical correction before
qualification. The original `1ea2dfe` transport does not meet this additive
signal contract; no passing result is claimed for that revision.

## Operation coverage

The eight tool names, original Zod inputs, finite classification, grants and retry
descriptions come from the shared public table. The browser converts those
schemas with `zod-to-json-schema` and validates every call with the same canonical
Zod schema. It defines no alternative request schema, route or consent token.
The shared UI transport uses the actual [T05 API/services](../plans/2026-11-07-t3-coding-sessions/retained-import-authority.md#canonical-actions-and-tool-boundaries).

| Shared method | Transport method/input | Actual result and recovery |
| --- | --- | --- |
| `discover` | `discover()`, current `executorId` | Safe issuer offers/enrollment states in server order; discovery confers no enrollment. |
| `requestIssuer` | `requestIssuer({offerId,requestId})` | Pending/local/human/active review from the canonical service; exact request retry reconciles, conflicting reuse refuses. |
| `readIssuer` | `readIssuer(enrollmentId)` | Safe review/status and existing review URL for the exact current recipient/computer. |
| `revokeIssuer` | `revokeIssuer(enrollmentId)` | Canonical revoked review; repeat exact ID is idempotent, cascades remain server-owned. |
| `requestImport` | `requestImport(RetainedImportChallengeInput)` | Safe challenge metadata with original requestId and grantId=challengeId. No grant activation or retrospective provenance is claimed. |
| `listGrants` | `listGrants()`, current `executorId` | Safe canonical grant reviews, no lease bearer. This is the bounded server list, not a complete retained session catalog. |
| `readGrant` | `readGrant(grantId)` | Exact grant review and selected original thread/project IDs in their original order. |
| `revokeGrant` | `revokeGrant(grantId)` | Canonical `{grantId,status:'revoked'}`; repeat exact ID reconciles. |

Every operation is finite. Shared read/execute scope metadata describes the
operation; current selected-team human/recipient and computer authorization is
performed by the canonical service for every call. Page presentation checks do
not supply that authority. Before mutations the adapter re-reads the actual
issuer/offer/grant and binds it to the current computer; transport validation
also checks returned identities. Revocation, denied access and expired state
remain canonical outcomes, not a cached local permission decision.
Mutation results must match the original complete source tuple, issuer key and
canonical ordered input. A changed response is unknown, never successful consent.

The adapter never obtains or submits UOA verification, approves an enrollment,
confirms local ownership, reports native proofs, or creates a read lease.
Those methods are absent from the shared table and the tool transport. The UI
owner places approval/verification controls inside `data-nessie-private`, which
the existing generic page observer and action dispatcher honor. Public result
projection excludes challenges, nonces, public keys, recipients, signatures and
tokens. It preserves exact safe IDs and the prospective/unproven provenance.

## Page lifetime and retries

Team generation, computer and source changes retire registrations even when
schemas match. Calls check the current team and connected visible page before
and after awaiting I/O. A private, hidden, inert or disabled outer scope cannot
dispatch. Late responses after retirement do not expose the result.
The UI owner's `data-retained-import-busy` marker also blocks tool mutations
while the panel's request, revoke, verification or approval operation is pending;
safe reads remain available. This check runs again immediately before dispatch.

There is no automatic mutation retry or replacement ID. Caller-initiated exact
retries use T05's canonical idempotency. At most 32 distinct mutation identities
are fingerprinted in memory per page lifetime; conflicting same-ID payloads
refuse before dispatch. Only hashes and public IDs are retained. A lost response
returns `outcome_unknown` with the original caller-supplied IDs and the shared
retry instruction. Cancellation abandons observation, not accepted server work.

Inputs above 16,000 UTF-8 bytes refuse. Projected results above 24,000 bytes are
unavailable for a read or unknown for a dispatched mutation. Selection and
discovery arrays are never silently truncated. Canonical explicit selections
also retain their own ID/count/uniqueness limits. Whole-source selection remains
an explicit canonical choice; it is never inferred from a large selection.

T05 actions are not original T3 RPC methods. The shared
`executorT3RpcInputPolicy` remains the sole input-dependent RPC policy, including
`vcs.listRefs`. No browser copy of that condition is added here. The admitted
`CodingSessionToolGateway` in this admitted checkout is still an interface;
the subsequently pushed production constructor and its integration prerequisites
are recorded in [session WebMCP](session-webmcp.md). This change advertises none
of its unbound page methods or resource streams.

## Qualification still pending

`test/retained-import-site-agent.test.ts` registers the real definitions and
calls the shared typed HTTP transport with controlled API results. It covers
canonical endpoints, safe output, ordered selections, exact retry, conflicting
request reuse, revoke recovery, denied/cross-computer targets, pending human
approval, extra forbidden arguments and pre/post-dispatch page retirement.

`test:e2e:retained-import-webmcp` mounts the existing routed Dev computer/catalog
fixture. It opens Computer sessions through the real tab, calls hosted
`page_inspect`/`page_tool_execute`, and checks all eight operations, loss/retry,
canonical denial, private scope and team retirement at desktop/phone widths.
`SITE_AGENT_NATIVE_WEBMCP=1` requires the installed browser API; it refuses a
missing API instead of installing a substitute. Results record private/public
revisions and browser version outside the worktree. Controlled HTTP responses
are not UOA, enrolled key, native consent, live grant, original-history or
production gateway evidence. The real human journey in
[retained import review](retained-import-review.md) remains mandatory.

All new tests/journeys are authored and unrun. No dependency install, compiler,
Turbo, database, browser, server or native job ran in this source-only tranche.
After parent composition and a granted serial Maxis window, prepare this
checkout's own dependencies, then use the session WebMCP build and test gates
with concurrency 1, compiler heap at most 5120 MiB and test heap at most 512 MiB.
Run `pnpm --filter @nessie/admin test:e2e:retained-import-webmcp` in the granted
browser window, with `SESSION_WEBMCP_EVIDENCE_DIR` outside the checkout and this
worktree's assigned admin port. Repeat with native WebMCP enabled. Focused lint,
admin typecheck and the real human review/denial/revoke journey remain pending.

Minimal integration hunks: admin dependency `zod-to-json-schema: 3.25.2`, unit
test registration in `test:site-agents`, local browser command, and catalog
hook/import/ref. The parent owns the matching lockfile importer entry and
submodule pin. No installed app input changes or native build are requested.
