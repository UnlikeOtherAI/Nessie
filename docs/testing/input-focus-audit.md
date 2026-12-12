# Input focus: scope and browser checks

## What can be affected

The shared `useModalA11y` hook owns focus for dialogs, blocking dialogs and
sheets through `useOverlay`. Its native focus-recovery correction applies to
every consumer. An ordinary page input or a desktop popover does not install
this trap. A phone menu can use a sheet and therefore shares the same owner.

The source audit at `8f5e57a56c` inspected 3,008 TypeScript/TSX files across
`admin/src`, the shared sign-in surface and the public website. It found 307
files consuming overlay primitives. These counts overlap and include passive
menus and confirmations, not just editable forms:

| Primitive | Source files |
| --- | ---: |
| Dialog | 160 |
| ConfirmDialog | 83 |
| Sheet | 15 |
| Popover | 39 |
| ContextMenu | 24 |
| Direct useOverlay owners, including the shared shells | 12 |

The direct owners include conversation composition, the shared Help rail,
attachment and document viewers, session diagnostics, the browser takeover,
thought-process and document-stream dialogs, team opening and billing
cancellation. Other focus/blur listeners were reviewed for input interference:
they manage scrolling, presence, refresh, draft observation or explicit
editor/menu actions; they do not duplicate the modal's body-focus recovery.

The review found a second issue: the trap omitted native tab stops for
contenteditable message editors, details summaries and iframes. When one was
the final control, wrapping from the first control skipped it; forward Tab
could also wrap before reaching it. The shared selector now includes them,
retains explicit negative-tabindex exclusions and honors inherited native
disabled state. Same-origin frames enter at the appropriate child edge.
WebKit also removes a focused field without reliably emitting focusout. The
panel now observes child removals and uses the same next-frame recovery as
native blur, without moving focus from another active control or overlay.

The token picker also returned focus unconditionally after asynchronous label
creation. That could interrupt typing in another field, and its query reset
could clear a newer search. Create gestures already preserve input focus; the
completion no longer focuses anything and clears only the query it created.

## Local headless journey

Run `pnpm --filter @nessie/admin test:e2e:input-focus` with the worktree's
normal API/admin port pair free. It starts and stops its own Vite server.
Add `--webkit` for WebKit; Chromium is the default. These are local UI checks,
never CI tests. `NESSIE_FOCUS_ARTIFACTS_DIR` selects the evidence directory.
`--boundary-only` narrows to wrapping and restoration; `--before` labels base
captures without relaxing any assertion or converting failures into passes.

At 1280 × 1000 and 390 × 844, the shared-controls fixture opens the real
Dialog and Sheet from a button and checks:

- Native clicking and keyboard entry into text, email, URL, telephone,
  password, search and number fields, including Czech text.
- Multiline entry, native date/time values, select, checkbox and file chooser.
- A portalled people picker, Tiptap Markdown, the message composer and the
  contenteditable message editor.
- Delayed label creation while another field is focused or a newer token
  search has been typed; completion preserves both the caret and newer text.
- Forward/reverse Tab across editable regions, disclosures and a same-origin
  iframe; typing and exiting an opaque sandboxed frame whose document the
  parent cannot read; explicit negative tabindex and disabled fieldsets remain excluded.
- Recovery after disabling/removing the focused control, a blocking editor,
  Escape precedence, and restoration to the opening button.

The same journey uses existing product fixtures for announcement title/body,
model pricing, custom-app address, sprint name, secret key/value and team
name. It also clicks and types in the page Markdown, message-edit and channel
composer controls. The SMS and agent-pairing journeys remain separate checks
for saved/recovered application answers and the existing code-input flows.

This is a complete source ownership review with representative runtime
coverage, not a claim that every overlay consumer was opened. API responses,
files and identities are fixtures. Live submissions, physical mobile
keyboards and native packages are outside this check.
