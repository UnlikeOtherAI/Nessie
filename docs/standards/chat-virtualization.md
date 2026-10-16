# Chat transcript virtualization

Every growing admin conversation renders through
`components/primitives/VirtualTranscript.tsx`, using the explicitly declared
`@tanstack/react-virtual` dependency. TanStack measures each mounted row and owns
keyed prepend anchoring and streaming growth. The existing history hooks still
own cursor loading, failures, retry and the short-page continuation rule; they
yield size compensation to the virtual transcript. A viewport resize retains the
prior bottom pin, including soft-keyboard changes that leave scrollTop unchanged.

The existing scroll element remains the owner. The transcript finds that owner,
accounts for content before it, and renders only the visible range plus six rows
of overscan. Focused, text-selected, edited, selected-action and reveal-target rows remain
mounted. Tab follows logical message order across an unmounted boundary.
`useMessageJump` asks the owning transcript to mount a loaded target before
applying the existing highlight and navigation behavior. Multiple bounded
transcripts may share a page scroll owner; key lookup visits them in document
order. No history payload, authorization or selected-team boundary changes.

Reader expansion and the choice to keep a message drawn whole live with the
transcript, so scrolling a row out and back does not fold it. Changing the
conversation clears that memory and uses separate measurement keys.

## Surfaces

| Surface and doorway | Shared adapter | Arrival |
| --- | --- | --- |
| Channels, personal/external agent conversations, project chats and dashboard designer | `ChannelMessageFeed` via `ChannelWorkspace` | Latest |
| Reply panels opened from a message | `ChannelMessageFeed` | Latest, reset per root |
| Agent and person info drawer message histories | `ChannelMessageFeed` | Latest |
| Thread inbox conversation cards | `ChannelMessageFeed`, bounded root/recent-reply previews | Keep page position |
| Agent communication history detail | `ChannelMessageFeed` | First, reset per exchange |
| Agent designer and newsletter designer chat panels | `DesignerChat` | Latest |
| Clients SMS/social conversation reader | `CommsTimeline` | Latest |
| Clients sender history, including projected agent replies | `CommsSenderReader` | Latest |
| DeepWater research planner | `BriefConversation` | Latest |
| Mailbox thread reader | `MailConversation` | First |
| Connected-provider email conversation | `ConnectedMailConversationView` | First |

Clients grouping remains presentation metadata. `buildVirtualTimeline` makes one
row per message, including an arbitrarily long same-author run; prepending a
message does not change existing message keys. The designer's local transcript
has no server message id: the local view allocates an opaque key for each append-only slot, retains it
through streaming updates, and resets it when a different draft replaces the
sequence. It does not send a new field to the server.
`AgentMessagePreview` is a compact, bounded content preview rather than a full
transcript. Thought-process timelines are execution logs, outside chat scope.

## Verification

Run `test:chat-virtualization` through Turbo on `@nessie/admin` with
`DATABASE_URL` exported. It covers stable per-message client rows and scroll
ownership, alongside existing message-history contracts. The local-only
`test:ui:chat-virtualization` checks reader memory and existing cursor/anchor
behavior. Neither rendering nor browser suites run in CI.

`pnpm --filter @nessie/admin test:e2e:chat-virtualization` starts this worktree's
Vite server on its resolved fixed port and drives Chromium headlessly at 1280
and 390 px. It checks 2,000-message bounded rendering, pinned and unpinned append,
prepend anchoring, offscreen key reveal, retained focus, Tab traversal, stream
growth, viewport resize, reset and first-message mail arrival. A full-DOM fixture
records comparison mount time; the suite records append time and mounted row
count. `CHAT_VIRTUALIZATION_SCREENSHOT_DIRECTORY` preserves screenshots and
measurements outside the worktree. The fixture uses synthetic content and the
production shared engine; adapter-specific server permissions remain covered by
their existing suites.

## Text search and copying

The product's channel search and message links use message ids and can reveal
loaded rows outside the viewport, fetching older pages through the existing
arrival hook where needed. A message's Copy action reads its full message
content, independent of which other rows are mounted. Rows containing an active
native text selection stay mounted until that selection clears.

The browser's own Find command searches mounted DOM text, so it cannot search
all loaded history in a virtual transcript. Native Select all likewise covers
the mounted portion. Product message search and per-message Copy remain the
supported complete-history and complete-message paths; this change adds no new
controls or search UI.
