# Pull request screenshots

Screenshots show only the most significant visible changes in the pull request,
never every state or test step. Keep the final evidence set to 20 images or
fewer, counting Before and After separately across the description and comments;
ask before attaching more. Discarded drafts and retakes do not count. Replace
stale or unusable captures without another approval while keeping the final
set within the limit. Upload selected evidence with the GitHub CLI's `--attach`.
No screenshot is committed.

## Why

By November 2026 the repository carried 6,130 screenshots, 542 MiB of
verification evidence in `docs/`, `e2e/` and `evidence/`. Every clone paid for
them, and none of them ran. A picture belongs beside the change it proves, where
the reviewer reads it.

## The rule

- **No screenshot, screen recording or evidence image is committed.** `pnpm lint`
  runs `scripts/lint-no-screenshots.mjs`. It rejects any tracked PNG, JPEG, GIF,
  WebP, BMP, TIFF, AVIF, HEIC, MP4, WebM, MOV or MKV file outside the folders
  that ship product assets:
  - `admin/public/` and images the admin bundles under `admin/src/`
  - `assets/`
  - `desktop/src-tauri/icons/`
  - `macos/*/Assets.xcassets/`
  - `mobile/assets/`
  - files directly in `web/public/`
  - `web/public/media/`, the screenshots and demo videos nessie.works pages
    publish ([product docs](../../skills/product-docs/SKILL.md))
  - `docs/design-system/mobile-ui/screenshots/`, the generated mobile design-system
    catalogue screenshots enforced by `pnpm lint:mobile-ui`

  `*.png` is ignored, so a screenshot can only arrive through `git add -f`. The
  lint stops that too.
- **Local suites write screenshots outside the checkout**, to
  `~/.nessie/testing/<suite>/…` unless an environment variable names another
  folder. Removing a worktree deletes everything inside it (see
  [local state](local-state.md)).
- **Every pull request embeds its screenshots in its description.**
  - A change to what a person sees embeds Before and After side by side, as
    [Layout](#layout) describes: one row per selected significant page or state and
    device.
  - A pull request that changes nothing visible says so in one line. It does
    not attach unrelated pictures.
- **Text links to evidence are not a substitute.** A reviewer reads the picture
  in the description.

## How: `gh … --attach`

`gh pr create`, `gh pr edit`, `gh pr comment` and `gh issue create` take
`--attach <file>`. The CLI uploads the file to GitHub's attachment storage, not
the repository. Wherever the body references the same path, as
`![alt](./before.png)`, it rewrites that reference to
`https://github.com/user-attachments/assets/<id>`. An attached file the body
does not reference is appended to the end. Maxis runs gh 2.102.0, which has
it; check `gh pr create --help` before relying on another install.

```bash
# from the folder holding the images, with a body that references them
gh pr create --title "…" --body-file pr-body.md \
  --attach ./before-people-1280.png --attach ./after-people-1280.png \
  --attach ./before-people-390.png  --attach ./after-people-390.png
```

To add or replace screenshots on an open pull request, edit its body the same
way:

```bash
gh pr edit 1234 --body-file pr-body.md --attach ./before-people-1280.png …
```

Without a body flag, `gh pr edit --attach` keeps the existing body and appends
the attachments.

- **Paths must match exactly.** `--attach ./before.png` rewrites only
  `](./before.png)`. Run the command from the folder the paths are relative to.
- **Alt text** comes from the Markdown reference, or from `--attach
  './file.png#Alt text'` when the body does not reference the file. Name the
  page, state and width, as in "Before: People · 390 px".
- **Use Markdown image syntax** (`![alt](./file.png)`). An HTML `<img>` is not
  rewritten.
- **50 files per command.** For more, run `gh pr edit` again with the next
  batch of files and a body that references them.
- **Partial failure:** if some uploads fail, the pull request is still created
  or edited with the rest. The command exits non-zero, so check its status.
- **Visibility follows the repository.** In this private repository an
  attachment answers 404 to anyone signed out and 200 to members. The images
  are not public.

Check the result after posting:

```bash
gh pr view 1234 --json body --jq .body | grep -c 'user-attachments/assets'   # one per image line
gh pr view 1234 --json body --jq .body | grep -c '](\./'                     # 0: nothing left local
```

## Layout

The description's screenshot section is a two-column table, Before on the left
and After on the right. It has one row per changed page or state and device,
with each cell labelled. Select representative significant changes, not every
variation. Capture the base revision and the change with the same
page, state, theme and viewport. Cover desktop and phone where the screen
supports both. A new page with no earlier equivalent says so in the Before
cell.

```markdown
| Before | After |
| --- | --- |
| **People · 1280 px**<br>![Before: Loading people line](./before-people-1280.png) | **People · 1280 px**<br>![After: one placeholder](./after-people-1280.png) |
| **People · 390 px**<br>![Before: Loading people line](./before-people-390.png) | **People · 390 px**<br>![After: one placeholder](./after-people-390.png) |
```

Pull request #1619 was the first to use this, with 24 attachments.
