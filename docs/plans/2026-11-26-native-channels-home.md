# Native Channels home (iPhone)

Status: in progress, 2026-11-26.

## Rule

Once a screen is native, nothing about it runs in the WebView. The Channels tab
on iPhone signs in, reads its data, listens for changes, navigates and draws its
bar natively. No WebView is mounted while it shows. The web shell stays only for
tabs that are not converted yet, and it is created when one of them is opened.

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

Rows are single tap targets: a conversation row opens it, a project row and a
section header open and close (the chevron sits right after the title). Only
Projects and Shared channels keep a ⊕, which opens the web creation flow over
Channels; a conversation it creates is handed back to the native home. Starring
is the star in a conversation's own bar (a person for a DM, an agent for an
agent's room, otherwise the room), stored as a favourite like the web does.

The tab bar's More opens a native sheet with every section, the tab bar's first.
Tap opens a section; dragging reorders them (tiles wobble while one moves), the
tab bar follows, and the order is saved with `PATCH /api/auth/me/navigation-sections`.

## Pieces

1. **Session** (`mobile/modules/nessie-chat/ios/NativeSession.swift`). UOA sign-in
   through `ASWebAuthenticationSession` with PKCE:
   `GET /api/auth/providers/uoa/authorize?codeChallenge&redirectUri&state`, then
   `POST /api/auth/session {providerId:'uoa', code, codeVerifier, redirectUri}`.
   The `nessie_refresh` cookie value is kept in the Keychain and presented as a
   `Cookie` header to `POST /api/auth/refresh`, which rotates it. The access token
   lives in memory only. Requests send `x-nessie-session-client: native-ios`.
   While Channels is active it renews before expiry. A temporary admission failure
   can include a rotated refresh cookie, which the app saves before retrying.
   On launch without a native credential, the presence of a web session cookie
   routes recovery to the regular login page. That page owns account selection
   and refresh. A fresh install opens system sign-in directly. Cancelling system
   sign-in also opens the regular login page. The web shell owns navigation for
   the rest of that launch when it handles recovery.
   The redirect is the app's registered `nessie://auth/callback`.
2. **Data** (`ChannelsHome.swift`). The home reads the same endpoints the web
   menu reads and applies the same rules (sources below).
3. **Live updates**. The home holds its own `/api/events/stream` connection and
   refetches on `message.new`, `message.reply`, `thread.read`, `directory.updated`,
   `agent.updated`, `alert.created`, `alert.read`. It also refetches when the app
   becomes active.
4. **Navigation**. One `NavigationStack` owns the home and every pushed
   conversation (`NativeChatPage` with a `ChatAPI` built from the native session).
5. **Shell**. With the native home enabled, `App.tsx` does not mount the admin
   WebView while the Channels tab shows.

## Data sources (web parity)

All paths are on the API origin. The web derivations cited are the rules to match.

| Menu part | Read | Web rule |
| --- | --- | --- |
| Channel list, unread per room | `GET /api/channels` | `unreadCount` per room; total = sum (`facades/channels/unread-count.ts`) |
| Projects | `GET /api/projects` | project-owned, non-DM channels grouped by `projectId`; sort by `createdAt`; drop starred projects/channels; drop projects emptied by that (`useSidebarTree.ts:22-123`) |
| Shared channels | `GET /api/channels` | `scope === 'standalone'`, not starred |
| Locked rooms | `GET /api/channels/locked` | lock rows under their project, not already listed (`channels-menu/rows.tsx:213`) |
| Project badge | `GET /api/alerts/summary` | channel unreads + `assignedWork.projects[id]` + `knowledge.projects[id]` |
| Threads badge | `GET /api/threads/activity?unread=true` | first page `unreadTotal` |
| Starred | `GET /api/auth/me` (`preferences.starred`) + `GET /api/favorites` | preferences first, then favorites, deduped by `type:id`; resolution in `useVisibleStarredEntries.ts:23-110` |
| People | `GET /api/users` | viewer first; others only with a DM that is current, unread, or active within 14 days (`sidebar-dm-lists.ts:36-155`) |
| Agent DMs | `GET /api/agents?scope=all` | DM channels resolved by `agent.channelIds`, started or starred, not PA, not group (`sidebar-dm-lists.ts:172-245`) |
| Personal Assistant | `GET /api/personal-assistant` | first in Direct messages |
| Group DMs | `GET /api/channels` | `isGroupDm` |
| Presence | `GET /api/presence` | `{state, statusEmoji, statusLabel}` per user |
| Team name and picture | `GET /api/auth/me` | `uoaTeams` entry that is active, else `memberships` (`lib/teams.ts:60`) |
| Focus | `GET /api/auth/me` | `preferences.focusModeEnabled`; write `PATCH /api/auth/me/preferences` |
| History | local | at most 8 recently opened channels, newest first |

Not in the first version: the `tree` navigation style (agent conversations under
agent rows), product-assistant rows, push notifications opening a conversation
while the native home shows, and adding a second account (still a web flow).
Android gets the same layout and controls in its own pass.
