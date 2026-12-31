# Conversation files

A conversation's **Files** tab lists every file sent in it, by people and by
agents, as a grid of tiles. This is where its checks are. The read and its
access rules are in [file storage](../standards/file-storage.md#saving-a-chat-file-to-docs-conversation-files--outbound-email).

## Where Files opens

- Above the messages or from **Details**, choose **Files**. Both open the same
  tab. A named conversation keeps its thread ID. A shared link ending in
  `/channels/:channelId/files` opens the channel's Files tab as well.
- The list includes attachments from every readable conversation in that
  channel and its replies. For an agent DM this includes other conversations
  with the same agent. A file here establishes that it was sent.
- In a named conversation, **All chats** is the default. **This chat** requests
  only the current thread. A web link with `?tab=files&files-view=thread`
  opens the same selection on iOS and Android. A room link with no thread
  has no such choice.
- The newest files come first. In the web grid each tile has at least 9.5 rem
  when space allows, with two columns on a 390 px phone. The name takes up to
  two lines. The sender, conversation and message date distinguish duplicates.
  On older responses, use the file date and omit unavailable source details.
- Open a tile to [preview the file](attachment-viewer.md). **Go to message**
  opens the source conversation, or its reply thread with the message selected.
  Back should restore the same Files tab, filter and page. On web the original
  tile regains focus and scrolls into view. A page has up to 100 files. Previous remains available after a failed forward read.
- **Save to Docs** makes a copy. Check the destination folder's audience
  before saving. **Open saved copy** uses the address returned by the save.
- An agent's documents link opens the readable space returned by its documents
  request. This can be the parent agent's space. Someone without Admin can
  still read a permitted folder. A refusal, pending read or built-in agent
  offers no folder link. For a room with several agents, choose one in
  **Details → Members**.

## Checks

In the `assistant` scene, preview `whiteboard-sketch.png` and choose **Save to Docs**.
Expand **My Documents**, select **Conversation notes**, then cancel. The preview stays open.
Reopen the picker and press **Save here**. The fixture holds the copy in memory and the
viewer offers **Open saved copy**. Open it and check the address against the
saved page. This works even though the assistant has no documents link.

On web, iOS and Android, open two same-named files from separate conversations.
Check the sender, source conversation and date in the list and preview. Follow
a reply to its original message. Repeat from a named conversation, then open
the agent's documents without Admin access. Descend into a folder and a file.
Use Back in the app one level at a time, finishing on the original Files tab.
On **This chat**, revoke access to the folder between loading the list and
following the link. Check both a stale directory entry and a missing one.
A refusal (403, 404 or 410) shows that the folder is unavailable. Use the
in-app Back button. The chat filter and attachments remain, and the agent
folder link is gone. Restore access and reload to see the link again.
Repeat with a temporary outage (503). Retry opens the folder when service
resumes, and Back returns to the same list with its link intact.

With Admin disabled, open the bell and choose **Show all** if the bell opens a
preview. Follow a sharing alert to a document the recipient can read but whose
parent they cannot list. Check that no request lists that folder. Back returns
to Alerts and then to the same screen that opened the bell. A direct link to
Alerts returns to Channels. Both `?unread=true` and `?unread=1` should request
only unread alerts. The Admin section stays unavailable.

Run each from the repository root. None of the browser suites runs in CI.

In the conversation-files fixture, `?scenario=named` mixes two chats with
115 files each. On page two, choose This chat. The first page should have
100 matches and the second 15. Switch to All chats to restart on page one.
Follow the last file on page three to its message and return to its tile.
Open the page-three web address on iOS and Android. The first read should
use the same cursor, then Load more should advance from the server response.
Choose **Show newest files** or switch scopes to start from the top. Repeat
with a This chat link. A cursor for another chat must be ignored.

In the conversation-files fixture, `?scenario=page-error` refuses page two
twice. Choose Next, Previous, Next, then Retry. Page two should open, with
page three still available. On iOS and Android, fail the second Files read with
a temporary network error, then retry Load more. It must reuse that cursor
once and keep the first files. Revoke access before the next read. The list
must clear both the first page and the rows added by Load more.
With `?scenario=filtered` the first page contains no visible files but has a
forward cursor. Check on web, iOS and Android that there is a way to continue
and no empty-conversation notice.

| Check | Command | What it proves |
| --- | --- | --- |
| The read | `pnpm exec turbo run test --filter=@nessie/api` with `DATABASE_URL` exported, or `node --test --import tsx test/channel-files.test.ts` in `api/` | Newest first across a room's threads, the forward cursor, an empty room, a damaged cursor, a private room refused to a non-member, another team's room missing, deleted and `system` rows and unsent uploads left out, and a withheld reply's file neither listed nor served by the download route |
| The link and the preview source | `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit test/channel-files-doorway.test.ts` | Which agents get a documents link, that it waits for the documents read, and where a preview's bytes come from |
| The grid | `pnpm --filter @nessie/admin test:e2e:conversation-files` | The real panel over a stubbed transport at 2000, 1280 and 390 px: tiles per row, an image tile and a glyph tile, two-line names, the viewer by pointer and by keyboard, the documents link and its arrival, no link for the Personal Assistant, a channel or a refused read, the empty line, Retry after a failed read, three pages with Previous, and pictures below the fold not fetched |
| The tab in its screen | `NESSIE_FILES_EVIDENCE_DIR=<outside the checkout> pnpm --filter @nessie/admin test:e2e:channel-files` | The real conversation screen at 1280 and 390 px, for a shared channel and the Personal Assistant: the tab reads a full page, draws its tiles, opens a file from the keyboard and stays on Files |

`test:e2e:conversation-files` writes its screenshots to
`NESSIE_CONVERSATION_FILES_EVIDENCE_DIR` (light and dark), named
`<state>-<light|dark>-<width>.png` after an optional
`NESSIE_CONVERSATION_FILES_SHOT_PREFIX`. `--capture-only` takes the same shots
without asserting, for photographing a revision that predates the grid. Its
pictures are drawn on a canvas in the fixture, so no image file is stored and
nothing private is shown.
