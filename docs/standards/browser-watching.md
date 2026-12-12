# Watching a live browser and taking over

A person can always see what an agent is doing in its browser and step in.
This standard covers the three faces of one live cloud browser, the one line
that says who has control, and the window a browser pops out into.

## One browser, three faces

- **The Browser column** (`AgentScreenPanel`, panel and full screen) is the
  owning surface. Its rail button is the persistent doorway.
- **The miniature** (`BrowserPip`, hosted by `ChatBrowserPip`) is the
  in-context doorway. It stands in the conversation's corner, above the
  composer, while the conversation's agent (or the person's own browser, in
  their conversation with themselves) has a live session and the Browser
  column is not showing it. A crowded column (a reply thread open below the
  `2xl` breakpoint) does not hide it. The conversation's message area
  measures itself through the slot (`.browser-pip-slot`, an inline-size
  container that is never an ancestor of the messages): below 520px the
  miniature steps aside. A single-column layout has no miniature; the
  header's Browser doorway serves it.
- **The pop-out window** (`FloatingBrowser`) is the same browser in a window
  of its own that stays above other windows.

Pressing the miniature's picture opens the Browser column (full screen when
the column is crowded out). Its dot unfolds into three lights:

| Light | Effect |
| --- | --- |
| Hide preview (red) | Hides the miniature for this session only; the browser and the agent carry on. The next browser the agent opens brings it back; the rail button stays the way back meanwhile. Kept per viewer in `localStorage` (`nessie.browserPip`), last 20 sessions. |
| Minimise (amber) | Folds the miniature into a pill in the same corner, which restores it. |
| Pop out (green) | Opens the pop-out window. Drawn only where one can be made. |

The miniature holds no control socket. It reads frames through a watch-only
canvas (`/api/v1/executors/browser-sessions/:id/canvas?watch=1`): one frame per 1.5 s,
no control-claim heartbeat, and every gesture refused with `WATCH_ONLY`. A
preview left in a corner therefore never keeps a person's control alive
after they closed the window they drove it from. Minimised, closed or
playing out, it holds no socket at all.

## Who has control

`browserControlState` derives one answer for every face from the session
read and the face's own claim: `you`, `youElsewhere` (the claim is this
person's but another window holds it), `agent` (a run is using the browser
and nobody has stepped in), `someone` (another person is driving) or
`nobody`. `BrowserControlBar` renders it as one line with one button:

- *Ada has control* — **Take control**, whose hint says Ada waits until the
  person hands back.
- *You have control* — **Hand back to Ada** (**Hand back** for the person's
  own browser), or **Reconnect** when the control connection dropped a
  gesture (nothing is replayed).
- *You have control in another window* — **Take control here**.
- *Someone else has control* — the button waits, disabled.

The server's control lease is unchanged and is what makes the line true:
while a person holds the controls the agent's browser actions are refused,
and Hand back releases the lease so the agent can continue. Take control on
the miniature opens the Browser column in full screen and claims there
(`fullscreenRequest`); the column and the pop-out window claim in place. A
team-session sign-in still asks "shared with the whole team" first; the
pop-out window asks inline, because a dialog would open in the window
behind it.

## The pop-out window

`BrowserFloatProvider` sits in the authenticated shell inside the selected
team, so a popped-out browser stays open while the person moves to another
page, and closes with the team it belongs to.

- **Nessie Desktop** builds a native window with
  `desktop_open_browser_window`: label `browser-<sessionId>`, route
  `/browser-window/:sessionId` on the caller's own origin, the main
  window's frame, always on top, 480×320 at the bottom-right of the working
  area, never smaller than 280×180. Closing it emits
  `nessie://browser-window-closed` so the miniature returns. The shared
  `owned_window` module builds it and document windows alike.
- **Chromium browsers** get the browser's own picture-in-picture window
  (`documentPictureInPicture`). The provider copies the admin stylesheets
  and mirrors the root element's theme attributes into it, then renders the
  same `FloatingBrowser` through a portal.
- Elsewhere — Safari, Firefox, phones — the green light is not drawn. A
  desktop shell that predates the command falls back to picture-in-picture
  or, failing that, to the Browser column.

The window decides how much browser it is from the room it has, through
container queries on `.floating-browser`. Below 440×260 it is the page
alone and a pointer brings up the control line. From 440×260 Back, Forward,
Reload, the address and the control button arrive. From 640×400 the
agent's tabs line up along the top, Kelpie-style, and the control line
gains its words. Rows fold and fade (`grid-template-rows` 0fr→1fr) in both
directions; reduced motion makes every change instant. The chrome takes the
colour of the page it frames: the median of the latest frame's top strip,
sampled at most once every 900 ms and always for the newest frame, with
light or dark ink by luminance. Tabs show the site's initial rather than a
favicon, so the window never contacts the sites the agent visits. Driving
outlines the whole window in the success colour. A person's own browser is
"Your browser" on every face (`useBrowserNames`). A failed Take control or
Continue says so inside the window, because the app's toast would appear in
the window behind it.

## Not covered

The integrated Nessie Browser (embedded Kelpie) and connected Kelpie
browsers send Nessie no picture stream; agent jobs return a screenshot only
when the agent asks for one. They have no miniature or pop-out until Kelpie
streams frames to Nessie. The embedded browser's own native window is the
full Kelpie browser and remains the way to watch it on the same device.

## Verification

- `api/test/browser-cloud-viewer-races.test.ts` (part of the API
  `test:finance-browser` set) covers the watch-only canvas: frames arrive,
  a gesture is refused with `WATCH_ONLY`, no claim is taken.
- Local headless `pnpm --filter @nessie/admin test:e2e:browser-pip` drives
  the fixture in `admin/e2e/browser-pip/`: the lights, minimise and restore,
  close, Take control, a real picture-in-picture pop-out that hides and then
  restores the miniature, the window at three sizes, a recorded resize, and
  take over, tab switching and hand back in both desktop frames. Screenshots
  and the recording go to `BROWSER_PIP_EVIDENCE_DIR` (default
  `.artifacts/browser-pip`). It never runs in CI.
- Desktop Rust unit tests (`cargo test --manifest-path
  desktop/src-tauri/Cargo.toml`) cover the browser window's id checks,
  route, corner placement, frame and capability glob.
