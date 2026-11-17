# Agent page read budget on Minis

## Target statement allocation (implementation in progress)

The strict gate is twelve emitted SQL statements, including local proof reads.
No member is removed in this design. A UOA admission supplies the proof without
additional HTTP; the local fixture uses statements 1–3. Denied readers stop at 4.
Each numbered entry is one SQL statement, including all nested relations.

| # | Owning reader / target | Facts | Members fed |
| --- | --- | --- | --- |
| 1 | runtime live proof | Organisation mode | All authority |
| 2 | runtime live proof | Reader principal binding | All authority |
| 3 | runtime live proof | Active local membership | All authority |
| 4 | `packages/team-admin/src/agent-page-entity.ts:16` (wired) | Entitled agent, owner principal/membership, bindings, reachability | Record, status, attention, funding, publication, availability, mailbox |
| 5 | knowledge prepared viewer reader | Selected-team projects/agents, project/team/channel membership, local standing | Documents, publication, disclosure checks |
| 6 | knowledge canonical source reader | Home, members, migration marker, complete source pair/version/basis/lineage, attachment metadata | Documents, publication |
| 7 | API activity/status facts reader | Indexed latest visible record message/run/tool; indexed latest disclosure-readable status message/active run/tool; child-task probes and their basis | Record, status |
| 8 | API grouped attention reader | Stopped-trigger aggregate; newest twenty failure candidates with failure-event existence | Attention |
| 9 | team-admin funding facts reader | Current grant/binding, team existence, residency settings, tier plan | Funding |
| 10 | team-admin availability page reader | Referenced binding/host/computer/share/policy/owner authority facts | Availability |
| 11 | team-admin mailbox facts reader | Exact mailbox/principal/signature, referenced disclosure and display facts | Mailbox, attention |
| 12 | team-admin publication facts reader | Listing/open version/origin and origin setup counts | Publication |

Targets: local owner **12**, admin **12**, read-only member **12**, denied **4**.
These are design allocations, not current measurements. The historical expansion
below remains the current implementation until every row is wired. File/line
references will be recorded as each owning reader lands.

## Previous implementation trace

Source review after merging `cd42c4cd7b` in `6eabe2a70c`. Database and browser
execution are reserved for the orchestrator's integrated qualification.

The page no longer enters `ensureAgentDocsSpace`, legacy core migration or
empty-source recovery. Its request context shares agent facts between documents
and funding, and the home, canonical space and viewer between documents and
publication. The two viewer projections share their exact visible-agent facts;
both reject facts from a different reader, organisation, team or proof kind.
The canonical source reader reuses its migration marker and retains validation
of both roles before opening either source.

Supplier display names are deferred to the opened model picker. The current
funding selection, binding, tier and revoke authority still come from the page.
This removes the cold-cache roster/directory call as well as the warm-cache call.

## Query budget remains unmet

The following is a conservative SQL call-site expansion of the **local owner or
admin fixture** in `api/test/agent-page-parity-postgres.test.ts`. It includes
Prisma relation queries, as `createPrismaQueryCounter` does. It assumes the seeded
canonical pair and home exist, with no messages, runs, children, mailbox, listing
or store install. It excludes the counter's drain markers. No transaction or
write remains in this page path.

| Read | SQL statements before Prisma batching |
| --- | ---: |
| Local live proof: organisation, principal, membership | 3 |
| Required record: agent, owner, owner membership, bindings, latest message/run | 6 |
| Shared reachability and raw agent facts | 2 |
| Shared home locator and canonical space with owner/members | 4 |
| Shared knowledge viewer: visible agents, disclosure facts, team and space facts | 8 |
| Canonical marker, mappings/pages/space/version/basis/sources, attachments | 9 |
| Attention: trigger holder probes, stopped count, failed-run candidates | 4 |
| Mailbox authority, local standing and absent mailbox | 5 |
| Funding: team, grant, residency and installation tier plan | 4 |
| Status: agent, children, latest message and active run | 4 |
| Availability: reachability and agent | 2 |
| Publication: entitled agent, local edit standing, listing and origin | 4 |
| **Total** | **55** |

The read-only member expansion is **53** (no three administrator trigger probes,
one additional mailbox visibility probe). A denied reader stops after the local
proof and empty required-record query: **4**. Prisma may batch the two attachment
lookups and concurrent identical unique-membership lookups into fewer emitted
statements. Thus these totals are source-derived upper bounds for this fixture,
not measured counts. Active histories, children, local inference and store
origins add data-dependent reads. The strict test assertion remains **12**.

Remaining repeats are the agent/reachability lookups inside record, status,
availability, trigger-holder, mailbox and publication readers; local membership
standing inside mailbox, publication and the space viewer; project membership
under the two different viewer predicates; and the canonical source space versus
the provider's space. The source relation graph also emits six reads before file
metadata. Meeting twelve still requires prepared fact readers in these domain
operations and a joined canonical-source loader, preserving their existing
predicates and validators. This follow-up does not satisfy that budget.

The standalone `/docs` route retains its historical provisioning/migration and
provably-empty-source repair. This is the existing human Documents doorway
described in `docs/standards/agent-documents.md` and covered by
`api/test/agent-documents-route.test.ts`; creation, clones, the Finder repair pass
and run admission also enter the canonical provisioner. The page cannot depend
on any of those side effects to produce its read response.
