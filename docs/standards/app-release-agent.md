# App Release Agent

App Release Agent is a built-in specialist for native app releases, not
website/server deployment. Its home is the person's conversation in the
selected team. Doorways are **Admin → Agents → Built-in → App Release Agent →
Open conversation**, the existing Agent Store built-in list, and the ordinary
specialist handoff catalogue. It uses the shared agent page and Access controls.

## Instructions and skills

The code-owned blueprint is `packages/team-admin/src/app-release-agent.ts`.
It receives no identity-delegated tools and no protected grants by default.
Browser, app and computer access use their existing authorities. Bootstrap
preserves explicit grants and revocations. Per-person configuration belongs
in the agreed private or team Documents destination, never on the shared
blueprint. UOA remains the identity and membership authority.

First use discovers available evidence and asks the manager to choose
autonomous corrections or final approval. Submission/publication authority
is established separately. The operating agreement records app scope,
disclosure, cadence, machine availability and escalation. These are model
instructions; they do not replace server-side tool and resource authorization.

Two source bundles support its work:

- [Take over app releases](../platform-skills/app-release-takeover/SKILL.md):
  evidence-led discovery, GitHub and remote builds, public release notes,
  screenshots/descriptions, API compatibility, stores and scheduled recovery.
- [Establish app releases](../platform-skills/app-release-setup/SKILL.md):
  discover missing process, recommend a suitable design, configure approved
  connections and coding work, and rehearse before assuming responsibility.

They are original guidance researched against linked official sources on
15 November 2026. Recommendations are not universal requirements. The agent
rechecks current requirements and never treats a skill as an access grant.
API compatibility guidance covers an update-required minimum-version gate;
this change does not implement or activate such a gate in any application.

## Publication prerequisite

The generator embeds both bundles into the existing platform seed corpus.
As with every new skill, reconciliation creates only absent **drafts**.
An authorised platform superuser must use **Admin → Advanced → Skills →
Check content**, wait for the successful exact-digest review, then publish.
No seed bypasses that review or overwrites retained slugs. After publication,
the skills inherit Available and App Release Agent discovers them through
the normal catalogue. They are not Always loaded across unrelated agents.

Do not claim the skills are available merely because the Markdown or generated
seed exists. Verify publication and a real `skills_list`/`skill_read` in the
agent's new run. Withdrawn or denied skills remain unavailable. Instructions
tell the agent to report that gap rather than invent a successful read.

## Execution and evidence

The agent reuses documents, choice cards, coding sessions, browser handoff,
`schedule_task` and `check_back_in`. It adds no store API adapter, credential
store, scheduler or release state machine. Connections must offer the needed
operation and the user must grant access before it can act. Existing tools
own serialization and execution; a release document is not a concurrency lock.

Every release checks the candidate's changelog, public copy, real screenshots,
descriptions and API compatibility. It can assemble per-PR notes or collate
them at release time, preserving the app's own convention. Internal details
are omitted from public notes or raised as a disclosure decision when unclear.
Signed artifacts, provider receipts and status readbacks establish outcomes.
Login expiry, offline machines and uncertain writes remain resumable blockers.

See [verification](../testing/app-release-agent.md). Actual store submission,
review replies, signing and production scheduling require an authorised test
app/account; fixture checks do not prove those live capabilities.
