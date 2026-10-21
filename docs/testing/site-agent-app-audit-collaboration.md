# Site agent app audit: collaboration surfaces

## Scope and proof level

This report covers ordinary channels and internal collaboration: threads and replies, channel and direct-message composition, feedback, inbox/unread entry points, alerts, search, and news. It excludes client communications, project knowledge, admin settings, project Kanban, and Agent-owned todos.

The live checks used the signed-in production app on 2026-10-21 in team UnlikeOtherAI, in a separate Chrome audit tab. The browser session was used only for read-only navigation, opening menus/dialogs and cancelling them. No messages, replies, comments, reactions, feedback, announcements, or other records were sent or changed. The observations below are **manual visible UI evidence**. This pass did not inspect or invoke live WebMCP catalog references, so it does not claim catalog or execution proof. Shared DOM tools are the expected WebMCP route; page-specific tools should not be duplicated merely to increase source counts. The root audit will add rendered foreground-root catalog coverage proof separately.

## Covered visible states

| Surface and route | Visible controls/state inspected | Manual result |
| --- | --- | --- |
| Channel conversation, `/channels/<id>` (`#general`, then `#random`) | Favorite, members/details, disabled call, message search, Help and chat, Messages/Files/Automations/Agents sections where present, message composer, voice record, Send; channel details view | Controls and page transitions were reachable by visible UI. `#general` was empty. `#random` had existing messages. No message was changed. Help opens the shared rail on the channel page. |
| Channel details, `/channels/<id>/info` | Channel name/topic/description, public/protected choices, announcement, archive/delete actions | Details route rendered. Destructive and mutating controls were inspected only; none were activated. |
| Thread inbox, `/threads` | Unread-only toggle; thread cards and Open thread; inline “Also send to” targets; Reply to thread editor, voice record and disabled Send; page-size options and Previous/Next | Thread list and inline reply affordances were visible. No reply was sent or unread state changed. Existing message contents are intentionally omitted from this report. |
| Unread messages, `/unread-messages` | Inbox page | Empty state “You are all caught up”; no actionable rows. |
| Alerts popover | Alerts entry point, alert list, disabled Mark all read, Show all | Popover showed eight alert rows. No alert was opened or marked read. |
| Create menu | Message, Ticket, Channel, Project, Agent | Menu opened and options were visible; no creation started. |
| Search mode menu | Search field and mode selector | Full text was selected; Semantic was an available option. No query was entered. |
| New message, `/channels/new` | Recipient field and suggestions, rich message editor, voice recording, disabled Send, Close, Help and chat | Dialog opened with no recipient or draft. Closed without sending. Help control added the shared rail to the accessibility tree, but a screenshot showed the new-message dialog still in front and covering the rail. Closing the dialog revealed the rail. This reachability/layering issue was reported to the shared-overlay owner. |
| Feedback, `/feedback` | Empty feedback list; Send feedback action; compose dialog with required Title and Details, Attach file, disabled Send feedback, Close | Compose dialog was opened and cancelled empty. No issue was submitted. |
| News, `/news` | News dialog, Close, Mute notifications switch, article entry | Dialog displayed an article and a mute switch. The switch was left unchanged; Close returned to the user's settings route. |

## Interaction and navigation notes

- A message-row context menu was opened by right-click. It exposed Copy message and Add emoji reaction; the reaction picker exposed search, skin-tone choices, categories, and emoji choices. The menu was dismissed with Escape; no reaction was applied. Source inspection found the message row declares the existing `context` gesture owner and context-only annotation.
- Channel, thread, reply, and DM editors are rich-text surfaces. The toolbox contract says rich editors must use their existing edit callback for `page_fill`; draft values are omitted from snapshots. This live pass did not submit a draft through WebMCP, so callback execution remains unverified here.
- Browser Back/Forward were disabled in the inspected channel state. Navigation occurred through visible app routes and closing the composer returned to the underlying channel. No browser history manipulation was used.
- No WebMCP reference IDs, catalog invocation traces, or tool execution results were available in this browser-only pass. Treat every row above as manual UI evidence, not API/catalog proof.

## Screenshots

Screenshots were saved outside the worktree under `C:\Users\ondre\Projects\Nessie-artifacts\site-agent-app-audit-20261021\collaboration`:

- `new-message-help-layering.png` — new-message dialog and Help region layering, with a synthetic no-match recipient filter to keep recipient details out of the evidence image.

The layering image records the original issue. The shared-overlay correction
and controlled rendered journeys are recorded in the
[21 October verification report](../reviews/2026-10-21-site-agent-app.md).
