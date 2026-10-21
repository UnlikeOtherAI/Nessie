# Site Agent shared readers and layout controls

These current-page WebMCP registrations belong to the existing UI owners. They
add no server API, identity store, direct domain mutation or durable page-data
index. Their generic schemas enter the SDK capability fingerprint; observed
labels, links, image data and temporary references do not become procedures.
Procedural learning still requires the existing privacy review and explicit Save.
Publication binds a digest of the page plus the exact current-page model request's
human/assistant messages and last browser/semantic result. The provider keeps an
immutable in-memory copy beside the observation; Save must supply that exact
context. Jev and the separate anonymizer receive all of it, including private
reader results and human-supplied values. Only the digest, capability version and
approved generic procedure persist. Navigation drops old page results/history;
there is no additional cross-page result accumulator.

The strict publication context is bounded to 20 role-preserved messages, one
nullable closed tool result and 128,000 serialized UTF-8 bytes, with finite JSON
values and bounded depth/node count. Context over that bound cannot admit an
inference observation. If the complete review exceeds Jev's existing finite wire
limit, Save returns `oversized`; it never drops a context tail to obtain approval.
The .99 threshold and separate rewrite/final review remain unchanged.

| Home and doorway | Capability | Existing owner |
| --- | --- | --- |
| Mail and agent mailbox; open an authorized message in the shared reader | `mail_html_read`, `mail_html_open_link` | `EmailHtmlFrame` reads its own sanitized, script-disabled document and activates its ordinary anchors |
| Organization logo, avatar and agent image settings; choose an image to open the shared crop dialog | `image_crop_inspect`, `image_crop_pan` | `CircleImageCropper` uses the same pan clamp as dragging; the ordinary Save button exports the PNG |
| Clients sidebar mailboxes; the existing movable mailbox list | `sidebar_order_inspect`, `sidebar_order_move` | `SidebarMenuReorder` shares the final `arrayMove` and existing preference callback with pointer/keyboard dragging |
| Existing resizable column/sidebar/panel separators | `separator_inspect`, `separator_resize` | One adapter is reused by `ColumnEdgeResizer`, `BrowserColumnResizeHandle`, `ResizableSidebar` and `SidePanelShell`; each retains its own clamp and committed resize callback |

The mail adapter never traverses arbitrary iframes. A parent-generated render
identifier binds it to the exact current sanitized reader document, including
while a replacement `srcDoc` loads. It maps painted text ranges through the
frame's rendered geometry, viewport and ancestor clipping. Hidden, private,
zero-size and clipped content is excluded in both documents. Visible text and
links have bounded windows; `nextOffset` and `nextLinkOffset` continue the same
visible portion. Scrolling the conversation reveals other portions. Sender
content remains untrusted. Remote images retain the existing per-message choice.
Link references retain the observed element and destination, recheck painted
viewport/clipping at activation, expire on another
reader inspection/message/navigation, and use the anchor's normal target behavior.

Crop and separator references expire when their image, size, bounds, busy state
or page changes. Busy crop dialogs expose inspection without panning. A crop pan
edits only the preview. Sidebar references are bounded, current-list-only and
retire on data/order/navigation changes. Previously observed rows may remain
usable after ordinary scrolling, with fresh disabled/private and owner checks.
Disabled rows cannot be moved or targeted. A list without its existing reorder
permission has no reorder registration. Hidden or absent resize separators have
no callable capability; fixed/full-screen layouts retain their existing behavior.
No synthetic keyboard API is used.

Run the manual/local headless journey on the source worktree's free admin port:

```powershell
$env:SITE_AGENT_READER_EVIDENCE_DIR = 'C:\path\outside-worktree\reader-evidence'
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
pnpm.cmd --filter @nessie/admin test:e2e:site-agent-readers
```

The suite starts the existing Vite source server, refuses another checkout's
server and closes it in `finally`. At 1280 and 390 px it drives the actual shared
components through the SDK dispatcher and active overlay roots. It checks painted
mail reading, clipping/privacy/other-frame exclusion, scrolling, link activation
through its real default popup navigation and changed destinations; crop bounds, stale references, busy refusal and a real
512 px PNG save; mailbox order commits and disabled/private/navigation/read-only
refusals; and all four separator owners' units, bounds, commit callbacks, stale
references and unavailable layouts. Screenshots and stage-specific failure
receipts stay outside the worktree. This is controlled component evidence, not
live mailbox/provider, UOA billing or privacy-model classification proof. It never
runs in GitHub Actions.
The email sandbox cannot execute sender or injected child-realm callbacks. Link
verification intercepts only its expected external destination, observes the
ordinary new page and closes it; it does not enable scripts or change popup policy.

## Current functional coverage boundary

The route declarations in `admin/src/router.tsx` and `router-clients-routes.tsx`
were audited with their shared non-native owners. A route being admitted is not
proof that every interaction works. Ordinary list/detail/edit controls use the
same observed DOM dispatcher; workflow, dashboard, Kanban, workbook, editors and
newsletter editing require their separate explicit owners and focused journeys.
The non-native source findings below were recorded before integration of the
parallel gesture/picker/action-reveal work. Those fixes require their own current
rendered checks; this table does not replace the integrated verification record.

| Surface | Source evidence and boundary |
| --- | --- |
| Documents Finder | Shared `FinderRow`/`RowList` context menus, desktop double-open and modifier selection require explicitly declared SDK gestures; ordinary header controls do not replace item actions |
| Pickers | `RecipientBar`, `MentionSuggestionList` and `ModelCombobox` had mouse-down-only selection paths; ordinary `.click()` does not invoke them, so activation must be corrected and verified in those owners |
| Team diagram | `TeamDiagramList` exposes the same nodes/relationships through ordinary details/buttons; no separate graph editing function exists |
| Executor terminal | `ExecutorTerminalScreen` explicitly sets `disableStdin` and `screenReaderMode`; it is a read-only terminal, not an unimplemented input surface |
| Remote Browser panel | `AgentScreenViewer` renders a remote pixel stream. Driving it requires its own controller entitlement, active session, live per-viewer socket/control lease and team-share confirmation. Its HTTP screenshot fallback is explicitly preview-only. Site Agent does not cross that remote-origin/authority boundary or gain CDP through this adapter |
| PDF/image/media attachments | `PdfPreview` renders canvas pixels without a text layer; page/zoom/download buttons are ordinary controls. Image pixels and browser-native audio/video controls are not DOM text/control evidence. File selection remains the SDK's explicit native-file-picker boundary |
| News video | The poster's Play button is ordinary DOM. The resulting cross-origin YouTube frame retains its own playback/control boundary |
| Hover/focus details | `ReactionPills` toggles are ordinary buttons, but reactor names require its hover/focus-visible/long-press tooltip. `styles.css` sets shared message actions to `display:none` until hover, focus-visible or explicit row state. `ChannelMessageRow` reveals them on touch; `CommentThread` also has Enter/Space reveal. SDK has no corresponding observed row/tooltip reveal yet. Hidden Reply/Edit/Delete/Resolve/reaction controls cannot be counted as covered |

This inventory records source-level findings and intended boundaries. Only a
completed rendered journey at the integrated revision establishes runtime parity.
