export type MockValue = string | number | boolean | null
export type MockState = Record<string, MockValue>
export type MockAction = {
  type: 'navigation' | 'toggle' | 'set_state' | 'open_overlay' | 'close_overlay'
  targetRoute?: string
  targetOverlay?: string
  scope?: string
  stateKey?: string
  value?: MockValue
}
export type MockNode = {
  id: string
  component: string
  /** Rendering intent, supplied by the owning projection, never inferred from row count or values. */
  presentation?: FinanceNodePresentation
  /** Owning projection's explicit dismissal command for the shared compact task footer. */
  taskDismiss?: boolean
  headerAction?: 'create' | 'upload' | 'open' | 'download' | 'edit' | 'save' | 'archive' | 'delete' | 'retry'
  props?: Record<string, unknown>
  children?: MockNode[]
  layout?: { type?: string; columns?: number; gap?: number; separators?: string }
  state?: Record<string, MockValue>
  pane?: { side?: string; state?: { collapsedKey?: string } }
  stateBindings?: Record<string, string>
  visibility?: { condition: { type: string; scope?: string; key?: string; equals?: MockValue } }
  interaction?: MockAction[]
}
export type FinanceNodePresentation =
  | { kind: 'facts'; label: string; value: string; numericRows?: number[] }
  | { kind: 'table'; numericColumns?: string[]; stack?: boolean; rowKey?: string; controlColumn?: string
      rowActions?: Record<string, { id: string; actions: MockAction[] }> }
  | { kind: 'calendar' }
  | { kind: 'record'; numericValue?: boolean; table?: boolean; identity?: { label: string; initials: string } }
  | { kind: 'comparison' }
  | { kind: 'empty' }
  | { kind: 'toolbar' }
export type MockScreen = {
  id: string
  content: MockNode[]
  context: MockNode[]
  overlays: { id: string; content: MockNode[] }[]
}
export type MockRuntime = {
  screenId?: string
  /** Retained inert backgrounds keep distinct label/help/error IDs from the active screen. */
  fieldIdPrefix?: string
  state: MockState
  fields: Record<string, string>
  fieldErrors?: Record<string, string | FinanceFieldIssue>
  act: (actions: MockAction[], nodeId?: string) => void
  labels?: Record<string, string>
  compactControls?: boolean
  field: (id: string, value: string) => void
  files?: (id: string, files: File[]) => void
  navigate: (route: string) => void
}
/** Multiple choices may describe one group error, announced once by its first visible control. */
export type FinanceFieldIssue = { key: string; group: string; render: boolean }

export const mockText = (value: unknown): string => value == null ? '' : String(value)

export const boundProps = (node: MockNode, state: MockState): Record<string, unknown> => {
  const props = { ...node.props }
  for (const [key, template] of Object.entries(node.stateBindings ?? {})) {
    const reference = /^\{\{appState\.([^}]+)\}\}$/.exec(template)
    props[key] = reference ? state[reference[1]!]
      : template.replace(/\{\{appState\.([^}]+)\}\}/g, (_, name: string) => mockText(state[name]))
  }
  return props
}

export const visibleNode = (node: MockNode, state: MockState): boolean => {
  if (node.pane?.state?.collapsedKey && state[node.pane.state.collapsedKey] === true) return false
  const condition = node.visibility?.condition
  if (!condition) return true
  if (condition.type !== 'state_equals') throw new Error(`Unsupported Finance condition ${condition.type}`)
  return state[condition.key ?? ''] === condition.equals
}

/** Header containers retain the same conditions as controls in the page body. */
export const visibleHeaderControls = (nodes: MockNode[], state: MockState): MockNode[] =>
  nodes.flatMap(node => !visibleNode(node, state) ? [] : node.component === 'button'
    ? [{ ...node, props: boundProps(node, state) }] : visibleHeaderControls(node.children ?? [], state))
