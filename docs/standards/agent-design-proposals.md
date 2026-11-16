# Head of HR operating proposals

The owning surface is the **Head of HR conversation**. Its proposal card
shows an expandable diagram thumbnail before Hire me, Edit and Decline. The
form assistant's **Continue in chat** is the doorway for discovering and
building a complete team. After creation, **Agent → Sub-agents** owns the saved
relationships and the Head of HR can present that same saved graph.

For a team requested through another agent, [outcome-led cooperation](outcome-cooperation.md)
provides a bounded background design assignment. Discovery and the proposed
operating diagram return to the originating conversation, where one exact
setup card authorizes agent materialization, scope and budget. This path does
not lend the background Head of HR its interactive identity/setup tools.

## Discover before recommending

Design the work and its connections before configuring agents. The Head of HR's
`agent_design_discover` tool reads the live requester's entitled projects,
existing boards, readable ticket counts, native external-board sources, their
own board connections and registered provider capabilities. An explicit
project filter is optional; ambient session placement never narrows access.
The shared service performs no provider calls, credential reads, imports,
default-board creation or configuration writes. Counts exclude archived and
unreadable run-derived tickets. Bounds and truncation flags distinguish a
partial inventory from an empty one.

Other discovery uses the existing authorized tools: agents and specialist
graphs, project structure, connector inventory and tool schemas, accounts,
executors and agent triggers. Inspect only systems relevant to the work.
Unavailable or unread inventory is **unknown**, never evidence of absence.
Reuse suitable existing resources; discovery is no reason to install an app,
create an agent, grant permissions, import records or activate a trigger.

The new inspection is a machine-only read on the Head of HR's live identity
delegation surface. The worker records the requesting person's disclosure
scope before returning any data, including an empty personal connection list.
Private configuration therefore follows the existing run and card disclosure
boundaries. It grants no new setup authority and cannot impersonate a different
effective requester.

## Propose the operating setup

For each piece of work, identify the responsible agent, inputs, destination,
allowed action, activation and completion condition. Establish the source of
truth and choose direct external work, a one-off import, or continued mirroring
with the person. Describe supported directions and operations. Do not invent
bidirectional synchronization, field mappings, conflict resolution or deletion
propagation.

A native Jira or Linear board adapter is separate from a general app
connector. A registered adapter describes supported operations; a source's
write mode and health describe stored configuration. Neither proves current
remote permissions. Likewise, browser availability, an agent's grants, website
login and authority to act unattended are different facts. A proposed event
path needs evidence for the provider subscription and Nessie's receiver and
routing. A saved webhook identifier is not proof of delivery. Where events
cannot be verified, propose a supported scheduled check or show the gap.

The model chooses relevant discovery and unresolved questions from the work;
deterministic code never classifies user intent. A distinct responsibility or
access boundary justifies a specialist; an external service alone does not.
For example, stock inspection and supplier basket preparation can be one
purchasing specialist. Submitting an order is a separate action scope, with
agreed thresholds and duplicate prevention. Temporary workers remain available
to coordinators and specialists under the existing delegation contract.

Every proposed node and connection includes an evidence or setup explanation
and one of `ready`, `needs_setup`, or `unverified`. New agents are
`needs_setup`. Readiness is an assessment in a dated proposal, never a claim of
live remote verification by the renderer. Unsupported setup remains explicit
and uses its existing product doorway; the Head of HR must not silently replace
a missing connector with browser automation.

## One card and one diagram renderer

The generic `diagram` block extends the existing closed card vocabulary. It
contains 1–24 unique nodes and up to 48 directed edges. Nodes distinguish
agents, systems and triggers; systems explicitly name internal or external
scope. Edges distinguish delegation, reading, writing, synchronization and
activation. Every edge references existing nodes. Labels, readiness and
evidence are bounded text, with no executable Mermaid, URLs, style directives
or navigation callbacks.
Read/write arrows point from the acting agent to its target system; sync
arrows point from the source to the destination. Trigger arrows point to the
activated agent. Evidence explains actual data movement and authority.

The block is top-level so the thumbnail is visible before a person decides.
The shared team diagram renderer produces the safe Mermaid chart, expansion
uses the normal dialog/navigation infrastructure, and the relationship list
exposes the same evidence without requiring the graphic. Plaintext message,
search and model representations retain every node and directional edge.
Proposed flows use solid arrows; saved job charts reserve dashed arrows for
actual temporary workers. A form-only Mermaid draft marks unknowns and leads
to chat for full discovery. Neither draft is a saved team revision.

Hire me (Hire the team when the card proposes several agents), Edit and Decline use the ordinary card press and real user response.
There is no new proposal table, approval lifecycle or execution engine.
The Head of HR posts the proposal with `wait: true` and stops for that response.
A pending proposal is not acceptance, including when the person asked to retry
an earlier interrupted request. After acceptance it checks which setup this
request already created and reuses it, so a recovery does not create duplicates.
Presenting or expanding a proposal creates no agents, grants, connections,
imports or schedules. The Head of HR rechecks current access and relevant setup
after acceptance, then uses normal authorized configuration tools for the
reviewed choices. A change to the source of truth, action scope or connection
method must be resolved with the person. The final report distinguishes
completed configuration from outstanding setup instead of declaring the whole
plan ready. These ordering and review rules are part of the Head of HR prompt;
the individual configuration tools retain their existing server enforcement.

## Verification

[Work-system discovery tests](../testing/designer-work-systems.md) cover native
inventory, entitlements, private ticket counts, redaction and bounds. Schema
tests reject executable fields, malformed references and hidden diagrams. The
worker integration test posts a real proposal after discovery and verifies its
stored card, complete plaintext, private disclosure basis and unchanged setup.
[Headless diagram checks](../testing/specialist-team-diagrams.md) cover the
thumbnail, evidence, expansion and ordinary card resolution. These checks prove
the data and UI contract; they do not claim live-model proposal quality or live
Jira, Linear, inventory, supplier or webhook delivery verification.
