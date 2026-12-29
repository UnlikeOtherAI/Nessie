# Conversation files

A conversation's **Files** tab lists every file sent in it, by people and by
agents, as a grid of tiles. This is where its checks are. The read and its
access rules are in [file storage](../standards/file-storage.md#a-conversations-files).

## What the tab is

- **Home:** the Files tab of a conversation (`ChannelFilesPanel`), in the tab
  strip above its messages. **Doorway:** the same strip on every channel,
  direct conversation and agent conversation.
- A tile is a button: a square preview and the filename under it, at most two
  lines, with the full name as its title and its accessible name. An image
  draws itself from its thumbnail; any other file draws its family's glyph.
  Pressing a tile opens the shared attachment viewer
  ([received file viewers](attachment-viewer.md)).
- The grid is `repeat(auto-fill, minmax(6.5rem, 1fr))` with an 8 px gap:
  thirteen tiles in a row beside the menus of a 2000 px window, and three on a
  390 px phone. One page is 100 files, the largest the server gives, and the
  pager under the grid shows the current page without estimating a total.
  A failed page still offers Previous if a previous page exists.
- In a conversation with exactly one agent, the top line links to that agent's
  documents (`/admin/agents/:id?tab=documents`) when the agent keeps documents
  and the reader may open them (`agentDocumentsPath`). A built-in agent, the
  Personal Assistant included, keeps none, so its conversation has no link.

## Checks

In the `assistant` scene, preview `whiteboard-sketch.png` and choose **Save to Docs**.
Expand **My Documents**, select **Conversation notes**, then cancel. The preview stays open.
Reopen the picker and press **Save here**. The fixture holds the copy in memory and the
viewer shows **Saved to Docs**. This works even though the assistant has no documents link.

Run each from the repository root. None of the browser suites runs in CI.

In the conversation-files fixture, `?scenario=page-error` refuses page two
twice. Choose Next, Previous, Next, then Retry. Page two should open, with
page three still available. On iOS, fail the second Files read and retry
Load more. It must reuse that cursor once and keep the first files.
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
