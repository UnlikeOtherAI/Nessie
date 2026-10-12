# Platform Skills interface

The preview lives at `admin/e2e/platform-skills/index.html`. It composes the
existing Documents `FinderFolderColumn`, `KnowledgePane`, `DocumentBody`,
`PageEditor` and `VersionHistory`; it does not create a second document editor
or version browser. `DocumentBody` accepts the owning scope's link renderer
so a skill's relative reference opens within its own document tree.
`PageEditor` accepts a literal Markdown body format and
can hide labels for document scopes that have no label semantics. Ordinary
Documents retain their existing defaults. Version history stacks its two diff
panes on narrow screens and keeps them beside each other on larger screens.

The intended owning surface is Admin → Advanced → Skills. Only platform
superusers may manage it. Organisation owner/admin authority never grants
this access. Category folders group skill bundles; each bundle contains
`SKILL.md` and optional supporting documents in nested folders. A category
is skill metadata, so changing a skill's category moves its folder; empty
categories do not require a separate taxonomy store.

The mock preview has `state=empty|denied`, `folder=<id>`,
`document=<id>`, `edit=1`, `history=1` and `help=1` query switches.
Browser automation and Working with Clients supply realistic fixture text.
The preview has no production route or live mutation.

Run the headless fixture journey on the worktree's normal admin port:

```powershell
$env:NESSIE_API_PORT='5534'
$env:NESSIE_ADMIN_PORT='5535'
$env:NESSIE_PLATFORM_SKILLS_E2E_FIXTURE='1'
$env:CHROMIUM_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm --filter @nessie/admin test:e2e:platform-skills
```

The suite screenshots categories, skill bundles, empty/denied states,
Browser and Clients readers, Markdown editing and version history at
1280 and 390 pixels. It also creates a skill with a description/category,
writes Markdown and confirms the saved reader. Output defaults to its
gitignored `screenshots/` directory and can be placed elsewhere with
`PLATFORM_SKILLS_SCREENSHOT_DIRECTORY`. `PLATFORM_SKILLS_KEEP_SERVER=1`
keeps the clickable preview open; `PLATFORM_SKILLS_REUSE_SERVER=1` reuses
that same worktree's running server on a repeat verification run.

`NESSIE_PLATFORM_SKILLS_E2E_FIXTURE=1` explicitly includes the preview entry
in a manual fixture bundle. Ordinary production bundles omit it. UI suites
remain local and headless; CI does not invoke this script.
