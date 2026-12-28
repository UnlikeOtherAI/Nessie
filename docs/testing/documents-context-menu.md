# Documents context menu, Move to and Delete

Every document and folder row in Docs opens the Finder's one context menu on
a right-click, Shift+F10, a long press on touch, or the row's "⋯". That holds
in the Documents tree, in a project's Docs rows inside the Projects menu, in
the Columns and List views, and on an agent's documents row in the tree. Open
on a top-level folder (My Documents, a project, an agent, a space) opens it as
pressing its row does. The menu items and their rules are in
[menus and dialogs](../plans/2026-09-16-documents-finder-ui/menus-and-dialogs.md#2-the-menus).

In **Columns** and **List**, right-click My Documents in Browse and press
Shift+F10 on another writable space. Only that space offers Rename and Delete.
Right-click the empty area below the rows and choose **Refresh**. Expect a new
root read and the updated space name without leaving the current folder.
Open Agents and check that an agent home's menu offers **Open agent** and
keeps Rename and Delete out. Repeat in Columns at phone width.

In **Shared with me**, use a direct grant without a readable parent. Check
Share opens the recipient's readout, Version history shows the supplied
version without Restore, and the private home and grant list are never read.
The desktop fixture checks F2 and the revision on a permitted rename. The
phone fixture uses view access. Refuse and retry Remove from Shared with me
in the synthetic fixture only. Check the recipient ID and refreshed count.
In **Latest**, fail the first access lookup, check no grants were requested,
retry and check the named item. **Show in folder** must open its actual parent.

In Tree at 1280 px, open Markdown notes and right-click Rich text notes.
Choose **Version history**. Refuse the current page read and check for Retry
without a comparison or Restore action. Retry must show the rich text draft.
Keep Markdown notes open at its original address throughout, with no linked
ticket request for Rich text notes. Escape returns to the same table.

Keep a personal folder open. In the tree, right-click a different space and
choose **Sharing & settings…**. Check its name, description and access
controls against that space's permissions. The desktop fixture allows writes
to Shared Documents without access administration. Edit its description,
then try **Rename** and F2. Verify the name field gets focus, both PATCHes
address Shared Documents and the original folder stays open after closing.
Grant the fixture writer access administration and reload. Refuse the
people directory, check there is no empty claim and use **Reload people**.
The signed-in member must appear without a PATCH. Refuse Team
visibility and Restrict editing once each. Check the old choices return
on failure, each Retry sends exactly the refused fields to the same space,
and both accepted choices are checked before and after reopening settings.

The shared-document journey also supplies a two-page team directory. Fail
the second read and check **Add a person…** stays disabled. After **Retry
access check**, only the eligible second-page person can be selected. Check
the recipient ID on the synthetic grant and remove it in the same fixture.

In Laundry, open **Sharing & settings** from the folder toolbar. Refuse a
rename after Enter and blur. Check for one PATCH and the proposed name
beside Retry. Hold the retry response while typing another name. The
response and directory update must leave that input intact. The next Enter
uses the accepted revision and the new name must survive reopening.

Use only the synthetic fixture for the space deletion journey. From the tree,
open **Delete** on **Shared Documents**. Cancel must start with focus and
send nothing. Confirm once, check both buttons stay disabled through the
pending request and refuse it. Retry from the same named question. Expect
one DELETE to the space per attempt and no page deletes. Removing a different
space preserves the open document path. Removing the open space returns to
the root in the same view. My Documents, project and agent homes have no
Delete action.

From **Spaces**, choose **New space…**. Private starts selected. With
**Project** selected, the project list must start blank and omit archived
projects. Try Enter before choosing, change visibility away and back, then
choose a different project from the session project. Only that explicit
choice should create the space. If the project read fails, Retry must
restore the choices without selecting one or losing the name.

From **Get Info**, choose **Share**. Check the document title and the controls
for that item's actual home. A personal document opens the person picker.
A project document lists the project's members. On a ticket folder, check
that **Open the ticket this folder belongs to** opens that ticket in its project.

For **Copy link**, the journey uses a simulated clipboard. It rejects the
first write and accepts the second for the same document. Check that only the
accepted write produces a success message and that the address names the
document and its space.

**Move to…** opens the shared folder picker, drawn as the Documents menu draws
its tree: My Documents, then Projects, Agents and Spaces under their headings,
with the menu's pictures and names and folders that open and close. One root
is open at a time. The current folder starts open, is marked "(current)" and
cannot be chosen. A chat file's Save to Docs uses the same picker.

**Delete** asks once for one document or file, an empty folder, or a folder
holding one item. A folder holding two or more items, or several items at
once, asks a second time: "Are you really, really sure?", naming that it
deletes everything inside, for everyone. The second Confirm ignores presses
for half a second. A lone folder is counted by a fresh Get Info read that
includes items the viewer cannot see; a failed or capped count asks twice.
The rule and words live in `admin/src/components/features/knowledge/finder/delete-confirmation.ts`
and [menus and dialogs §8](../plans/2026-09-16-documents-finder-ui/menus-and-dialogs.md#8-delete).

## Verification

Run the admin UI tests locally (never in CI):

```sh
node admin/scripts/run-tests.mjs ui admin/test/finder-dialogs.test.ts \
  admin/test/transfer-prompt.test.ts admin/test/confirm-dialog.test.ts
```

They cover when a delete asks twice, every question's words, the Move to
title, and `ConfirmDialog`'s follow-up wait.

Run the local headless journey with `DOCUMENTS_CONTEXT_MENU_EVIDENCE_DIR`
outside the worktree and this worktree's own `NESSIE_API_PORT` and
`NESSIE_ADMIN_PORT`:

```sh
pnpm --filter @nessie/admin test:e2e:documents-context-menu
```

It starts the hot-reload admin over the synthetic document fixtures. At
1280 px (Tree view) and 390 px (Columns view) it right-clicks a document and,
on desktop, an agent row, moves a document through the picker, deletes a
document, an empty folder and a one-item folder with one question each, then
cancels and confirms a two-question folder delete and checks the second
Confirm starts disabled. On desktop it opens the agent row from its menu. A
project run right-clicks a document in the Projects menu and moves it through
a picker showing the Projects section. `DOCUMENTS_CONTEXT_MENU_WIDTH` limits
the run to one width. `test:e2e:documents-bulk` covers the same Move and
Delete owners from the checkbox picker, including the two-question
multi-item delete and its retry. Neither journey exercises the real API or
server authorization.
