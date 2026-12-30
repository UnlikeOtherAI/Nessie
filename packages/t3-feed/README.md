# How the native console follows T3 Code

Open **Dev → Sessions** and choose a thread. The same console opens from a ticket log when the member can also read that thread on the named computer. Nessie owns the header, the navigation stack and the selected team's access checks. T3 supplies the order of work and the model choices.

## Source map

[The manifest](upstream/source.json) records the MIT source revision and every file in the extraction. These are the main comparisons for `7920c826ef5f`.

| Decision | T3 Code | Nessie |
| --- | --- | --- |
| Order, live state, run and tool folds | [threadFeed.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/client-runtime/src/work-log/threadFeed.ts) | [session.ts](src/session.ts) and [rows.ts](src/rows.ts) |
| Tool labels, icons, output and wrap rules | [thread-work-log.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/thread-work-log.tsx) and [itemDetail.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/client-runtime/src/work-log/itemDetail.ts) | [detail.ts](src/detail.ts), `T3WorkRows` and `T3WorkList` |
| Messages and agents | [ThreadFeed.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/ThreadFeed.tsx) and [subagent presentation](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/subagent-card-presentation.ts) | `T3Rows`, `T3Inline`, `T3Markdown` and `T3Agents` |
| Link parsing and candidate order | [threadLinks.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/shared/src/threadLinks.ts) | [threads.ts](src/threads.ts), [paths.ts](src/paths.ts) and `T3Navigation` |
| Resolving scoped and legacy links | [resolveThreadLink](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/state/entities.ts#L157-L177) | [threadLookup](src/threads.ts) |
| Link titles, project icons and wrapping | [useLiveThreadLinkLabels.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/useLiveThreadLinkLabels.ts), [useThreadChipIcons.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/useThreadChipIcons.ts) and [useEnrichedLinkVariants.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/native/useEnrichedLinkVariants.ts) | [the session drawing service](../../mobile/src/core/services/t3-sessions.ts), `T3Navigation` and `T3Inline` |
| Agent count and child list | [threadSubagents.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/client-runtime/src/state/threadSubagents.ts) and [ThreadAgentsSheet.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/ThreadAgentsSheet.tsx) | [session.ts](src/session.ts), `T3FloatingStatus` and `T3Agents` |
| Type scale and Markdown sizes | [typography.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/typography.ts) and [appearancePreferences.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/appearancePreferences.ts) | `T3Look`, `T3Code` and `T3Markdown` |
| Computer and provider controls | [NewTaskContextPickerScreens.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/NewTaskContextPickerScreens.tsx) and [ComposerModelControl.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/components/ComposerModelControl.tsx) | `T3Computers`, `T3Composer` and [the shared session rows](../../mobile/src/core/navigation/menus/dev-t3.ts) |
| Pinned computers | [Connection registry](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/client-runtime/src/connection/registry.ts#L1458-L1477) | [T3Computers on iOS](../../mobile/modules/nessie-chat/ios/T3/T3Computers.swift) and [Android](../../mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/t3/T3Computers.kt) |
| Provider accounts, defaults and model traits | [modelOptions.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/modelOptions.ts) and [providerOptions.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/providerOptions.ts) | [models.ts](src/models.ts), [providers.ts](src/providers.ts), `T3Composer` and `T3ModelPicker` |

[SwiftUI](../../mobile/modules/nessie-chat/ios/T3/) and [Compose](../../mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/t3/) ask the same [drawing service](../../mobile/src/core/services/t3-sessions.ts). Each open screen has its own cache. The service asks for the full history and catalogue again if the JavaScript process has lost that screen.

## Reading a turn

1. Keep projected history in the computer's order, including items from a previous thread. Timestamps can tie or arrive late. Sort run metadata by ordinal. A queued follow-up or rolled-back run cannot replace the running reply.
2. T3's `buildThreadFeed` and `deriveThreadFeedPresentation` identify messages, work, handoffs, compactions and final answers. A completed turn initially shows elapsed time and its answer. Opening the time reveals the work. The running clock alone has no disclosure until there is work to unfold.
3. A single call can disclose its own output. Consecutive calls and thoughts can share one summary. For example, two thoughts and a thread read can fold into **Read 1 thread**. Opening that group shows two brain icons followed by the thread read. An agent completion notice stays outside it. While a live group is closed, T3 condenses the latest nonempty thought into a preview using its 200-character budget. The preview wraps to four lines above the summary. Expanding it reveals the original text. Incoming text updates that same open group.
4. The list of calls scrolls within 256 points. A thoughts-only group uses up to 336 points and shows the prose in full. Opening a call keeps its header in view. A long turn may initially be only a summary. Unfolding fetches its pages by the projected row key, falling back to the source thread and item pair.
5. Tool labels take one line. An expanded retry and a child notification can wrap. Commands and their output open beneath the label. Failed calls retain their error state even while folded.

### Icons and type

A summary tries T3’s explicit tool icon first, then the tool surface, then the group kind. A call uses its tool presentation and activity icon. Reasoning always gets the brain. The native app uses bundled marks and system symbols. Where T3 can load an external site, app or tool-server logo, Nessie keeps the matching activity symbol. The exact lookups live in [Swift](../../mobile/modules/nessie-chat/ios/T3/T3Marks.swift) and [Kotlin](../../mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/t3/T3Marks.kt).

| Work | iOS | Android |
| --- | --- | --- |
| Thinking, reasoning | `brain` | `Brain` |
| Run a command, read, edit | `terminal`, `eye`, `square.and.pencil` | `Terminal`, `Eye`, `SquareAndPencil` |
| Browser activity, web search | `safari` or `globe` | `Globe` |
| Search files or code | `magnifyingglass` | `Magnifyingglass` |
| Code, message | `chevron.left.forwardslash.chevron.right`, `bubble.left` | `ChevronLeftForwardslashChevronRight`, `BubbleLeft` |
| Lock, stop | `lock`, `stop.fill` | `Lock`, `StopFill` |
| Mixed work, other tool, automation | `hammer`, `wrench`, `bolt` | `Hammer`, `WrenchAndScrewdriver`, `BoltCircle` |
| Computer, phone, image | `macwindow`, `iphone`, `photo` | `Desktopcomputer`, `Iphone`, `Photo` |
| T3 tool, pull request, agent | T3, pull request and robot marks | T3, `ArrowTrianglePull`, `Robot` |
| Alert, failure, success | `exclamationmark.triangle`, `xmark`, `checkmark` | `ExclamationmarkCircle`, `Xmark`, `Checkmark` |
| Inline thread link, separate open action | Project mark or `bubble.left.and.bubble.right`, `arrow.up.right` | Project mark or `BubbleLeft`, `ArrowUpRight` |

A 14-point symbol sits in a 21-point slot on a work row at least 28 points high. An 11-point chevron turns as the row opens. The separate 12-point arrow follows the thread without expanding the call. Active work shimmers. A failed call keeps its error colour when folded.

iOS uses the system font and Android uses DM Sans, T3’s defaults. Both follow device text scaling. Sizes below are font size / line height at the default setting, in iOS points and Android scaled pixels.

| Content | Size |
| --- | --- |
| Message and composer | 16 / 23 |
| Tool label and live thought | 14 / 19 |
| Fenced code | 13 / 19, monospaced |
| Tool output | 12 / 16, monospaced |
| Markdown headings H1 through H6 | 21, 19, 17, 15, 15, 15 |

## Opening another thread

- The agent count opens a list of children, including those hidden in closed turns. It keeps the latest card per scoped child and puts live agents first. Tap an agent, its completion notice or a thread link. For a tool that reads another thread, the label opens output and its arrow opens the thread.
- Inline links can wrap with the sentence. The mark stays with the first word. T3’s default thread colour is `#00726e` in light mode and `#009c96` in dark mode. The visible console uses the selected team’s session list to look up titles and project marks for all links together. It revalidates the list every 30 seconds while there are links. A matching ETag lets the server skip sending the list again. No child conversation is loaded for its label. Unlisted threads keep their written label and a speech bubble. The link address and the original message stay unchanged.
- The hosted form names an environment and escapes each ID. Custom v2 links also name the environment. A v1 link tries its own computer first, then a unique match in the team's list. A missing or ambiguous v1 link has no destination. For custom links, T3 checks the written ID before a percent-decoded ID. An explicitly local child may precede the next snapshot. Every destination still goes through the authorised session read.
- **+ → Computers** lists enabled computers that expose sessions. The list uses T3’s new-task picker layout with the name, connection status and a check next to the current computer. Nessie’s session list doesn’t report hardware type, so each computer uses the desktop icon. The arrow shows connection details and when the computer last reported its sessions, if available. **Refresh** requests the latest list from Nessie. Only the computer itself can reconnect to T3.
- T3’s mobile app stores pinned computers in its connection registry. Nessie keeps just the pinned computer IDs on this device, scoped by server, person, organisation and team. Only computers on the current list can appear. **Pinned** comes first, then **Other computers**, each in name order. Without pins there is just one list. Pinning a computer leaves model favourites, thread pins and ticket placement alone.
- Within a computer, sessions follow Nessie’s Sessions order, with active, working, snoozed, settled and archived sessions in turn. Search matches the title, hint or status. Opening another session leaves work on the original computer. Back returns to the parent and its draft. A ticket without an independently authorised match keeps the ticket log and its original link.

## Whose favourites appear

The app asks the selected Nessie Computer for its catalogue. In the Computer’s `src/t3-local-bridge.ts`, `server.getConfig` supplies the providers, model preferences, favourites and project overrides. A catalogue key avoids sending them again on each poll. The phone never reads settings files or holds a separate favourites list.

| When you … | What the picker does |
| --- | --- |
| Open the model button | Show Favourites when it contains visible models. Otherwise use the current account or the first provider. Keep a tab you picked while the catalogue refreshes if the tab still exists. |
| Browse an account | Show an account’s initials beside a shared provider logo. The model button announces the selected account, model and options. Apply project and provider settings. Keep the current model and starred older models visible. Fold other legacy models and open the backend that contains the current model. |
| Search | Use [T3’s ranking](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/client-runtime/src/modelSearch.ts) across accounts. It recognises exact names, short names and slugs, prefers direct matches to fuzzy ones and gives favourites a boost. |
| Star a model | Identify the provider **instance** and model together. A star on one account leaves a second account offering the same model alone. Resolve aliases to the canonical model. Removing the star clears any saved aliases on that account too. |
| Pick a different model | Save a change within the same account immediately. Hold an account change until the next message. Show the reasoning and runtime choices the selected provider supports. |
| Open an older computer | Use the models it reports. Without a catalogue the picker omits stars and the phone sends no model options. |

A star posts to the session’s `/favorites` endpoint. The Computer calls `server.updateSettings` with `setModelFavorites` and invalidates its cached catalogue. The phone marks the edit as pending, refreshes after the receipt and reverts a failed save. [T3’s picker rules](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/thread-settings-sheet-state.ts), [the feed tests](tests/session.test.ts) and [the phone tests](../../mobile/src/core/t3-sessions.test.ts) cover visibility, account identity and changes between computers.

## Updating the reference

Run `pnpm --filter @nessie/t3-feed extract <path-to-t3code>` against a clean pinned checkout through Builderella. Review the generated manifest, bundle, translations and declarations together. SwiftUI and Compose already parse Markdown, so the extractor keeps the shared URL grammar and reads a single structured tool link without bundling a second Markdown parser. Review that extraction boundary on every update.

Check the package tests, the mobile drawing service, both native builds and the [installed-app journey](../../docs/testing/dev-native.md#follow-work-and-switch-computers). The native console renders the structured work and messages supplied by the computer. Embedded web apps, HTML widgets and live browser content are outside this renderer.
