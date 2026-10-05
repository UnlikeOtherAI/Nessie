# Product: audiences, lifecycle and what travels

Chapter of [the Agent Store](overview.md).

## P1 — A listing is a publication above the team; an install is team content

A team's agents, documents and memories never cross to another team
([team model](../../standards/team-model.md#the-team-is-the-data-boundary)).
The store does not change that. What is published is a **copy made by an
explicit act**, rewritten and checked on the way out, and stored apart from the
agent it was copied from. The source agent, its Documents home, its memories
and its conversations stay exactly where they are and are never read by anyone
through a listing.

This is the catalogue precedent, not a new arm in an access predicate: an app
somebody publishes is already on every team's `/admin/apps` in their
organisation, because a catalogue entry is not team content. An agent listing
is the same kind of thing. The team model's list of what lives above a team
gains one line — catalogue entries: apps and agent listings — in the same
change that ships the store.

Three audiences, each a strict superset of the one before:

| Audience (`wire`) | On screen | Who sees the listing | Who may publish to it | What stands behind it |
| --- | --- | --- | --- | --- |
| `team` | Your team | Members of the team the agent is in | Anyone who may edit the agent | Automatic checks |
| `organization` | Your organisation | Every team of that organisation | Anyone who may edit the agent | Automatic checks |
| `global` | Public | Every organisation on this Nessie | An organisation owner or admin who may edit the agent | Automatic checks, then a super-admin reads and approves it |

"May edit the agent" is `resolveAgentEditAuthority` — the rule the agent page's
Save obeys — together with `canReadSpace` on its Documents home, because
publishing reads every document out of disclosure enforcement. It is the
export gate the package plan settled on (its D8), for the same reason: reading
an agent is not enough to carry it out.

One function decides visibility, `agentListingVisibleWhere(viewer)`, and the
list, the listing page, the install route and the agent tools all compose it:

```text
status = listed AND (
     audience = global
  OR audience = organization AND organization_id = viewer.organizationId
  OR audience = team AND organization_id = viewer.organizationId
                     AND team_id = viewer.teamId )
```

A listing that is not visible answers as a missing one.

**Rejected.** *An organisation-wide team as the only way to share across
teams:* that rule is about content people work in; a listing is a catalogue
entry and has the app catalogue's shape. *Sharing the live agent:* then its
memories, documents and conversations would be reachable from another team,
which is the leak the team model exists to prevent. *Letting any member publish
publicly:* a company's agents are its know-how; the people who answer for the
organisation decide what leaves it.

## P2 — Who can do what

| Action | Who | Notes |
| --- | --- | --- |
| Browse and read a listing, including everything inside it | Anyone the listing is visible to | What a person can add is what they can read first |
| Add a listing to a team | Anyone who may create an agent in the selected team | The same gate `POST /api/agents` has |
| Publish, publish a new version, withdraw | Whoever may edit the source agent; an organisation owner or admin of the publishing organisation may always withdraw | A private agent is its owner's alone to publish |
| Submit to Public | As above, and an organisation owner or admin | `isAdminActor` on the live membership |
| Approve, ask for changes, reject, remove | A super-admin | `User.superAdmin`; never an organisation role |

A system-managed agent, a helper another agent spawned (`parentAgentId`), an
external product agent and an agent bound to a local Ollama model are not
publishable; the doorway is shown disabled with the reason.

## P3 — The life of a listing and of a version

A **listing** has four states:

| State | Meaning |
| --- | --- |
| `draft` | Never published. Only the people who can manage it see it, under **Yours**. |
| `listed` | Has a published version, visible to its audience. |
| `withdrawn` | Taken down by its publisher or their organisation's owner or admin. Nobody can add it; agents already added are untouched. Publishing a new version lists it again. |
| `removed` | Taken down by a super-admin, with a reason the publisher is shown. A new version must be approved by a super-admin whatever its audience. |

A **version** moves through these:

```text
            ┌────────────── Prepare again ─────────────┐
            ▼                                           │
       preparing ──► draft ──► published ──► superseded │
            │          │  ▲                             │
            ▼          │  └── changes_requested ◄─┐     │
         failed ───────┘                          │     │
                       └──► in_review ────────────┤     │
                                  │               │     │
                                  ├──► published        │
                                  └──► rejected         │
       draft / changes_requested / failed ──► discarded ┘
```

- `preparing` — the worker is copying, rewriting and checking. The publish
  screen shows progress item by item.
- `failed` — preparing stopped for a reason that is not about the content (the
  model did not answer, a document could not be read). It says which, and
  offers **Prepare again**.
- `draft` — prepared. The publisher reads it, edits or leaves out items,
  decides findings. Whether it can be published is computed from its findings,
  never stored (see [the gate](02-preparation-and-checks.md#the-gate)).
- `in_review` — submitted to Public. Frozen: nobody edits it.
- `changes_requested` — a super-admin sent it back with a note. Editable again,
  exactly like a draft; submitting returns it to `in_review`.
- `published` — immutable. Exactly one version of a listing is `published`.
- `superseded` — was published; a newer one replaced it. Kept so an agent
  added from it can say what it came from.
- `rejected` — a super-admin refused it, with a reason. Terminal.
- `discarded` — the publisher threw the draft away. Its items are deleted.

A listing has **at most one version that is not terminal and not published**,
so there is one draft to return to and one thing in review. A version's number
is assigned when it is created and never reused.

**The source text is the publisher's and is short-lived.** An item keeps the
original beside the rewritten text only so the publisher can see what changed.
It is deleted the moment the version leaves `preparing`/`draft`/
`changes_requested`/`failed` — on publish, submit, reject and discard — so no
read a reviewer or an installer can make has anything to leak.

## P4 — What a version carries

The line, stated once: **what the agent knows how to do, and how it behaves,
travels; what happened to it, who it worked with, what it knows about them and
what it was allowed to reach do not.**

| From the source agent | Verdict | How |
| --- | --- | --- |
| `name`, `role`, `effort`, `todosEnabled`, `voiceName`, `avatarBackgroundColor` | travels | In the version's configuration. `name` and `role` are the publisher's to reword on the listing. `todosEnabled` is a wish: it keeps its owner-or-admin gate on the installing side. |
| `runLimits`, `defaultRunCreditCap` | never | How much an agent may spend is the installing organisation's decision; its defaults apply. |
| The two instruction documents (`AGENTS.md`, `personality.md`), with their `## Learned preferences` | **always travel** | Two items, rewritten. This is "the way it talks". They cannot be left out. |
| Other **text** documents in its Documents home — a `document` page, or a `file` page whose published version is Markdown or plain text — whose published version has an **empty disclosure basis** (no basis scope and no disclosure source row) | travel when ticked | One item each, with their role and folder. Roles `procedure`, `template`, `example`, `experience` are ticked by default; `knowledge` is not, because that is where an organisation's own facts live. |
| Documents with a restricted basis | never | Counted and named on the publish screen as "learned from a private conversation". |
| Every other file (PDFs, images, spreadsheets), folders' own rows, and page attachments | never in v1 | A file cannot be rewritten or read by the check. Named on the publish screen. Folder names travel as each document's folder. |
| Learned memories of kind `procedure`, `template`, `example`, `experience` that this agent learned and the publisher can read today | travel when ticked (ticked by default) | One item each, rewritten. |
| Learned memories of kind `knowledge`, `decision`, `preference`; any personal card entry | never | They are the organisation's facts and people's own preferences. The publish screen says how many stay. |
| Active checklists (`AgentTodoTemplate`, status `active`, the team's rather than one person's) | travel when ticked | One item each; steps rewritten. |
| Schedules (`scheduled` and `interval` triggers) | travel when ticked, **as definitions** | Name, timing and instruction. They arrive switched off. Webhook, event, ticket and document triggers are bound to things that do not exist elsewhere and do not travel. |
| Builtin tool choices (`toolPolicy` builtin keys) | travel as a wish | Re-offered on install; protected keys are stripped exactly as a clone strips them. |
| Connected apps it used | travel as a **declaration** | Catalogue key and name only. Resolved against the installing team: connected here, connectable, or not available. |
| Mailbox, cloud browser, machine access, DeepWater, send authority, every other explicit grant | travel as a **declaration** | "It will ask for…" on the listing; granted, or not, by the installing side after it is added. |
| `provider` / `model` | travel as a **recommendation** | With the simple-choices level it stood at, when the publisher's team uses levels, so a team with its own ladder gets its own model for that level. A personal plan's model is dropped. |
| Picture | travels when ticked | Copied into a listing-owned attachment. The publisher affirms it shows no person and no company mark; a reviewer sees it. |
| Conversations, runs, messages, mail, to-dos in progress, tickets, approvals | never | History. |
| Owner, organisation, team, project, bindings, members, shares | never | Decided on the installing side. |
| Credentials, tokens, connections, grants, browser logins, signing secrets | never | Authority. The version's schema has nowhere to put one. |
| Embeddings and search chunks | never | Rebuilt by the installing side's ordinary indexing. |
| Specialist team members it delegates to | never in v1 | The listing says it worked with a team that is not included. |

"This agent learned it" is a structural fact: the memory records the agent
whose run it was filed from. A lesson another agent shared with the team is
that agent's to publish.

**Rejected.** *Carrying learned facts:* nobody can tell "VAT is 21 %" from
"Acme pays net 60" without knowing which one is a secret, and a clean slate
that arrives knowing a stranger's customers is not clean. A fact worth sharing
goes in a document the publisher ticks. *Carrying file documents:* the check
would be vouching for bytes it never read. *Carrying active schedules:* an
unattended run on an agent nobody has placed, on a timetable a stranger wrote.

## P5 — What "clean slate" means on the installing side

An agent added from the store:

- is owned by the person who added it, in the team they had selected, with the
  visibility they chose (shared or private — it cannot be changed afterwards,
  as for any agent);
- runs on the model they chose;
- has the two instruction documents, the documents, the checklists and the
  schedules (switched off) they kept ticked, written as its own first
  versions with origin `import`;
- has the learned procedures and experiences they kept ticked, filed as its own
  learned memories in that team, with the listing as their source — recalled
  from its first run like anything else it learns. Where the memory service is
  connected and the agent's memory is switched on, they are admitted to it on
  the installer's next runs and are then visible, correctable and forgettable
  in its Memories view;
- has no conversation, no run, no to-do, no mailbox, no binding to any channel,
  no grant and no connected account. Builtin tools the installer left ticked
  are on; an app is on only if that team has it connected and the installer
  left it ticked; everything that needs a grant waits for one;
- is an ordinary agent from that moment: its owner edits anything, and nothing
  links it back to the listing except a record of which version it came from.

## P6 — Versions

Publishing again from the same agent creates the next version of the same
listing. It is prepared and checked from scratch — no finding, decision or
approval is carried forward, because the text changed. The published version
stays listed until the new one is published; then it becomes `superseded`.

An agent added from version 2 keeps running as it is when version 3 is listed.
Its About tab says "Version 3 is listed" with a link to what changed (the
publisher's own note, required from the second version on). Applying a newer
version to an agent somebody has since edited is a merge, and is not built.

## P7 — Withdrawing and removing

- **Withdraw** (publisher, or an owner or admin of the publishing
  organisation): the listing leaves the store at once. Agents already added
  keep working; they are copies.
- **Remove** (super-admin): the same, with a reason the publisher is shown and
  alerted to. From then on every new version of that listing, whatever its
  audience, waits for a super-admin.
- Deleting the source agent does not withdraw its listing — the copy does not
  depend on it — but there can be no further version. The listing's Manage tab
  says so.
- A publisher who leaves the organisation leaves the listing to its owners and
  admins.

## P8 — Not in v1, named so nobody builds toward it by accident

Ratings and written reviews; prices; applying an update in place; a listing
that bundles a team of agents; reporting a listing from its page; an
organisation hiding a public listing from its own members; a setting that lets
members publish publicly; a catalogue shared between Nessie installations;
exporting a listing as a `.nessie-agent` file (the content model is the same,
so the package plan's builder can read a version when it is built).
