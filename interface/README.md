# Nessie interface catalogue

Edit a screen in [screens](screens), run `node interface/compile.mjs`, and commit the generated Swift and TypeScript with the JSON. The navigation lint gate checks the web, Swift and Android outputs. The catalogue ships with the clients. Changing a menu layout requires no API change or per-request screen generation.

## From a menu to a native control

The section switcher starts with the selected team's entitled, ordered destinations, including pinned projects. Each destination supplies an ID, section, localized title and path. Web adds its icon, active state and navigation history. The installed shell checks the destination against its supported routes before drawing a tab.

Channels, Projects, Clients, Finance, Dev, Admin, Settings and the Documents tree all build a `SidebarMenuModel`. Their existing controllers own team reads, access, loading, pagination and saved expansion. The shared web menu binds each mounted row and group to catalogue components. Opening an asynchronous branch mounts its existing data adapter. Its new entries then enter the same column model.

In the iPhone and Android phone previews, the on-device admin publishes a JSON `MenuColumn` to the native list after the shell issues a document challenge. The document epoch, owner and revision identify the live presentation. Selecting, expanding, retrying, starring, opening row or header `MenuAction` submenus (`MenuCommand.items`), invoking long-press `MenuEntry.context` actions, and moving a row dispatch back to the current mounted control after the renderer acknowledges the revision. An editor or web overlay takes over its region until dismissed. Where the app draws the list on a screen of its own (the iOS stack and the iPad's column), a dialog of the page opens over it and the rows stay published. A row that leads somewhere names its `address`, so the app can open it from the rows it kept before the page is up. Native rows can use different gestures and typography. The menu model contains no closures, session credentials or server queries.

Both phone columns use the embedded admin as its data and action controller. A standalone Swift, Kotlin or Windows client would implement that controller and the catalogue renderers, including team admission, navigation and platform-specific editors. JSON alone cannot provide those capabilities. Updating the app or reloading an admin bundle also does not retire an in-flight action by itself. The mounted owner, revision and team generation do that.

The iPhone draws those section menus, its conversations and every web page in one system navigation controller, where a web page is a pushed screen like any other ([the native stack](../docs/navigation/native-stack.md)). An iPad draws the sections and the section menu in a column of their own beside that controller. Android uses a Fragment stack for the same section menus and conversations. The web navigation ledger publishes the accepted route, its history key and its Back target. A route grant authorizes requests for the visible conversation. Returning to a stacked conversation binds its new grant to the existing view so its scroll and draft state survive Back. Menu rows use the web touch layout’s 38-point minimum and grow with Dynamic Type.

Headings keep their translated catalogue labels for accessibility. Each renderer uppercases the visible group heading and preserves the casing of project, channel and person names. The native shell reads the navigation and work-surface palettes separately so a theme can put dark menus beside a light conversation. Folder and channel marks use the surrounding ink. Uploaded images and emoji keep their artwork.

## A screen implementation

[unread-message.json](screens/unread-message.json) binds title, preview, timestamp and unread badge to fields and declares an open-conversation action. Each client builds the model from the viewer's unread response. The preview for a deleted or restricted message comes from the relevant translated placeholder. The row renders a catalogue title, preview and the configured accessories. The caller binds the authorized message destination when building the row. The agent conversation list uses the same component catalogue for its title, latest preview and unread count. The conversation screen declares positions for tabs, transcript and composer. Text editing, selecting attachments, audio capture, streaming and cancellation still belong to the feature implementation.

## Chat cards

The transcript already has its own A2UI protocol. The API projects a message for the viewer before creating its surface. The envelope anchors the surface to the message and thread. The shared schema checks the graph and intersects its requested component order with the typed metadata. The existing web dispatcher decides whether a product card augments or replaces prose. Projected receipts have narrower actions. [Chat catalogue and presenter inventory](../docs/research/nessie-chat-a2ui.md) · [Message components](../packages/schemas/src/chat-surface.ts) · [Web dispatcher](../admin/src/components/features/channels/ChatMessageSurface.tsx)

| Catalogue | Renderer and action ownership |
| --- | --- |
| A2UI Basic v1.0 integration result | Nessie accepts Column, Row, Card, Text and Divider, up to four distinct surfaces of 64 nodes each. The SwiftUI adapter validates the tree and literal or bound text before invoking the pinned official renderer. Web keeps the existing integration presenter, which also handles Nessie's authorized legacy link actions. |
| Nessie chat v1 | Approval, permissions, run controls, workflow nodes, dashboards and other product components depend on Nessie endpoints and the viewer's permissions. A native chat with a web-owned card can open its exact message in the existing conversation presenter. |
| Nessie agent card v1 | The message holds a card reference. The presenter reads the current card and audience and submits through the card endpoint. Form validation, human decisions, secret capture and browser sign-in belong to the corresponding presenter and server. |

Both the upstream React SDK and SwiftUI SDK implement the Basic catalogue. A successful Basic render proves protocol compatibility for that subset. Product component names alone cannot supply Nessie's permission, mutation or receipt behavior. [Official SDK matrix](https://a2ui.org/concepts/sdks/) · [Pinned Swift implementation](https://github.com/a2ui-project/a2ui/tree/0c08d86cc0437474d860533096a1fe127f133e71/swift) · [Nessie's accepted Basic subset](../packages/schemas/src/basic-chat-surface.ts)

## Agent access

The web menu registers a read-only semantic inspection with the admin's existing site-agent registry. It reports the currently visible public menu entries. Existing page tools perform normal actions through mounted controls. Their owner, visibility and privacy checks remain part of execution. While a phone presents a native menu, its web menu leaves the agent registry and keyboard focus order. A native screen or sheet suspends page tools until the web page resumes.

UI SDK can expose registered components through `snapshot`, `query` and `act` when a browser supports WebMCP. Its action hook can decline individual steps, and querying closed controls can open them. Registering a second application-wide action tool would require duplicating Nessie's route, privacy and human-only rules. The demo uses the existing registry. A future UI SDK primitive can supply a component adapter there. [UI SDK WebMCP](https://ui-sdk.dev/docs/agents/connect-an-agent/webmcp) · [Nessie page tools](../docs/testing/t3-catalog-webmcp.md)

## Run the demo

Start the fixture with `pnpm --filter @nessie/admin dev:interface-demo`. Open its loopback URL in a separate browser profile, or set `EXPO_PUBLIC_ADMIN_URL` to that URL and `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1` when starting either phone development client. The hosted preview uses the installed https://api.nessie.works origin. A self-hosted build can set `EXPO_PUBLIC_CHAT_API_ORIGIN` to its HTTPS API origin. The web presenter handles a session whose configured API differs from the installed origin. Use `NAV_E2E_ADMIN_PORT` to choose a separate port if the local admin is running. The fixture supplies a synthetic team with access to Finance and Dev.

On a Mac with Xcode, `pnpm --filter @nessie/mobile test:ios-chat` checks the Channels menu, transcript formatting, draft recovery, card decisions and which links open in the native conversation. It also type-checks the approval and research controls against the simulator SDK.

In the Product team, open Channels and check the local AI status for CTO (online) and Designer (offline). Collapse and expand Starred, then open Watercooler. The text “The native A2UI card rendered.” should appear under Project update on the first visit. Answer “Publish the meeting notes?”, return to Channels with Back, and reopen Watercooler. The card should show the decision you made. Switching to Billing should hide Product’s approval. Restarting the demo returns the approval to pending.

The same Product team can also write. In Watercooler, send a message and it appears after the project update when the room is read again. A retry of the same send keeps one copy, and a reply sent under Project update raises that message’s reply count. In the CTO’s first conversation, type a goal, open the composer’s + sheet and choose Set goal. Only an agent conversation accepts it: Watercooler has no agent, so its + sheet offers no Set goal and the API would answer `GOAL_INTENT_UNAVAILABLE`. In either room, open the + sheet, choose Research with DeepWater, enter a question, and tap Plan with DeepWater. The phone opens `/channels/<channel>?research=<run id>` in the web presenter with the planner’s plan already agreed; Start launches that run, and reopening the link shows it running. The demo settles the planner and the launch inside the request, and it does not post the research card the worker would add to the thread. Billing sees none of this: sends answer 404, DeepWater is off, and Product’s runs are not found. A restart clears every message and run.

In the Product team, open General. Its `FutureWidget` card should appear as an ordinary message that reads “The demo delivery moved from Thursday to Friday. No action is needed.” Open the same conversation on the web to check the same message, `00000001-0000-4000-8000-000000000401`. The loopback server uses scripted summaries in English and Czech. Choose German to check the notice shown when the fixture returns no summary. Switch to Billing and verify that the Product message is absent.

`pnpm --filter @nessie/admin test:native-chat-demo` checks those routes over a loopback socket and needs only Node, so it runs on any worker. The payloads were parsed with the API’s own schemas for the message record, the message request and the DeepWater brief, run, list, reply and start. The fixture does not stand in for the realtime stream, attachment uploads, mention invitations or the credential refusal.

Run `pnpm --filter @nessie/admin test:e2e:interface-menus` to check all eight menu families, stale native commands, keyboard focus and inspection through the page tools. The Clients case changes mailbox order through both control paths and checks the saved order after reload.

## Channels controls

A Channels controller publishes a `ChannelPanel` with a layout and a list of typed controls. Collapsed `<TabBar>` selectors on Settings, Admin, Project and Board routes publish the same native `picker` control outside web popovers. It supplies the same labels, disabled states and callbacks used on the web. Only controls visible in the foreground, in the selected team and in the viewport can publish. The native renderer acknowledges the current revision before the web control gives up accessibility focus. A tap uses the controller's existing action. Leaving the page, changing teams or opening a covering dialog retires the control.

The conversation picker uses the sections offered by that room or agent. Details, membership, notification and response switches, automations, webhooks, file tiles and dashboard metrics use the same mechanism. Text editors, the live browser, chart editing, secret fields and product card confirmations run in their existing presenters. File tiles use an in-memory thumbnail of a file the page has already loaded.

Open Watercooler, tap Messages and select Automations. Open Members, choose Notifications from the Details picker, and mute the room. The same switch restores notifications. Run `pnpm --filter @nessie/admin test:e2e:channel-interface` for the selection and mutation checks.

The iOS and Android team pickers use the same ordered rows, invitation labels, account details and actions as the web popover. The shell opens the picker over the current screen. Android Back or a drag on the sheet handle returns to that screen. Each open sheet belongs to one document and team context. A row selection returns to the mounted switcher, which checks the current directory and performs the usual team switch or invitation action. On iOS the sheet opens at the press, whether or not the page is ready, and a row pressed early is held until the switcher can take it.

The Android chat renderer uses the same translated copy as iOS. After editing `mobile/modules/nessie-chat/ios/NativeChat.xcstrings`, run `node interface/compile.mjs` to update the Android strings, including reply plurals.

## Team Finance

The desktop and phone Finance pages consume the same catalogue models. A table carries its column order, numeric alignment, stable row IDs and formatted cells. A form carries field values, record choices, validation errors, available actions and the text needed to review a change. Summary groups carry currency-specific amounts and their reporting period. Amounts cross the API as decimal strings with an explicit currency.

The web, React Native and Swift definitions are generated from the Finance entries in `interface/screens/`. A platform adapter binds a row or action ID to the existing navigation and command. It checks the current team and grant when the person acts. Actor credentials, file bytes, database access and mutation callbacks stay in the owning adapter.
