# Platform skills

The platform library holds reusable product instructions. Its human home is
**Admin → Advanced → Skills**, using the shared Documents folder browser,
Markdown editor, reader and version history at `/admin/advanced/skills`.
The [completed plan](../done/2026-10-12-platform-skills.md) records implementation
and verification. The [browser guide](../testing/platform-skills-ui.md)
describes the production-route journeys and their controlled HTTP fixtures.

## Authority and storage

Only platform superusers may manage or browse drafts and history. Organisation
owner/admin status grants no access. Every `/api/platform-skills` management
route checks the live platform entitlement, and mutations check it again in
their transaction. Mutations write an audit record with the existing actor
reference; this library stores no duplicate identity or profile.

PlatformSkill and its document, version, release and audit records are an
explicit platform scope. Tenant KnowledgeSpace still requires its real
organisation/project boundaries. Platform guides do not enter tenant document
search or acquire a fake tenant. Shared document primitives and UI components
serve both surfaces without sharing their access rules.

A category groups skill bundles. Each bundle has a root `SKILL.md`, ordinary
folders and Markdown references. Metadata describes when to use the skill.
Management category pages derive distinct names from the complete library;
skill pages can filter by exact category. This keeps category navigation
complete as the library grows past a single list page without storing a taxonomy.
Folders contain no document body. Optimistic revision checks reject stale
edits, and a bundle lock prevents publication from interleaving with changes.
Paths contain at most eight segments, including a document's filename.
Archiving a folder withdraws all descendants, including when the same save
moves or renames that folder.

## Publication and reads

Saving creates a draft revision. Publishing snapshots the bundle's metadata
and exact document versions. A running agent can continue reading that release
after a newer one is published. Unpublishing revokes earlier releases too;
republishing does not revive their IDs. Archived documents cannot be read from
an old release. History restores create a new version rather than changing one.

The safe built-ins `skills_list` and `skill_read` expose only published content.
They remain subject to the run's tool policy. The catalogue returns bounded
metadata, never document bodies. The model decides relevance from descriptions;
there is no natural-language keyword classifier.

`skill_read` defaults to `SKILL.md`. Continue a long document with its returned
release ID, document version ID and next offset. A linked reference uses the
same release ID but receives its own version ID. Tool paths are bundle-relative;
Markdown links resolve relative to their containing document. Traversal and
cross-bundle paths cannot escape this scope. External citations are ordinary
links, never an instruction to fetch them through the skill reader.
Local Markdown hrefs decode once before validation, so spaces and Unicode
filenames link normally. Decoded traversal, absolute paths and reserved path
characters remain invalid. Tool paths themselves stay literal and unencoded.

The read result starts with a complete JSON receipt header, then a blank line
and the raw Markdown chunk. This avoids escaped text consuming the output
allowance and hiding continuation fields. The optional reference inventory
lists at most eight targets and reports its listed/available counts; the
Markdown retains its links. Catalogue output has a 28,000-character JSON
budget and resumes at the last returned entry, so a shorter page loses no skills.

Publication checks local instruction links. Each read checks the published
bundle, release, document and version again. An exact version/release/hash
receipt enters the existing consumed-source system, which rechecks withdrawal
at provider-call and resume boundaries. Instructions confer no tool, browser,
identity, tenant-data or action permission and cannot override higher-priority
instructions or the person's request.

The main prompt carries only a compact discovery doorway, emitted when both
readers survived the run's resolved tool policy. Skill bodies and catalogue
contents stay on demand. In this implementation, the orchestrator alone edits
that main prompt, as Ondrej requested.

## Shipped source material

The original [starter corpus](../platform-skills/README.md) covers Browser,
Nessie navigation, Clients, Clients setup and authoring. A deterministic
generator compiles Markdown into API data; production does not read a checkout's
`docs/` directory. `pnpm lint:platform-skills` rejects source/generated drift.

The existing database reconciliation step provisions absent starter slugs.
Repeated reconciliation never overwrites edits or republishes an unpublished
skill. Later source changes therefore do not silently change an existing
installation's library; platform superusers maintain its published guidance.
See the corpus README for source evidence and licensing. Public availability
alone is not permission to copy another skill.

## Verification

Run `test:platform-skills` through Turbo for runtime, knowledge, API and worker with a
dedicated migrated `DATABASE_URL`, concurrency two, and the test environment
described in [testing](testing.md). The gate covers role denial, revision
continuation, publication, reference boundaries, withdrawal, seed preservation,
tool summaries, catalogue discovery, dispatch and the compact prompt. UI journeys run locally and headlessly,
never in CI. An API implementation alone does not complete the capability.
