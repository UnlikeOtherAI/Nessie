# The native stack

Chapter of [Navigation — how it is done](overview.md), beside
[the native shell contract](native-shell.md). On an iPhone build that advertises
`nativeStack: 1`, one system navigation controller draws every phone screen and
the one bar above them. A native screen and a web page are pushed, popped and
swiped the same way. The page still decides where a route leads.

Status: implemented for the iPhone preview build
(`EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1`). The pull request that introduced it says
what was exercised on a simulator and what was not.
Android, tablets, the large-phone landscape layout and store builds keep the
shell described in [the native shell contract](native-shell.md).

## What changed

Before, an iPhone drew three bars: a SwiftUI one for the Channels home, another
for conversations opened through the page, and a React Native imitation over web
pages. The WebView stayed full-size beneath them, and going from a native list
to a web page hid the native view while the page slid its own layers.

Now `PhoneStackHost` (`mobile/modules/nessie-chat/ios/PhoneStack.swift`) owns a
`UINavigationController` for the whole signed-in phone shell:

| Screen | Drawn by | Bar |
| --- | --- | --- |
| Channels home | SwiftUI (`ChannelsHomeView`) | its own team, history, Focus and account controls |
| A section's list | SwiftUI (`MenuColumnView`), from the page's `MenuColumn` | the page's screen-bar descriptor for that list |
| A conversation | SwiftUI (`NativeChatPage`) | UIKit items set before the push |
| A web page | the live admin document | the page's screen-bar descriptor |

The bar has one appearance for every screen, set on the bar itself. A control
never arrives in one colour and settles in another.

## A web page is a screen

There is one admin document. It is created by the React WebView and lent to the
stack (`WebViewKeeper`, found by the wrapper's `testID`
`nessie-admin-webview`). It shows inside the web screen on top. A web screen
beneath keeps a picture of itself. While a native screen is on top the document
stays where it was, or in the window behind the stack when no web screen is
left, so it never stops running.

Three things follow:

- **The page does not slide.** `PhoneNavigationViewport` runs no transition
  and arms no edge swipe on the stack. `supportsNativeStack()`
  (`admin/src/lib/native-shell.ts`) decides.
- **The page holds its outgoing layer.** Before it shows another layer it
  posts `nessie:stack-change` and waits for `window.__nessieStackCommit(id)`.
  The stack takes the outgoing screen's picture, commits, and runs UIKit's push
  or pop. A shell that never answers is not waited for beyond
  `NATIVE_STACK_COMMIT_TIMEOUT_MS`.
- **A web screen stays covered until it is drawn.** After the swap the page
  posts `nessie:stack-painted`; until then the incoming screen shows the work
  surface's colour, or the picture it kept.

A native conversation pushed over a web page leaves that page mounted and
frozen beneath it (`frozen` on the viewport), so returning to it reloads
nothing.

## Messages

All of them cross the existing WebView bridge. The shell forwards them to the
stack one by one, in the order they came (`chatModule.stackMessage`,
`mobile/src/lib/native-stack.ts`), because a prop only carries the latest value.

| From the page | Carries | The stack |
| --- | --- | --- |
| `nessie:chat-preview { destination }` | `kind` (`menu`, `chat`, `web`), history `key`, `address`, `parent`, `generation` | chooses the presenter and whether this is a return |
| `nessie:stack-change` | `id`, `direction`, `from`, `to` (layer keys) | pictures the outgoing page, commits, pushes or pops |
| `nessie:stack-painted` | the change `id`, or the history `key` | shows the live document in the screen that waited |
| `nessie:stack-state` | `layerKey`, `swipeBack` | names the layer on top; arms or disarms the edge swipe |
| `nessie:screen-bar` | the shared descriptor per layer | draws the bar (`StackBarBuilder`) |
| `nessie:menu-column`, `nessie:channel-panel` | a list or panel and its bounds | draws a section's list, or a control inside its web screen |

The shell resolves a descriptor before the stack sees it: each icon becomes a
system symbol (`SCREEN_BAR_SF_SYMBOLS`, one per `ScreenBarIcon`, checked by the
type) and the existing width rules decide what fits and what folds into More.
Menus are system menus. A press calls `__nessieScreenBarAction(layerKey, id,
itemId?)`; the page keeps every handler.

The stack reports back `{ kind, depth, bar }` for the screen on top. The shell
uses it to tint the tab bar for a list or for a page, and to offer the floating
creation control on the Channels list only.

## Back

- **A native screen** pops natively. A conversation the page's ledger admitted
  also tells the page, as before.
- **A web screen's Back control** is the system's, with the page's own action:
  `__nessieScreenBarBack(layerKey)`. The page may refuse (an unsaved form) or
  go somewhere the stack could not guess; the stack follows what the page says.
- **The edge swipe** on a web screen is armed only when the page reported
  `swipeBack` for that layer: a plain return, or a swipeable stage. The stack
  pops first and then calls `__nessieNativeBack()`. From iOS 26 a swipe from
  anywhere leaves a native screen; a page scrolls sideways itself, so only its
  edge does.

## Opening a conversation

A screen opens with what the previous one already knew. The Channels home
remembers its reads for the team (`ChatSeeds`): a conversation's name, star and
menu are in the bar before the push, and the page draws from that directory
while it reads a fresh one. Messages from the last visit show at once. A room a
list already holds opens without waiting for its address.

The seeds live in memory for one admitted team content generation and are
cleared with it.

## Tabs, dialogs and the cases around them

- Choosing a tab replaces the stack with a short dissolve. Pressing the tab
  the person is on returns the home's own conversations to the list; the page
  returns its own screens.
- A dialog or menu the page opens while a native screen is on top shows over
  that screen, and the bar stops taking presses until it closes.
- Signed out, loading, or between documents the stack shows the page alone,
  without a bar.
- When the view leaves the window the WebView goes back to React's wrapper.

## Checks

- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit "test/native-stack.test.ts"`:
  the hold, the commit, the timeout and the capability.
- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs ui "test/native-stack-viewport.test.ts"`:
  the page holds, swaps and reports on a real stack; a frozen stack keeps its screen.
- `pnpm --filter @nessie/mobile test`: `native-stack.test.ts` covers the bar
  translation, every icon's symbol and the message parsers.
- The Swift side has no unit suite. Build the preview app and follow
  [the interface demo](../../interface/README.md#run-the-demo) on a simulator.
