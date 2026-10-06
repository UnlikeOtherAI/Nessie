import type { ScreenBarIcon } from '@nessie/screen-bar'
import type { WorkflowCanvasNodeType } from './types'

/**
 * A step on the canvas is a compact card: an icon tile in its kind's colour,
 * its name, and one line of detail when there is one. The handle sits at mid
 * height on each edge. Sizes are world units — the viewport scales them.
 */
export const CANVAS_NODE_WIDTH = 208
export const CANVAS_NODE_HEIGHT = 56
export const CANVAS_NODE_HANDLE_Y = CANVAS_NODE_HEIGHT / 2

/**
 * A classifier card is a step's card with its paths out listed under it: one
 * row per outcome that continues, each carrying that outcome's connector, and
 * a closing line naming the outcomes that stop.
 */
export const CANVAS_CLASSIFIER_PORT_ROW_HEIGHT = 26
export const CANVAS_CLASSIFIER_STOPS_HEIGHT = 22
export const CANVAS_CLASSIFIER_PADDING_BOTTOM = 8

/** The dot grid's pitch at 1:1; it scales with the zoom so it reads as the floor moving. */
export const CANVAS_GRID_SIZE = 24

/**
 * The gap between steps laid out by the designer itself: a sequence an agent
 * wrote with no canvas positions, or a step added beside the one before it.
 */
export const CANVAS_NODE_GAP_X = 96
export const CANVAS_NODE_GAP_Y = 40

/** Successive additions land this far apart so they never stack exactly. */
export const CANVAS_NODE_INSERT_OFFSET = 28
export const CANVAS_NODE_INSERT_STEPS = 6
export const DEFAULT_WORKFLOW_NAME = 'Untitled workflow'
export const WORKFLOW_DESIGNER_DRAFT_STORAGE_KEY = 'nessie.admin.workflow-designer.draft'

// Each node type maps to one semantic token (accent/info/success/warning/thinking) and
// is tinted onto the canvas's `--surface-inverse` via color-mix so the tile
// stays legible on the light "whiteboard" surface in every theme, including
// dark ones where `--surface-inverse` stays light by design. The icon is the
// library's mark for the kind: the one icon library, not a second drawing.
export const nodeThemes: Record<
  WorkflowCanvasNodeType,
  {
    badgeBackground: string
    border: string
    fill: string
    icon: ScreenBarIcon
    label: string
  }
> = {
  agent: {
    badgeBackground: 'color-mix(in srgb, var(--accent) 14%, var(--surface-inverse))',
    border: 'var(--accent)',
    fill: 'var(--surface-inverse)',
    icon: 'bot',
    label: 'Agent',
  },
  // `--thinking` is a pale tint in the dark themes, where it is drawn on a dark
  // surface. On the whiteboard it is deepened with the ink colour so the tile,
  // the selection outline and the outcome pills stay legible there too.
  classifier: {
    badgeBackground: 'color-mix(in srgb, var(--thinking) 16%, var(--surface-inverse))',
    border: 'color-mix(in srgb, var(--thinking) 68%, var(--ink))',
    fill: 'var(--surface-inverse)',
    icon: 'listTree',
    label: 'Classifier',
  },
  tool: {
    badgeBackground: 'color-mix(in srgb, var(--info) 14%, var(--surface-inverse))',
    border: 'var(--info)',
    fill: 'var(--surface-inverse)',
    icon: 'tools',
    label: 'Tool',
  },
  transform: {
    badgeBackground: 'color-mix(in srgb, var(--success) 14%, var(--surface-inverse))',
    border: 'var(--success)',
    fill: 'var(--surface-inverse)',
    icon: 'arrowRightLeft',
    label: 'Transform',
  },
  trigger: {
    badgeBackground: 'color-mix(in srgb, var(--warning) 16%, var(--surface-inverse))',
    border: 'var(--warning)',
    fill: 'var(--surface-inverse)',
    icon: 'zap',
    label: 'Trigger',
  },
}

// W17: executable STEP TYPES with a registered worker executor — mirrors
// `WORKFLOW_STEP_TYPES` in api/src/services/workflow-validation.ts, which carries the
// same executor-registration rule. Drift fails the same way W12's tool list
// drift does: an authoring surface advertising a capability that can only
// fail at run time.
export const WORKFLOW_EXECUTABLE_STEP_TYPES = new Set([
  'agent',
  'agent_task',
  'classify',
  'environment_launch',
  'message_send',
  'tool',
  'tool_call',
  'transform',
])

export const WORKFLOW_TRIGGER_TYPE_LABELS = {
  event: 'Event trigger',
  interval: 'Interval trigger',
  manual: 'Manual trigger',
  scheduled: 'Scheduled trigger',
  webhook: 'Webhook trigger',
} as const

// W12: the one executable tool list is `WORKFLOW_TOOL_IDS` in
// @nessie/runtime; this mirrors it for the canvas, which cannot import that
// package. `admin/test/workflow-tool-allowlist.test.ts` fails the moment the
// two drift apart, so they are not "agreeing by coincidence".
export const WORKFLOW_TOOL_NODE_IDS = new Set([
  'change_detect',
  'message_send',
  'state_get',
  'state_put',
  'web_fetch',
  'web_search',
])
