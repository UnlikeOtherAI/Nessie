# Disclosure boundaries: agent queues, store seeds and bound projects

This is a chapter of [disclosure boundaries](../disclosure-boundaries.md). It
covers the agent queue history, Agent Store memory seeds, autonomous
project revalidation and private source-room scopes.

The legacy `/api/v1/comms/mailbox` operator read and its claim/deliver actions use the original thread's live conversation audience, selected team and both agents' current visibility before returning a body. Organisation administration does not grant private-conversation access. Persisted mailbox `basis` and `disclosureSources` are checked by the same disclosure predicate as replies; malformed provenance and records without an original readable thread are withheld. Queue delivery state is never a permission to read its contents.

Agent Store memory seeds are published text filed under the installing agent,
with no private conversation sources. A seeded experience may use its new
shared agent's team audience because it is a publication being copied, rather
than private learning being widened. Private installs retain their home
conversation audience. Their recall and memory-service admission still cross
the ordinary selected-team and source-scope gates.

Autonomous project disclosure revalidation uses the same live bound-project
predicate as ticket access (`@nessie/db.agentBoundProjectWhere`). A configured
agent project is not a project-read grant. Only a binding to a current channel
in the selected team's undeleted project admits that project's context;
removing, archiving or deleting the binding channel revokes it on the next read.

Private source-room scopes require current membership or agent binding in a nondeleted room.
Retained membership/binding rows after soft deletion never admit historical document bytes.
