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
requested by Ondrej. It contains only the minimum discovery/loading guidance.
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

Categories group skill bundles; each bundle contains folders and Markdown
documents. Keep the first release focused on writing,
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

## Implementation and verification

The three Sol tranches have been integrated into `codex/platform-skills`:
platform storage/API/runtime, five original guides with nine references, and
the production admin surface using shared Documents components. The orchestrator alone added the main prompt's
43-word discovery doorway. It appears only when both skill readers survive
the resolved tool policy and contains no guide bodies or catalogue entries.

Verified on Maxis: 88 focused server tests passed with zero skips, the API and
worker builds passed, and scoped lint passed. Tests used a dedicated PostgreSQL database
in the Fedora VM. The database, API and worker legs cover publication, drafts,
permissions, references, withdrawal, bounded output, the main prompt and existing
document reads. Source/generated corpus correspondence also passed.

The preview and production router passed headless journeys at 1280 and 390
pixels, with genuine touch input on the phone. Production journeys exercise
the real shell and components over controlled HTTP fixtures: category and
bundle pagination, authoring, moving and archiving folders/documents, history,
publication, reference navigation, Back, conflicts and live access revocation.
Organisation owners, administrators and members are denied on direct URLs.
The shared version comparison fits a phone. Admin typechecking, seven-language
translation lint, navigation/layer lint, Markdown structure and test discovery
checks passed. All 2,492 admin unit tests passed through Turbo with zero skips,
including cache-key, navigation and shared-editor contracts. These journeys do not claim live-provider or uncoached-model
evaluation; that remains optional in the capability evaluation guide.

Ondrej removed the mandatory UI approval checkpoint; the
[UI design skill](../../skills/ui-design/SKILL.md) now permits implementation
to continue after sharing the preview. Visual verification remains required.
The final integrated branch merges only after its required CI checks pass.
