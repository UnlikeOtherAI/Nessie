# Chat transcript virtualization

Every growing admin conversation renders through
`components/primitives/VirtualTranscript.tsx`, using the explicitly declared
`@tanstack/react-virtual` dependency. When windowed, TanStack measures mounted
rows and owns keyed prepend anchoring and streaming growth. The same controller
owns plain-flow anchors, asynchronous growth and follow for short histories. The existing history hooks still
own cursor loading, failures, retry and the short-page continuation rule; they
yield size compensation to the virtual transcript. A viewport resize retains the
prior bottom pin, including soft-keyboard changes that leave scrollTop unchanged.
When loading earlier messages in plain flow, the reader keeps the original
message at the same offset even if a new row is partly visible above it.
Controls such as Show more can appear after the first layout. The reader's
own scroll starts a new anchor, but the scroll event caused by an adjustment
keeps the previous key.
In a windowed history the virtualizer measures the messages. Removing the
Earlier messages control also changes where the list starts, so the transcript
accounts for that separate change while keeping the same reading position.

The existing scroll element remains the owner. The transcript finds that owner,
accounts for content before it, and renders only the visible range plus six rows
of overscan. Focused, text-selected, edited, selected-action and reveal-target rows remain
mounted. Existing overlay ownership retains rows with open portals. Dirty forms
retain their original component and volatile input state, including secrets;
nothing is persisted. Requested or active media playback retains the actual
media element until pause, end, failure or removal. Removed controls and media
release their retention tokens. Tab follows logical message order across an unmounted boundary.
`useMessageJump` asks the owning transcript to mount a loaded target before
applying the existing highlight and navigation behavior. Multiple growing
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
| Thread inbox conversation cards | `ChannelMessageFeed`, static root/recent-reply previews through the same transcript contract | Keep page position |
| Agent communication history detail | `ChannelMessageFeed` | First, reset per exchange |
| Agent designer and newsletter designer chat panels | `DesignerChat` | Latest |
| Clients SMS/social conversation reader | `CommsTimeline` | Latest |
| Clients sender history, including projected agent replies | `CommsSenderReader` | Latest |
| DeepWater research planner | `BriefConversation` | Latest |
| Mailbox thread reader | `MailConversation` | First |
| Connected-provider email conversation | `ConnectedMailConversationView` | First |
| Live channel voice call dialog | `VoiceCallDialog` finalized turns and live partial tail | Latest |

Thread inbox previews are structurally bounded to one root and three recent
replies. They explicitly use the shared transcript's static mode, so each card
does not create two virtualizers or observers. Growing conversations use plain
flow through the same row contract up to 40 renderable rows; above 40, TanStack
windowing is enabled. The component, row keys, memory and retained DOM survive
crossing that threshold in either direction. This avoids measurement observers
for small histories while keeping long histories bounded.

Clients grouping remains presentation metadata. `buildVirtualTimeline` makes one
row per message, including an arbitrarily long same-author run; prepending a
message does not change existing message keys. A channel's first date control
is one bounded prefix, using the same divider as interior dates; TanStack can
therefore anchor its first actual message when same-day history arrives at the
top. Earlier-day prepends move the former leading divider into measured rows;
its collapse state remains owned by the feed and semantic focus follows its
stable date key without scrolling. The designer's local transcript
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
behavior, fixed previews and real mailbox rendering. Neither rendering nor browser suites run in CI.

`pnpm --filter @nessie/admin test:e2e:chat-virtualization` starts this worktree's
Vite server on its resolved fixed port and drives Chromium headlessly at 1280
and 390 px. The shared-engine journey checks 2,000-message bounded rendering,
pinned and unpinned append, prepend anchoring, offscreen key reveal, retained
focus, Tab traversal, stream growth, viewport resize, reset and first-message
mail arrival.

The same journey mounts production channel, designer, planner, clients, sender,
mail, connected-mail, live voice and secret-form adapters with 1,000 messages.
It also covers three cards containing two fixed previews each. Assertions cover
actual message jump/highlight, optimistic messages, portalled reaction/context
menus, reader expansion, dirty secret retention after blur, native mail list
semantics/dividers and Tab traversal beyond the mounted HTML-email boundary.
The mail iframe sandbox, CSP and referrer policy remain unchanged. A held valid
video response exercises requested-start retention, product-started autoplay,
offscreen playback, pause, removal and download failure, including threshold
crossings with the same media node. Exact form, portal and footer node identity,
focus, values and reader position survive 40/41-row transitions. Real mail tests
preserve iframe identity, image choices and anchors through prepend/trim, reset
on a true account/conversation change, and release prepend anchoring when the
reader moves. Explicit mail scopes include owner/account/folder/thread; the
first message is never the conversation identity. TanStack alone compensates
measured growth before a surviving prepend key, including a heading's lead-in;
ordinary resizes compensate only rows fully above the viewport.

Accessibility assertions cover DOM semantics, focus continuity and live-region
ownership. Planner/voice history rows sit outside live regions, while a stable
polite announcer owns newly arriving content. These checks do not verify actual
screen-reader speech output.

The benchmark warms both modes across all counts in one browser context, then
alternates full-DOM and shared rendering for 5, 20, 40, 41 and 2,000 messages, and records React Profiler mount and append render
work over repeated trials. It excludes network and animation-frame settling
from those render-work numbers; it is a local synthetic development fixture,
not a production latency guarantee. The suite also records two-frame append
wall time and mounted row count. Screenshots and measurements default to
`e2e/screenshots/chat-virtualization`; selected durable evidence and results live
in [the implementation review](../reviews/chat-virtualization-20261016/README.md).
Adapter-specific server permissions remain covered by their existing suites.

## Text search and copying

The product's channel search and message links use message ids and can reveal
loaded rows outside the viewport, fetching older pages through the existing
arrival hook where needed. A message's Copy action reads its full message
content, independent of which other rows are mounted. Rows containing an active
native text selection stay mounted until that selection clears.

The browser's own Find command searches mounted DOM text, so it cannot search
all loaded history once windowing is active above 40 rows. Native Select all
likewise covers the mounted portion. Channel message search remains the channel
history discovery path, and per-message Copy reads the complete selected
message. Mail readers do not necessarily offer equivalent full-thread search.
This change adds no new controls or search UI.
