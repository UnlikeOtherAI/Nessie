# Compact shell reads (PERF-02)

The owning surfaces remain the existing bell/Alerts list, News, Agents and
Apps. Their current navigation entries are the doorways. No new product screen,
client provider, cache, navigation or pagination framework is introduced.

## Contracts and scope

- The closed bell disables its row observer. The summary and recipient events
  remain active; opening revalidates eight rows with zero stale time.
- The shell's `/api/news/attention` is body-free and independent of archive
  growth. The shared account read carries only newest-publication identity,
  unread count and mute. `/api/news/archive` returns one bounded page with
  the bodies actually displayed, using `NewsArticleSchema` for every row.
  Twenty-five visible articles require one page GET, not 25 detail GETs.
  Read/mute acknowledgements refresh only attention, so they do not reread
  article bodies. The first visible archive page supplies the read marker. The old unpaged `/api/news` wire
  contract remains for already-open browser bundles; those old bundles retain
  their former archive transfer cost until they reload.
- `/api/agents/directory` selects the entitled superset once. Ordinary/all and
  placeable views derive from structural fields under one query key. Raw
  prompts/policies are absent. The policy is read internally only to preserve
  the canonical `browserEnabled` capability. Configuration consumers request
  `/api/agents/{id}` on their existing owning intent. The same agent family
  invalidates directory and detail; live status patches target the directory.
  PA HTTP responses use the compact projection while the internal voice broker
  retains its full configuration read.
- `/api/integrations/product-surfaces` returns only product identity, the
  existing requirement facts and surface declarations. Its SQL shares the
  complete catalogue's joins and team/organisation/system installation
  preference, without selecting account metadata or full manifest content.
  The external-conversation identity consumer shares that directory, including
  the existing product-summary fallback, and reads a manifest only for the
  product whose conversation is open. Ordinary channels never request the
  full catalogue as an incidental identity dependency. Existing enablement
  writes invalidate the same catalogue family.

The new agent readers use canonical live entitlements, selected-team admission
and the existing entitlement predicate. UOA owner labels are resolved through
the existing people directory; they are not read from copied local profiles.
The legacy complete-list API remains an existing authority-debt boundary and
is not used by the new shell. No new disk-read admission is added: the
separately owned UOA-safe snapshot migration must be adopted before final eval.

New response validation lives in the HTTP adapters through `parseOutput` beside
`parseInput`. An invalid service result is a server failure; it cannot become a
caller-input 400 through the global Zod backstop. The product/news services
assemble their projections without importing HTTP mechanisms.

## Reproducible checks

The worker owns these test/scenario files. The orchestrator registers focused
package commands and Turbo wiring in the shared gate; package tests must run
through Turbo with the allocated `DATABASE_URL`, normal prerequisites and
`TURBO_FORCE=true` on a developer machine:

- schemas: `src/__tests__/shell-projections.test.ts`;
- team-admin: `test/agent-directory.test.ts` plus existing agent-list/read tests;
- API: `test/interface-shell-reads-db.test.ts`,
  `test/agent-directory-uoa-admission.test.ts` plus existing index pagination;
- admin unit: `test/product-surface-directory.test.ts`, agent/realtime/key tests;
- browser (local, headless):
  `admin/e2e/interface-performance/scenarios/perf-02/shell.mjs`.

Use the dedicated `nessie_interface_perf_20261016_02` database. News is an
instance-global publication surface, so its scale comparison needs that
exclusive fixture database, not the shared local install. The database test
drains Prisma query events through a fixed marker before counting. It compares
one and 100 large articles with identical newest/unread state, traverses the
archive forward and backward, verifies first/final/empty pages, the 100-row cap,
draft exclusion, edited publication bodies, concurrent-publication read markers
and read/mute writes, and checks agent team/private-owner exclusions. Controlled
browser responses prove client counts/races only; UOA-shaped HTTP fixtures do
not prove live UOA authorization or SQL latency. The separate UOA admission
regression uses actual signed session JWTs, `createRequestAdmission`, the global
HTTP auth hook, the signed UOA subject assertion, canonical UOA response parsers
and the actual directory/detail route handlers. Its injected UOA transport
checks the assertion signature and exact subject/org/team/epoch, then returns
admission, revocation or outage. The database projection is doubled in that
HTTP test; PostgreSQL exclusion/query coverage remains in the database gate.
It proves freshness at the controlled UOA boundary, not production UOA uptime.

The browser scenarios cover the 60-second closed bell, fresh/keyboard open,
incoming-event/read controls, 1/20-product discovery, 1/100-News shell reads,
all 100 archive articles, Previous/reload, and delayed listed/omitted channel
links plus missing-route refusal. Record desktop 1280 and phone 390 screenshots,
zero console/page/router-boundary errors and request starts/completions.

## Acceptance state

Source checkpoint only. Compilation, lint, focused package/database execution,
headless flows, personal screenshot inspection, paired latency samples, UOA
positive/revocation API proof, and the conditional channel-race/polling
disposition remain pending the assigned Maxis verification slot and prerequisite
adoption. No measured performance gain is claimed by this document.

Durable evidence belongs outside all worktrees at
`C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-02`.
The final result table records revisions, exact request/byte/query counts,
sample sizes, hosts, screenshots and the remaining conditional decisions.


## Configuration consumer review and inherited boundary risk

The source inventory found these configuration consumers: the Agents detail
page and its instructions/settings/access form, the mounted conversation
Agent tab and tool switches, the selected participant drawer's instructions,
and avatar-generation intent. They now fetch the actual entitled detail before
using configuration. Participant instructions retain loading/error/Retry through
the existing `QueryState`; a failed detail read does not masquerade as an empty
prompt. Clone/copy sends only the source id to the canonical
server clone operation. New-agent creation starts a fresh form. PA voice
sessions retain the internal full loader; the shell GET/bootstrap serialize
only the compact agent projection.

The new full-detail reader preserves the previous complete-list entitlement
through `findEntitledAgent` and adds live UOA proof; it grants no wider audience
and fabricates no full record from compact fields. An inherited distinction
remains open for parent architecture review: the complete system-agent list
returns activity metadata, whereas the existing assistant-tool
`readAgentRecordForActor` intentionally returns configuration only for a
system-managed agent. This checkpoint does not claim that inherited privacy
policy discrepancy is resolved. It must be reviewed before acceptance.

The concrete inherited privacy risk is metadata from a system-managed
organisation singleton: `status`, `currentRunId`, `currentToolName`,
`currentToolStartedAt`, `lastActivityAt` and `channelIds`. The administrator's
existing unbound-list arm also widens its relation reads within the selected
team, so a global agent's last tool/run timing and private DM references may
come from another member's conversation. Ordinary members' relation reads keep
the existing public/participant filter, but the stored singleton status is
still aggregate state. No message body or prompt content is added by the
compact projection. The new detail route uses the same existing entitled list
predicate with fresh UOA proof and does not widen that audience. Resolving the
policy mismatch requires one reviewed system-agent display/configuration
contract and its owning UI consumers; inventing operational values to satisfy
`AgentRecord` would hide the issue. Parent acceptance must explicitly decide
that inherited boundary before this ticket is considered complete.
