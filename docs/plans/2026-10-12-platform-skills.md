# Platform skills library

## Outcome

Platform superusers maintain reusable instructions in Admin → Advanced → Skills.
The library uses the existing Documents folder browser, editor, reader and version
history. Organisation owners, administrators and members cannot open or manage it.
Nessie agents discover published guides and read the instructions and linked
references they need for the current task.

The initial guides teach Browser use, Nessie navigation, Clients work, Clients
setup and writing skills. They explain actual workflows, prerequisites, entry
points, completion checks and recovery, using current product routes and tools.

## Writing and loading

A skill has a short name, a description explaining when to use it, a SKILL.md
entrypoint, and optional linked Markdown references. Start with the person's
goal, use direct verbs, and move details behind descriptive links. Each file
has one responsibility. Links reveal additional information when it is needed.

Discovery returns compact metadata. The model chooses relevance; application
code never infers intent with keywords or regular expressions. Full instructions
are loaded only when selected. Reference reads stay within the published skill,
are bounded, and pin the revision across continuation. Reading instructions
does not grant tools, customer data, browser sessions or permission to act.

Only the orchestrator edits the agents' main system prompt, as explicitly
requested by Ondrej. It will contain only the minimum discovery/loading guidance.
Detailed workflows belong in the library, not in every model request. Existing
security, source authority and task-admission instructions remain intact.

The public [OpenAI skills pattern](https://developers.openai.com/plugins/concepts/skills)
and [progressive loading guide](https://developers.openai.com/api/docs/guides/tools-skills)
inform the structure. Starter prose is original and grounded in Nessie code.
Any future copied material needs a verified licence and retained attribution;
availability online alone does not establish permission to copy it.

## Architecture

Tenant KnowledgeSpace records require an organisation and project. Platform
instructions must not use a fake tenant, loosen those boundaries or appear in
customer searches. Use an explicit platform document scope and extract reusable
document primitives where needed. Keep the existing Documents components shared.

Management routes check the live platform-superuser entitlement server-side;
navigation visibility alone is insufficient. Published agent reads have a
separate narrow boundary. Drafts and unpublished material never reach ordinary
agent discovery. Local references cannot escape the skill or fetch remote URLs.
Initial provisioning is idempotent and never overwrites a superuser's edits.

Folders provide categories. Keep the first release focused on writing,
organising, publishing and using guides. Marketplace, ratings, executable skill
bundles and tenant skill-authoring are outside this request.

## Ownership and order

1. Sol runtime tranche: platform persistence, shared contracts, management API,
   published discovery/read tools, initial provisioning and focused server tests.
2. Sol UI tranche: shared Documents composition, superuser doorway, translated
   controls, desktop/phone preview and headless browser verification.
3. Sol content tranche: original starter guides, reference links, product-path
   checks and source/licence notes.
4. Orchestrator: architecture decisions, this plan, main prompt changes,
   integration review, focused verification, final PR, green-check merge and cleanup.

Each agent works in its own branch/worktree and pushes scoped commits. Dependent
work starts from the integrated prerequisites. Run heavy checks on Maxis with
bounded concurrency, sharing the existing test infrastructure where appropriate.
No native builds are needed for an unchanged native app.

## Acceptance

- A platform superuser can reach Skills, organise folders, edit a guide, publish
  it and inspect history through the shared document components.
- Organisation owner/admin/member roles cannot list, read or mutate management
  resources, including direct URLs and API calls.
- Agents discover published metadata, read a selected entrypoint and follow a
  reference without receiving unrelated document bodies or drafts.
- Revision continuation, unpublished content, invalid references and changed
  access have focused regression coverage.
- Browser and Clients guides match actual tools and UI; unavailable operations
  are stated accurately, with a usable next step.
- Relevant headless UI journeys and desktop/phone screenshots pass locally;
  translations and required CI checks pass before the one final PR merges.

The focused server gate is `pnpm exec turbo run test:platform-skills
--filter=@nessie/knowledge --filter=@nessie/api --filter=@nessie/worker
--concurrency=2`, with `DATABASE_URL` exported for a dedicated migrated database.
Export the hosted-mode test encryption fixture and `TZ=UTC` as required by
the [testing standard](../standards/testing.md). Browser journeys remain local.

## Current status

Architecture and ownership agreed. Three Sol tranches are in progress. The UI
design skill requires a rendered preview and Ondrej's approval before production
route/data wiring; the preview is being prepared while independent storage and
content work proceeds. This is not yet a shipped capability.

The orchestrator has added a compact, conditional discovery doorway in
`worker/src/run/execute/prompt.ts`. It is emitted only when both `skills_list`
and `skill_read` survive the run's resolved tool policy. It adds no guide bodies
or catalogue content. Integrated worker verification is still pending.
