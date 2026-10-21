# Site agent Finder gestures

The existing `page_click` tool accepts a current observed `ref`, optional
`gesture` (`primary`, `double`, or `context`, default `primary`) and optional
boolean `modifiers` (`shift`, `control`, `meta`). It accepts no coordinates,
selectors, arbitrary events, or scripts. A control's ephemeral `gestures` and
`modifiers` arrays declare which operations its UI owner supports.

The shared Row exposes its actual double-click/context handlers. Finder rows
also expose their existing desktop click-count opening and modifier selection
callbacks. Finder background menus opt into context activation. Other hosts can
declare these same structural capabilities with
`data-nessie-site-agent-gestures="double context"` and
`data-nessie-site-agent-modifiers="shift control meta"`. A background that only
handles context activation adds `data-nessie-site-agent-context-only`.

Double activation dispatches click counts one and two, then `dblclick`, checking
the current document root, visibility, occlusion and cancellation between steps.
A page-epoch change or a different owner under the original click point also
stops the remaining gesture steps even when the original element stays mounted.
A target replaced or covered after the first click stops with `outcome_unknown`.
Context activation dispatches `contextmenu` at an observed visible target point;
a background cannot target a nested row's menu. Declared support is part of the
capability fingerprint. Current selections, names, values, and record refs are
excluded from that fingerprint and from durable procedure memory.

Snapshots include bounded native/ARIA state (`checked`, `indeterminate`,
`selected`, `pressed`, `expanded`) and a selected marker on each disclosed native
select option. They never include text-field or rich-editor draft values.
Inline selection lists are page content; floating listboxes and active business
overlays retain the existing foreground fence.
Captured page `input`/`change` events also retire DOM and native leases, including
uncontrolled checkbox changes that do not alter HTML attributes. Only the SDK's
own explicitly marked setter events can preserve sibling leases in a bounded
multi-field fill. Human events during a pending callback remain independent.

Both host providers prepare a page action through the same presentation owner.
An already closed assistant causes no state update or wait, preserving an
observed business dialog's lease. An open narrow assistant still closes through
its existing UI callback before dispatch; page and overlay retirement checks
remain mandatory. The pilot journey exercises Finish review with Help closed.

Run the manual-only `pnpm --filter @nessie/admin test:e2e:site-agent-gestures`
headlessly with `CHROMIUM_PATH` and `SITE_AGENT_GESTURE_EVIDENCE_DIR` outside the
worktree. It uses actual Finder rows, the selection reducer, menu builder and
shared menu overlay with synthetic owner state at 1280/390. It covers desktop
opening, Ctrl/Cmd/Shift selection, context Rename through the ordinary blur
callback, observable checkbox/tab/select state, and unsupported/private/stale/
disabled/cancelled references. It performs no live API mutation or inference.

The same rendered gate exercises the actual RecipientBar, MentionInput/
MentionSuggestionList and ModelCombobox. Their existing selection callbacks run
from ordinary `onClick`; `onMouseDown` only preserves the input's focus. It
checks a recipient chip, a structured mention, model selection and the Link
subscription doorway. An SDK replacement in MentionInput places its caret at
the end of the supplied draft before asking the normal mention controller for
suggestions.
