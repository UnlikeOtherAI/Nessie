# Nessie interface catalogue

Edit a screen in [screens](screens), run `node interface/compile.mjs`, and commit the generated Swift and TypeScript with the JSON. The navigation lint gate checks the web, Swift and Android outputs. The catalogue ships with the clients. Changing a menu layout requires no API change or per-request screen generation.

## From a menu to a native control

The section switcher starts with the selected team's entitled, ordered destinations, including pinned projects. Each destination supplies an ID, section, localized title and path. Web adds its icon, active state and navigation history. The installed shell checks the destination against its supported routes before drawing a tab.

Channels, Projects, Clients, Finance, Dev, Admin, Settings and the Documents tree all build a `SidebarMenuModel`. Their existing controllers own team reads, access, loading, pagination and saved expansion. The shared web menu binds each mounted row and group to catalogue components. Opening an asynchronous branch mounts its existing data adapter. Its new entries then enter the same column model.

On iPhone, iPad and Android the app core builds the same `MenuColumn` from its own controllers and hands it to the native list ([the native stack](../docs/navigation/native-stack.md)). The desktop app, and phones installed before the app core, take it from the admin page: the page publishes the JSON after the shell issues a document challenge, and the document epoch, owner and revision identify the live presentation. Selecting, expanding, retrying, starring, opening row or header `MenuAction` submenus (`MenuCommand.items`), invoking long-press `MenuEntry.context` actions, and moving a row dispatch back to the current mounted control after the renderer acknowledges the revision. An editor or web overlay takes over its region until dismissed. Native rows can use different gestures and typography. The menu model contains no closures, session credentials or server queries.

JSON alone cannot run a client. The phone apps' core supplies the rest: team admission, reads, actions and navigation. A new client on another platform would need the same, with the catalogue renderers and its own editors. Reloading an admin bundle does not retire an in-flight action by itself. The mounted owner, revision and team generation do that.

The iPhone draws those section menus, its conversations and every other screen in one system navigation controller ([the native stack](../docs/navigation/native-stack.md)). An iPad draws the sections and the section menu in a column of their own beside that controller. Android draws the same screens in Compose. The app core owns the route, its history and its Back target. Returning to a stacked conversation uses the existing view, so its scroll and draft state survive Back. Menu rows use the web touch layout’s 38-point minimum and grow with Dynamic Type.

Headings keep their translated catalogue labels for accessibility. Each renderer uppercases the visible group heading and preserves the casing of project, channel and person names. The native shell reads the navigation and work-surface palettes separately so a theme can put dark menus beside a light conversation. Folder and channel marks use the surrounding ink. Uploaded images and emoji keep their artwork.

## A screen implementation

[unread-message.json](screens/unread-message.json) binds title, preview, timestamp and unread badge to fields and declares an open-conversation action. Each client builds the model from the viewer's unread response. The preview for a deleted or restricted message comes from the relevant translated placeholder. The row renders a catalogue title, preview and the configured accessories. The caller binds the authorized message destination when building the row. The agent conversation list uses the same component catalogue for its title, latest preview and unread count. The conversation screen declares positions for tabs, transcript and composer. Text editing, selecting attachments, audio capture, streaming and cancellation still belong to the feature implementation.

## Chat cards

The transcript already has its own A2UI protocol. The API projects a message for the viewer before creating its surface. The envelope anchors the surface to the message and thread. The shared schema checks the graph and intersects its requested component order with the typed metadata. The existing web dispatcher decides whether a product card augments or replaces prose. Projected receipts have narrower actions. [Chat catalogue and presenter inventory](../docs/research/nessie-chat-a2ui.md) · [Message components](../packages/schemas/src/chat-surface.ts) · [Web dispatcher](../admin/src/components/features/channels/ChatMessageSurface.tsx)

| Catalogue | Renderer and action ownership |
| --- | --- |
| A2UI Basic v1.0 integration result | Nessie accepts Column, Row, Card, Text and Divider, up to four distinct surfaces of 64 nodes each. The SwiftUI adapter validates the tree and literal or bound text before invoking the pinned official renderer. Web keeps the existing integration presenter, which also handles Nessie's authorized legacy link actions. |
| Nessie chat v1 | Approval, permissions, run controls, workflow nodes, dashboards and other product components depend on Nessie endpoints and the viewer's permissions. The phone apps draw these cards natively. |
| Nessie agent card v1 | The message holds a card reference. The presenter reads the current card and audience and submits through the card endpoint. Form validation, human decisions, secret capture and browser sign-in belong to the corresponding presenter and server. |

Both the upstream React SDK and SwiftUI SDK implement the Basic catalogue. A successful Basic render proves protocol compatibility for that subset. Product component names alone cannot supply Nessie's permission, mutation or receipt behavior. [Official SDK matrix](https://a2ui.org/concepts/sdks/) · [Pinned Swift implementation](https://github.com/a2ui-project/a2ui/tree/0c08d86cc0437474d860533096a1fe127f133e71/swift) · [Nessie's accepted Basic subset](../packages/schemas/src/basic-chat-surface.ts)

## Agent access

The web menu registers a read-only semantic inspection with the admin's existing site-agent registry. It reports the currently visible public menu entries. Existing page tools perform normal actions through mounted controls. Their owner, visibility and privacy checks remain part of execution. While a desktop shell presents a native menu, the web menu leaves the agent registry and keyboard focus order.

UI SDK can expose registered components through `snapshot`, `query` and `act` when a browser supports WebMCP. Its action hook can decline individual steps, and querying closed controls can open them. Registering a second application-wide action tool would require duplicating Nessie's route, privacy and human-only rules. The demo uses the existing registry. A future UI SDK primitive can supply a component adapter there. [UI SDK WebMCP](https://ui-sdk.dev/docs/agents/connect-an-agent/webmcp) · [Nessie page tools](../docs/testing/t3-catalog-webmcp.md)

## Run the demo

Start the fixture with `pnpm --filter @nessie/admin dev:interface-demo`. Open its loopback URL in a separate browser profile. Use `NAV_E2E_ADMIN_PORT` to choose a separate port if the local admin is running. The fixture supplies a synthetic team with access to Finance and Dev.

On a Mac with Xcode, `pnpm --filter @nessie/mobile test:ios-chat` checks the Channels menu, transcript formatting, draft recovery, card decisions and which links open in the native conversation. It also type-checks the approval and research controls against the simulator SDK.

In the Product team, open Channels and check the local AI status for CTO (online) and Designer (offline). Collapse and expand Starred, then open Watercooler. The text “The native A2UI card rendered.” should appear under Project update on the first visit. Answer “Publish the meeting notes?”, return to Channels with Back, and reopen Watercooler. The card should show the decision you made. Switching to Billing should hide Product’s approval. Restarting the demo returns the approval to pending.

The same Product team can also write. In Watercooler, send a message and it appears after the project update when the room is read again. A retry of the same send keeps one copy, and a reply sent under Project update raises that message’s reply count. In the CTO’s first conversation, type a goal, open the composer’s + sheet and choose Set goal. Only an agent conversation accepts it: Watercooler has no agent, so its + sheet offers no Set goal and the API would answer `GOAL_INTENT_UNAVAILABLE`. In either room, open the + sheet, choose Research with DeepWater, enter a question, and tap Plan with DeepWater. The phone opens `/channels/<channel>?research=<run id>` with the planner’s plan already agreed; Start launches that run, and reopening the link shows it running. The demo settles the planner and the launch inside the request, and it does not post the research card the worker would add to the thread. Billing sees none of this: sends answer 404, DeepWater is off, and Product’s runs are not found. A restart clears every message and run.

In the Product team, open General. Its `FutureWidget` card should appear as an ordinary message that reads “The demo delivery moved from Thursday to Friday. No action is needed.” Open the same conversation on the web to check the same message, `00000001-0000-4000-8000-000000000401`. The loopback server uses scripted summaries in English and Czech. Choose German to check the notice shown when the fixture returns no summary. Switch to Billing and verify that the Product message is absent.

`pnpm --filter @nessie/admin test:native-chat-demo` checks those routes over a loopback socket and needs only Node, so it runs on any worker. The payloads were parsed with the API’s own schemas for the message record, the message request and the DeepWater brief, run, list, reply and start. The fixture does not stand in for the realtime stream, attachment uploads, mention invitations or the credential refusal.

Run `pnpm --filter @nessie/admin test:e2e:interface-menus` to check all eight menu families, stale native commands, keyboard focus and inspection through the page tools. The Clients case changes mailbox order through both control paths and checks the saved order after reload.

## Channels controls

A Channels controller publishes a `ChannelPanel` with a layout and a list of typed controls. This is the web side of the bridge, for the desktop app and for phones installed before the app core. The current phone apps draw these controls natively and take nothing from a page. Collapsed `<TabBar>` selectors on Settings, Admin, Project and Board routes publish the same native `picker` control outside web popovers. It supplies the same labels, disabled states and callbacks used on the web. Only controls visible in the foreground, in the selected team and in the viewport can publish. The native renderer acknowledges the current revision before the web control gives up accessibility focus. A tap uses the controller's existing action. Leaving the page, changing teams or opening a covering dialog retires the control.

The conversation picker uses the sections offered by that room or agent. Details, membership, notification and response switches, automations, webhooks, file tiles and dashboard metrics use the same mechanism. Text editors, the live browser, chart editing, secret fields and product card confirmations run in their existing presenters. File tiles use an in-memory thumbnail of a file the page has already loaded.

Open Watercooler, tap Messages and select Automations. Open Members, choose Notifications from the Details picker, and mute the room. The same switch restores notifications. Run `pnpm --filter @nessie/admin test:e2e:channel-interface` for the selection and mutation checks.

The iOS and Android team pickers use the same ordered rows, invitation labels, account details and actions as the web popover. The picker opens over the current screen. Android Back or a drag on the sheet handle returns to that screen. A row selection goes to the app core, which checks the current directory and performs the team switch or invitation action.

The Android chat uses the same translated copy as iOS. Its build reads `mobile/modules/nessie-chat/ios/NativeChat.xcstrings` (`android/page-copy.gradle`), including reply plurals, so there is no second file to update.

## Team Finance

The desktop and phone Finance pages consume the same catalogue models. A table carries its column order, numeric alignment, stable row IDs and formatted cells. A form carries field values, record choices, validation errors, available actions and the text needed to review a change. Summary groups carry currency-specific amounts and their reporting period. Amounts cross the API as decimal strings with an explicit currency.

The web, app core and Swift definitions are generated from the Finance entries in `interface/screens/`. A platform adapter binds a row or action ID to the existing navigation and command. It checks the current team and grant when the person acts. Actor credentials, file bytes, database access and mutation callbacks stay in the owning adapter.
