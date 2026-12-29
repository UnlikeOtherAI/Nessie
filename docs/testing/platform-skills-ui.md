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
It covers the two switches per skill saved as they are pressed (off as an
exclusion while every skill is offered, back on as no choice, reading at the
start of every task), the default shown on and marked “Added by Nessie”, its
exclusion and restoration, reload, retained search after Back, an empty catalogue
before filtering and after clearing either a search or a category,
a refused press drawn back after someone else's save, built-in read-only
switches, and the human source/licence disclosure. It runs en-GB, en-US, Czech, German, French, Italian
and Spanish at desktop 1280 and phone 390 pixels. The Skills surface keeps
the agent's identity and tabs while omitting unrelated telemetry and the
Designer dock. There is no draft and no leave guard: each press is saved,
and the press after a conflict lands on the newer revision. The journey also
verifies a withdrawn default that stays listed so it can be switched off.

`pnpm --filter @nessie/admin test:e2e:agent-skills-unreachable` covers an agent
whose Skills routes refuse while its own record still loads, first with
`404 Agent not found` and then with `503 UOA_AUTHORIZATION_UNAVAILABLE`. It
reaches Skills through the Access tab's link, in one session, at 1280 and 390
pixels in en-GB. The page must keep the agent's header, the Skills tab must say
what failed and offer Retry, Back must return to a working Access tab, and Retry
must render the list once the routes answer. The CI-run unit counterpart is
`admin/test/agent-read-retirement.test.ts`; the server counterpart is
`api/test/agent-skills-uoa-db.test.ts` in `test:platform-skills`, which
exercises the routes for a UOA-bound organisation.

`test:e2e:agent-page` also covers a failed category read on its own. In the
agent-setup fixture, use `navigation=1&page=1&state=skill-categories-retry`
and set `at` to the encoded agent path with
`?tab=skills&skillCategory=73000000-0000-4000-8000-000000000010&skillQuery=Delivery`.
Writing remains selected and Delivery replies stays visible. Retry restores
the category options without clearing the search. With an unknown category ID
and no matches, select All categories before retrying. Only Delivery replies
appears until you clear the search. Neither action saves an agent change.

On iOS and Android use a stubbed category list with two pages. Fail the
second page, select a category from the first and enter a search. Retry
should restore the other choices while keeping the filter and search. Repeat
with the first page failing on retry. The active category must still be
removable and the filtered skills must stay readable.

The 2026-11-10 verification ran locally on Windows Minis in headless Chromium.
The unreachable journey passed at 1280 and 390 pixels. The agent journey passed
in en-GB at both sizes once the shared transport answered `/api/themes` with a
current theme name and answered the agent's record, status, store and retired
identities; the other six locales and the management journey were not rerun.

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

## Focused publication and access verification, 2026-10-15

The still-unrun authoring/history/publication/access scope subsequently passed
on Maxis in headless Chrome at both default widths, 1280 and touch-enabled 390,
using exact source 841ca4cf77747959d5a9f2341195336fac7eeebb (tree
a92acc4919cec066447698cd954f6b2ab71dba6d). The normal
`pnpm --filter @nessie/admin test:e2e:platform-skills` command exited 0 with
PLATFORM_SKILLS_PUBLICATION_ACCESS_ONLY=1; save-ownership mode was unset.
No introduction/save-ownership assertion was repeated. The success label names
only authoring, history, publication and access.

The run exercised blocked/unavailable content checks, Unicode/spaced reference
navigation and Back/reload, retained edits after 400/409, document relocation,
history pagination and restore, root placement before publish, raw releaseId
and unpublished receipts, folder creation/rename/move/archive, exact-version
endorsement, new bundle/SKILL.md creation, live fixture access revocation,
empty state, and owner/admin/member direct-route denial without platform reads.
Expected synthetic 400/409/403 responses appear in console output. Page-error
and horizontal-overflow assertions passed. All 24 PNGs were individually
inspected, including the phone's stacked history diff and accessible controls.

Admin ran through normal Vite on fixed ports 5584/5585 with a 5120 MiB heap
bound. The independent in-run health capture returned HTTP 200 with @vite/client.
Raw log creation/last-write timestamps span 19:53:38.430–19:55:35.029Z
(116.599 seconds of log capture, not per-case timing).
Evidence is preserved outside the worktree at
`C:/Users/ondre/.codex/audit-evidence/skills-publication-access-20261015/run-7358faa2cddc46dd9adbb7284e064416/`.

| Artifact | SHA256 |
| --- | --- |
| stdout-stderr.log | 8FA4758ABB3605B5B5A6AC0431D23077FF5926CA901CC76B4130218C05C1119B |
| health.json | 3EB01C8ED699DA69E42FC95C5C0C928A91B1FE268386A466D8D1378BD76DE1D2 |
| release.json | AC486D33D41512405BF57B978539BF07750FD403A8FEF0BAFD36C138B6C988B9 |
| manifest.json | 89E539C25D39176874180920F4DA662F1756C22F7994751D019596BD3823D1DF |

The manifest hashes every PNG and raw evidence file. Explicit all-child release
at 19:55:54Z checked worktree command-line roots, recursive descendants and
gate-window browser/server/wrapper processes with PID/creation-time fields;
all were empty, as were 5584/5585 listeners. Nothing was killed or manually
cleaned. Runtime was released before this evidence-only documentation change.
Existing branches and old evidence remain intact. No install, compiler,
typecheck, unit suite, production build, database/migration or live UOA/provider
operation ran. Controlled local-superuser transport proves browser behavior;
it does not establish live UOA, PostgreSQL or provider acceptance.

PR1347 CI38798098591 at evidence head de3f8683 failed both Lint and Build
at the same prerequisite: the inherited AGENTS.md had 1006 lines against the
1000-line documentation limit. Main's existing correction debe9bc13 consolidates
the Clients standards signposts without changing their linked contracts. That
exact correction is included in the delivery branch; the normal markdown
structure check passes with AGENTS.md at 999 lines. The Skills runner is
unchanged, so the accepted browser journey was not repeated. Both failed job
logs remain preserved; required checks must pass again on the corrected head.
