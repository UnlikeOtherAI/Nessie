# Platform Skills interface

Admin → Advanced → Skills owns `/admin/advanced/skills`. It composes the
existing Documents `FinderFolderColumn`, `KnowledgePane`, `DocumentBody`,
`PageEditor` and `VersionHistory`; it does not create a second document editor
or version browser. `DocumentBody` accepts the owning scope's link renderer
so a skill's relative reference opens within its own document tree.
`PageEditor` accepts a literal Markdown body format, scoped draft identity,
location editing, folder metadata and save-version authoring. It can hide
labels for document scopes that have no label semantics. Ordinary
Documents retain their existing defaults. Version history stacks its two diff
panes on narrow screens and keeps them beside each other on larger screens.

Only platform
superusers may manage it. Organisation owner/admin authority never grants
this access. The library lists skill names, purpose, classification and useful
publication state, with search, category and publication filters. Categories
are editable records with stable IDs; Manage categories creates, renames and
archives them, moving existing skills first when needed. Each bundle contains
`SKILL.md` and optional supporting documents in nested folders.
Documents and folders have an Archive confirmation; archiving removes the
selected subtree and withdraws published releases that include its documents.

The retained mock preview at `admin/e2e/platform-skills/index.html` has `state=empty|denied`, `folder=<id>`,
`document=<id>`, `edit=1`, `history=1` and `help=1` query switches.
Browser automation and Working with Clients supply realistic fixture text.
The preview has no production route or live mutation.

The production route reads the separate platform document API through its
own facade. Categories have a bounded paged listing, and bundle listings use
the selected category as a server filter. Old category names resolve through
durable aliases after rename or movement. Page tree reads fetch at most four
metadata pages (the server's 200-node bundle bound); document bodies load only
on opening a document. Revisions accompany metadata, document, folder,
restore and publication mutations. Publish receipts are `{releaseId}` and
withdrawal receipts are `{unpublished:true}`. All writes refresh the library,
bundle metadata and document cache. A denied read or write removes loaded
private content across all retained navigation layers and clears the platform
query cache. Session/account changes use the existing auth query lifecycle;
a reload rechecks permission. Organisation roles never enable its doorway or reads.
The facade's cache family lives in `facades/platform-skills/keys.ts`, covered
by the shared query-key invariants.
Management pagination caps both URL-restored sizes and the shared footer at
50, matching the API; other paged surfaces retain their defaults.

Run the headless **production router and shell** journey on the worktree's normal admin port:

```powershell
$env:NESSIE_API_PORT='5534'
$env:NESSIE_ADMIN_PORT='5535'
$env:CHROMIUM_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm --filter @nessie/admin test:e2e:platform-skills
```

The production journey uses the actual `main.tsx`, lazy routes, navigation
ledger and Admin shell. Its transport fixtures follow the shared schemas and
replace only network responses; they do not replace product components.
Set `PLATFORM_SKILLS_SAVE_OWNERSHIP_ONLY=1` to stop after the introduction and
delayed-save ownership checks. Set `PLATFORM_SKILLS_PUBLICATION_ACCESS_ONLY=1`
to run the remaining authoring, history, publication and access checks from a
fresh fixture, without replaying the introduction or save-ownership checks.
The focused modes are mutually exclusive; leaving both unset runs the full
journey. Each success message names only the scope that actually ran.
Publication/access mode uses the normal fixture's existing bundle, document
tree and version history; it does not depend on the ownership journey's writes.
These controlled transport checks establish browser behavior, not live UOA
authorization, PostgreSQL mutation or provider behavior.

It verifies the Advanced doorway; catalogue filters and continuation;
opening a percent-encoded spaced/Unicode Markdown reference; real Back and
reload; preserving words after a 409; moving a document; history continuation
and restore; raw publication/withdrawal receipts; folder creation, rename and
move and archival; category creation and rename; pinned import preview and a
retained commit after failure; check failure details and unavailable checks;
exact-version endorsement; creating a bundle and its `SKILL.md`; and access
revocation plus direct organisation owner/admin/member denial without reads.
Screenshots cover desktop 1280 and touch-enabled phone 390 pixels. Phone
captures wait for navigation to settle and check the shared Finder's
44px touch targets. Output defaults to its
gitignored `screenshots/` directory and can be placed elsewhere with
`PLATFORM_SKILLS_SCREENSHOT_DIRECTORY`. `PLATFORM_SKILLS_KEEP_SERVER=1`
keeps the clickable preview open; `PLATFORM_SKILLS_REUSE_SERVER=1` reuses
that same worktree's running server on a repeat verification run.

`test:e2e:platform-skills:preview` separately verifies the retained clickable
mock, including realistic Browser and Clients text and empty/denied states.

`NESSIE_PLATFORM_SKILLS_E2E_FIXTURE=1` explicitly includes the preview entry
in a manual fixture bundle. Ordinary production bundles omit it. UI suites
remain local and headless; CI does not invoke this script.

Every readable agent has a Skills tab, also linked from About and Access. Run
`pnpm --filter @nessie/admin test:e2e:agent-skills`, using the same port and
browser environment above. Its
transport uses the real Agent page, tab framework, shared catalogue and reader.
It covers all-published and selected-only policy, explicit save/reload,
inherited default exclusion and restoration, retained search after Back,
empty search, stale-save conflict, built-in read-only policy, and the human
source/licence disclosure. It runs en-GB, en-US, Czech, German, French, Italian
and Spanish at desktop 1280 and phone 390 pixels. The Skills surface keeps
the agent's identity and tabs while omitting unrelated telemetry and the
Designer dock. Policy drafts use the existing agent leave guard.
Conflict-only Reload latest refreshes the saved revision while retaining the
person's choices for a deliberate Save. Losing live edit authority clears the
draft. The journey also verifies staying after an unsaved departure and a
withdrawn default that can be excluded.

The 2026-10-13 verification ran locally on Windows Maxis in headless Chrome.
The management journey passed at 1280 and 390 pixels; the agent journey passed
all seven locales at both sizes. It uses synthetic check evidence for browser
states, while the focused server gate verifies actual persisted digest and
release boundaries against a migrated dedicated Postgres database.

The focused `PLATFORM_SKILLS_SAVE_OWNERSHIP_ONLY=1` branch of the existing real
router journey checks delayed create/edit acknowledgments at 1280/390, newer
typing, cancel/reopen replacement ownership and explicit same-page retry using
the acknowledged revision. It shares PageEditor with Documents but does not use
native creation receipts. Set PLATFORM_SKILLS_SCREENSHOT_DIRECTORY to a fresh
durable external directory; no runtime pass for this assembled batch is claimed
before the [Documents consumer gates](documents-recovery-consumers.md) run.

The assembled Documents delivery's focused ownership branch subsequently
passed at both 1280/390 on frozen f4942fb4c, with all sixteen screenshots
inspected and in-run 200/@vite/client verification. Its existing setup and
ownership-only early-exit coverage, raw log hash, provider limitations and
explicit resource release are recorded in the linked consumer guide; the
later full Skills publication/access matrix was not repeated.
