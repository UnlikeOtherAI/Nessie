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
| Agent count and child list | [threadSubagents.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/packages/client-runtime/src/state/threadSubagents.ts) and [ThreadAgentsSheet.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/ThreadAgentsSheet.tsx) | [session.ts](src/session.ts), `T3FloatingStatus` and `T3Agents` |
| Type scale and Markdown sizes | [typography.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/typography.ts) and [appearancePreferences.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/appearancePreferences.ts) | `T3Look`, `T3Code` and `T3Markdown` |
| Computer and provider controls | [NewTaskContextPickerScreens.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/features/threads/NewTaskContextPickerScreens.tsx) and [ComposerModelControl.tsx](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/components/ComposerModelControl.tsx) | `T3Computers`, `T3Composer` and [the shared session rows](../../mobile/src/core/navigation/menus/dev-t3.ts) |
| Provider accounts, defaults and model traits | [modelOptions.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/modelOptions.ts) and [providerOptions.ts](https://github.com/pingdotgg/t3code/blob/7920c826ef5f683ea46aedf3f9df51e3c643d0ff/apps/mobile/src/lib/providerOptions.ts) | [models.ts](src/models.ts), [providers.ts](src/providers.ts), `T3Composer` and `T3ModelPicker` |

[SwiftUI](../../mobile/modules/nessie-chat/ios/T3/) and [Compose](../../mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/t3/) ask the same [drawing service](../../mobile/src/core/services/t3-sessions.ts). Each open screen has its own cache. The service asks for the full history and catalogue again if the JavaScript process has lost that screen.

## Reading a turn

1. Keep projected history in the computer's order, including items from a previous thread. Timestamps can tie or arrive late. Sort run metadata by ordinal. A queued follow-up or rolled-back run cannot replace the running reply.
2. T3's `buildThreadFeed` and `deriveThreadFeedPresentation` identify messages, work, handoffs, compactions and final answers. A completed turn initially shows elapsed time and its answer. Opening the time reveals the work. The running clock alone has no disclosure until there is work to unfold.
3. A single call can disclose its own output. Consecutive calls and thoughts can share one summary. For example, two thoughts and a thread read can fold into **Read 1 thread**. Opening that group shows two brain icons followed by the thread read. An agent completion notice stays outside it. A live preview can show the latest nonempty thought while the group is closed.
4. The list of calls scrolls within 256 points. A thoughts-only group uses up to 336 points and shows the prose in full. Opening a call keeps its header in view. A long turn may initially be only a summary. Unfolding fetches its pages by the projected row key, falling back to the source thread and item pair.
5. Tool labels take one line. An expanded retry and a child notification can wrap. Commands and their output open beneath the label. Failed calls retain their error state even while folded.

### Icons and type

The live summary uses the explicit tool icon first, then the tool surface, then the group kind. Individual calls use T3's tool presentation and activity icon. The following are the common iOS symbols. Android maps the same row keys through `T3Glyph`.

| Content | Mark |
| --- | --- |
| Thinking, reasoning | `brain` |
| Command, read, edit | `terminal`, `eye`, `square.and.pencil` |
| Web, browser activity, file or code search | `globe`, `safari`, `magnifyingglass` |
| Mixed work, other tools, computer use | `hammer`, `wrench`, computer |
| T3 tool, pull request, agent | T3 mark, pull request glyph, robot |
| Thread link, separate open button | `bubble.left`, `arrow.up.right` |

iOS uses the system font and Android uses DM Sans, T3’s defaults. At the default system text setting, conversation text and the composer use 16-point text with a 23-point body line. Work labels and the live thought preview use 14/19. Fenced code uses 13/19, and tool output uses 12/16 monospaced text. Markdown headings descend through 21, 19, 17 and 15 points. Android uses scaled text units. The console respects device text scaling.

## Opening another thread

- The agent count opens a list of children, including those hidden in closed turns. It keeps the latest card per scoped child and puts live agents first. Tap an agent, its completion notice or a thread link. For a tool that reads another thread, the label opens output and its arrow opens the thread.
- The hosted form names an environment and escapes each ID. Custom v2 links also name the environment. A v1 link tries its own computer first, then a unique match in the team's list. A new local child may precede the next snapshot. Every destination still goes through the authorised session read.
- **+ → Computers** lists enabled computers that expose sessions. The list uses T3’s new-task picker layout with the name, connection status and a check next to the current computer. Nessie’s session list doesn’t report hardware type, so each computer uses the desktop icon. Pick a computer, then search or tap a session. This opens a separate route and leaves work on the original computer. Back returns to the parent and its draft. A ticket without an independently authorised match keeps the ticket log and its original link.

## Whose favourites appear

The app asks the selected Nessie Computer for its catalogue. The bridge reads T3's `server.getConfig` and projects the providers, model preferences, favourites and project overrides. A catalogue key avoids shipping it again on each poll. The picker uses T3's provider instance and model together, so two accounts offering the same model stay distinct.

A star posts a change to this thread's `/favorites` endpoint. The computer applies `server.updateSettings` with `setModelFavorites`. The phone shows a pending edit, refreshes after the receipt and reverts a failed save. There is no separate Nessie favourites list. On an older computer without the catalogue, the picker only offers the reported models. Changing models within the same account saves immediately. Changing account takes effect with the next message.

## Updating the reference

Run `pnpm --filter @nessie/t3-feed extract <path-to-t3code>` against a clean pinned checkout through Builderella. Review the generated manifest, bundle, translations and declarations together. SwiftUI and Compose already parse Markdown, so the extractor keeps the shared URL grammar and reads a single structured tool link without bundling a second Markdown parser. Review that extraction boundary on every update.

Check the package tests, the mobile drawing service, both native builds and the [installed-app journey](../../docs/testing/dev-native.md#follow-work-and-switch-computers). The native console renders the structured work and messages supplied by the computer. Embedded web apps, HTML widgets and live browser content are outside this renderer.
