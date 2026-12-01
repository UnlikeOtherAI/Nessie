# Nessie interface catalogue

Edit a screen in [screens](screens), run `node interface/compile.mjs`, and commit the generated Swift and TypeScript with the JSON. The navigation lint gate checks the web, Swift and Android outputs. The catalogue ships with the clients. Changing a menu layout requires no API change or per-request screen generation.

## From a menu to a native control

The section switcher starts with the selected team's entitled, ordered destinations, including pinned projects. Each destination supplies an ID, section, localized title and path. Web adds its icon, active state and navigation history. The installed shell checks the destination against its supported routes before drawing a tab.

Channels, Projects, Clients, Finance, Dev, Admin, Settings and the Documents tree all build a `SidebarMenuModel`. Their existing controllers own team reads, access, loading, pagination and saved expansion. The shared web menu binds each mounted row and group to catalogue components. Opening an asynchronous branch mounts its existing data adapter. Its new entries then enter the same column model.

In the iPhone and Android phone previews, the on-device admin publishes a JSON `MenuColumn` to the native list after the shell issues a document challenge. The document epoch, owner and revision identify the live presentation. Selecting, expanding, retrying, starring and moving a row dispatch back to the current mounted control after the renderer acknowledges the revision. An editor or web overlay takes over its region until dismissed. Native rows can use different gestures and typography. The menu model contains no closures, session credentials or server queries.

Both phone columns use the embedded admin as its data and action controller. A standalone Swift, Kotlin or Windows client would implement that controller and the catalogue renderers, including team admission, navigation and platform-specific editors. JSON alone cannot provide those capabilities. Updating the app or reloading an admin bundle also does not retire an in-flight action by itself. The mounted owner, revision and team generation do that.

The iPhone uses a SwiftUI navigation stack. Android uses a Fragment stack for those same section menus and conversations. The web navigation ledger publishes the accepted route, its history key and its Back target. A route grant authorizes requests for the visible conversation. Returning to a stacked conversation binds its new grant to the existing view so its scroll and draft state survive Back. Menu rows use the web touch layout’s 38-point minimum and grow with Dynamic Type.

Headings keep their translated catalogue labels for accessibility. Each renderer uppercases the visible group heading and preserves the casing of project, channel and person names. The native shell reads the navigation and work-surface palettes separately so a theme can put dark menus beside a light conversation. Folder and channel marks use the surrounding ink. Uploaded images and emoji keep their artwork.

## Clients on iOS

The installed iOS app advertises `clientsPagesVersion` independently of the chat preview. The existing Clients menu, tab bar, and iPad sidebar open registered pages in the hosted navigation ledger. On iPhone the SwiftUI page occupies the destination. On iPad it occupies the content column beside the sidebar. Connected mail and the team calendar use the same handoff. Finance keeps its own section.

The hosted shell checks the selected team, feature access, billing and introduction state before offering a page. Swift confirms the current destination before taking over. Unsupported routes and failed admission use the hosted page. The installed app chooses the API origin, and leaving the admitted scope retires its credentials. Page actions go through the same navigation history as the web UI.

The [simulator journey](../mobile/test/clients-native/NativeClientsTests.swift) exercises the Clients menu against synthetic team data, including a reply and a failed form read followed by Retry.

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

Start the fixture with `pnpm --filter @nessie/admin dev:interface-demo`. Open its loopback URL in a separate browser profile, or set `EXPO_PUBLIC_ADMIN_URL` to that URL and `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1` when starting either phone development client. The hosted preview uses the installed https://api.nessie.works origin. A self-hosted build can set `EXPO_PUBLIC_CHAT_API_ORIGIN` to its HTTPS API origin. The web presenter handles a session whose configured API differs from the installed origin. Use `NAV_E2E_ADMIN_PORT` to choose a separate port if the local admin is running. The fixture supplies a synthetic team with access to Finance and Dev. Its approval stays pending.

On iPhone, open Channels, collapse and expand Starred, then open Watercooler. The text “The native A2UI card rendered.” should appear under Project update on the first visit. Use Back to return to Channels. Reopen Watercooler and select More → Dev from the bottom bar. The Dev menu should open. Return to Watercooler and choose Open conversation under the second message. The web feed should show Approve and Cancel on “Publish the meeting notes?”.

Run `pnpm --filter @nessie/admin test:e2e:interface-menus` to check all eight menu families, stale native commands, keyboard focus and inspection through the page tools. The Clients case changes mailbox order through both control paths and checks the saved order after reload.

## Channels controls

A Channels controller publishes a `ChannelPanel` with a layout and a list of typed controls. It supplies the same labels, disabled states and callbacks used on the web. Only controls visible in the foreground, in the selected team and in the viewport can publish. The native renderer acknowledges the current revision before the web control gives up accessibility focus. A tap uses the controller's existing action. Leaving the page, changing teams or opening a covering dialog retires the control.

The conversation picker uses the sections offered by that room or agent. Details, membership, notification and response switches, automations, webhooks, file tiles and dashboard metrics use the same mechanism. Text editors, the live browser, chart editing, secret fields and product card confirmations run in their existing presenters. File tiles use an in-memory thumbnail of a file the page has already loaded.

Open Watercooler, tap Messages and select Automations. Open Members, choose Notifications from the Details picker, and mute the room. The same switch restores notifications. Run `pnpm --filter @nessie/admin test:e2e:channel-interface` for the selection and mutation checks.

The iOS and Android team pickers use the same ordered rows, invitation labels, account details and actions as the web popover. The shell opens the picker over the current screen. Android Back or a drag on the sheet handle returns to that screen. Each open sheet belongs to one document and team context. A row selection returns to the mounted switcher, which checks the current directory and performs the usual team switch or invitation action.

The Android chat renderer uses the same translated copy as iOS. After editing `mobile/modules/nessie-chat/ios/NativeChat.xcstrings`, run `node interface/compile.mjs` to update the Android strings, including reply plurals.

## Team Finance

The desktop and phone Finance pages consume the same catalogue models. A table carries its column order, numeric alignment, stable row IDs and formatted cells. A form carries field values, record choices, validation errors, available actions and the text needed to review a change. Summary groups carry currency-specific amounts and their reporting period. Amounts cross the API as decimal strings with an explicit currency.

The web, React Native and Swift definitions are generated from the Finance entries in `interface/screens/`. A platform adapter binds a row or action ID to the existing navigation and command. It checks the current team and grant when the person acts. Actor credentials, file bytes, database access and mutation callbacks stay in the owning adapter. For the example screens and their source inventory, see [Finance demos](../docs/testing/finance-mock.md).
