# Native Channels home (iPhone)

Status: in progress, 2026-11-26.

## Rule

The iPhone Channels menu, conversations and navigation stack are native. One
signed-in admin document stays mounted for the life of the shell. It owns the
account, team selection and access-token renewal for every tab.

## Layout

The home keeps today's layout, drawn as a system `UINavigationBar` (layout "B"):

- Leading: the team switcher button — team tile, team name, chevron. It opens the
  team picker.
- Trailing: History (recent channels), Focus (toggle) and the viewer's avatar
  with presence (account menu).
- Body: the Channels menu list on the lighter list surface.

The toolbar appears with the loaded menu. Opening Channels without a network
connection shows its offline state. Reconnecting retries the home or session read.

A pushed conversation uses the same navigation bar, so nothing is swapped mid-push.
So does a web page: the home, its conversations and every page of the web app
are screens of one system navigation controller
([the native stack](../navigation/native-stack.md)).

Rows are single tap targets: a conversation row opens it, a project row and a
section header open and close (the chevron sits right after the title). Only
Projects and Shared channels keep a ⊕, which opens the web creation flow over
Channels; a conversation it creates is handed back to the native home. The
floating + at the bottom of the Channels menu opens the shared creation menu.
It hides when a conversation or sheet opens. Starring
is the star in a conversation's own bar (a person for a DM, an agent for an
agent's room, otherwise the room), stored as a favourite like the web does.

The tab bar's More opens a native sheet with every section, the tab bar's first.
Tap opens a section; dragging reorders them (tiles wobble while one moves), the
tab bar follows, and the order is saved with `PATCH /api/auth/me/navigation-sections`.

## Pieces

1. **Session**. The authenticated shell admits the home through the existing
   epoch- and team-scoped chat grant. The bearer lives in memory. A team or
   account change retires the home, its pages and its cached menu. A returning
   tab in the same team can reuse the menu while it checks for new messages.
   On cold start, `ChannelsHomeCache.swift` restores the last displayed menu
   entries, bar identity, theme, and tab order (display-only, no credentials or
   mutating actions) so the launch screen fades directly into the native menu
   while the WebView connects and attaches the live grant in place. Sign-out or
   entering `/login` clears the on-device cache immediately.
   On upgrade a web account or existing web account history takes precedence.
   An installation that used only native Channels can transfer its legacy
   Keychain credential once to the API's secure HttpOnly refresh cookie.
2. **Data** (`ChannelsHome.swift`). The home reads the same endpoints the web
   menu reads and applies the same rules (sources below).
3. **Live updates**. The home holds its own `/api/events/stream` connection and
   refetches on `message.new`, `message.reply`, `thread.read`, `directory.updated`,
   `agent.updated`, `alert.created`, `alert.read`. It also refetches when the app
   becomes active.
4. **Navigation**. The phone's `UINavigationController` (`PhoneStackHost`) owns
   the home, every conversation pushed from it (`NativeChatPage` with a
   `ChatAPI` admitted by the same team grant) and every web page above them.
   A conversation opens from what the home already read: its name, star and
   menu are in the bar before the push.
5. **Shell**. Tab selections use the existing document’s navigation ledger.
   Older hosted admin versions continue to draw the available section menu.

## Data sources (web parity)

All paths are on the API origin. The web derivations cited are the rules to match.

| Menu part | Read | Web rule |
| --- | --- | --- |
| Channel list, unread per room | `GET /api/channels` | `unreadCount` per room; total = sum (`facades/channels/unread-count.ts`) |
| Projects | `GET /api/projects` | project-owned, non-DM channels grouped by `projectId`; sort by `createdAt`; drop starred projects/channels; drop projects emptied by that (`useSidebarTree.ts:22-123`) |
| Shared channels | `GET /api/channels` | `scope === 'standalone'`, not starred |
| Archived channels | `GET /api/v1/messaging/channels?includeArchived=true`, only while open | the last section, folded until opened: archived rooms that are not DMs, by name; opening one offers Unarchive (`channels-menu/archived-channels.tsx`) |
| Locked rooms | `GET /api/channels/locked` | lock rows under their project, not already listed (`channels-menu/rows.tsx:213`) |
| Project badge | `GET /api/alerts/summary` | channel unreads + `assignedWork.projects[id]` + `knowledge.projects[id]` |
| Threads badge | `GET /api/threads/activity?unread=true` | first page `unreadTotal` |
| Starred | `GET /api/auth/me` (`preferences.starred`) + `GET /api/favorites` | preferences first, then favorites, deduped by `type:id`; resolution in `useVisibleStarredEntries.ts:23-110` |
| People | `GET /api/users` | viewer first; others only with a DM that is current, unread, or active within 14 days (`sidebar-dm-lists.ts:36-155`) |
| Agent DMs | `GET /api/agents?scope=all` | DM channels resolved by `agent.channelIds`, started or starred, not PA, not group (`sidebar-dm-lists.ts:172-245`) |
| Product assistants | `GET /api/integrations/products` | enabled assistants with a matching conversation appear below the viewer or in Starred |
| Personal Assistant | `GET /api/personal-assistant` | first in Direct messages |
| Group DMs | `GET /api/channels` | `isGroupDm` |
| Presence | `GET /api/presence` | `{state, statusEmoji, statusLabel}` per user; the dot on a person's row is green online, amber away, a quiet ring offline (`UserAvatar` on a touch layout) |
| Agent readiness | `GET /api/agents/:id/availability`, per eligible agent, refreshed in batches while the list is open | only for an agent that runs on a computer (`provider` `local/ollama` or `executor/chatgpt`, or a `localInferenceBindingId`) and for a built-in agent whose answer names a computer; green when that computer answers, red when it does not, a muted mark when the answer is unknown or past `validUntil` (`AgentAvailability.tsx`) |
| Team name and picture | `GET /api/auth/me` | `uoaTeams` entry that is active, else `memberships` (`lib/teams.ts:60`) |
| Focus | `GET /api/auth/me` | `preferences.focusModeEnabled`; write `PATCH /api/auth/me/preferences` |
| History | local | at most 8 recently opened channels, newest first |

Not in the first version: the `tree` navigation style (agent conversations under
agent rows), push notifications opening a conversation
while the native home shows, and adding a second account (still a web flow).
Android gets the same layout and controls in its own pass.

Long-press a row or section with unread messages to mark them read. Eligible rooms and projects also offer Starred actions, and a project row opens its settings. The host check in `mobile/test/channels-home/main.swift` exercises menu composition, presence and action scopes.
