# Specialist team diagrams

The team's configuration home is an ordinary agent's **Sub-agents** tab.
Its diagram, relationship list and editor use the viewer-authorized graph API.
Opening a specialist also shows accessible incoming coordinators. Shared
specialists have one node; nested relationships remain visible. Model, tool and
instruction changes stay on each agent's existing page.

Designer proposals use a Mermaid flowchart fence. Saved chat presentations use
`specialistTeamRef` metadata with a root agent and revision, and resolve names
through the same live-authorized graph API as the tab. A proposed fence never
becomes a saved presentation. The page always reads the current structure;
saved chat reads its stated snapshot with the viewer's current access.
Graph and candidate queries deliberately do not retain a previous root's data
while a different root, revision or job resolves its authorization.

`TeamDiagram` is the common Mermaid presentation. It draws a card ruled with a
faint grid; top-down rounded boxes, each with the agent's name and, smaller,
what it does; solid coordinator-to-specialist arrows; readable scrolling; an
optional fit control and a full-size navigation `Dialog`. The equivalent list comes from
the same graph. A selected job adds actual temporary branches with dashed
arrows, a run-details doorway and the existing run cancellation control. The
default structure excludes temporary branches; Activity retains their history.
The selected job lists each assignment separately, including repeated calls to
one specialist and queued assignments that have not yet started a run.

Model-authored diagrams accept a bounded flowchart vocabulary: named
rectangles, labelled solid arrows and dashed arrows. HTML, styles, Mermaid
configuration, arbitrary navigation and callbacks are unsupported. Authored
ids and labels are rebuilt into generated syntax before strict rendering.
The SVG boundary also removes active content and external-resource elements.
Partial streamed drafts keep their last valid rendering; invalid diagrams show
a readable failure state. Node navigation comes only from the authorized graph.
Theme colours come from the existing design tokens in `styles.css`.

## Local headless fixture

Run from a worktree with dependencies installed and its shared packages built:

```powershell
$env:NESSIE_API_PORT = '5594'
$env:NESSIE_ADMIN_PORT = '5595'
pnpm --filter @nessie/admin test:e2e:specialist-teams
```

Choose a free port pair before starting and keep it fixed for the worktree.
The suite refuses occupied ports, starts Vite with HMR, and shuts down only its
own server. It uses product components with a deterministic API fixture at
`/e2e/specialist-teams/index.html`; the fixture is excluded from production
build inputs. It does not replace database authorization or live-model tests.

The suite covers the first-time view of an agent with no sub-agents (the
explanation, the ready-made Researcher added in one press, a box's name and
caption styles), the Add sub-agent dialog with the ready-made list above the
agents a person already has, matching saved/tab graphs, shared specialists,
proposal streaming and rejected callbacks, relationship editing, selected-job temporary
workers, run inspection, cancellation, node navigation, diagram expansion,
light/dark themes, phone overflow, all seven locales and a simulated access
revocation on a saved snapshot. Screenshots are written to
`e2e/screenshots/specialist-teams/` and inspected visually.

The parser's executable unit cases live in `admin/test/team-diagram.test.ts`.
Run package tests through Turbo with `DATABASE_URL` exported, as required by
the [testing standard](../standards/testing.md).

## Operating-plan proposals

The Designer's ordinary chat card can include a structured `diagram` block.
Its complete, fitted thumbnail is visible before any setup is applied; pressing
the thumbnail or **Expand diagram** opens the same `TeamDiagram` renderer in
the navigation framework's full-size dialog. No proposed node navigates or
creates configuration. Card decisions retain the existing Accept/Edit/Decline
action lifecycle.

Nodes explicitly name agents, internal systems, external systems and triggers,
with Ready, Needs setup or Unverified text. Directional arrows label delegation,
reads, writes, synchronization and activation. The equivalent list includes
every readiness explanation, capability check and setup requirement, both next
to the thumbnail and in the expanded view. These proposal flows do not change
the saved team's solid-specialist/dashed-temporary-worker convention.

The same headless suite renders a Jira/internal-board proposal in the actual
card, verifies compact sizing, keyboard expansion and focus restoration,
unchanged card state while exploring, visible setup gaps, existing card
resolution, all seven locales and a narrow dark-theme viewport. It also reruns
the saved/team/temporary-worker cases above. `admin/test/agent-card-diagram.test.tsx`
checks scope and readiness projection, inert labels and equivalent evidence
before the asynchronous SVG render completes.
