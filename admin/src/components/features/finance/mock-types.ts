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
export type MockScreen = {
  id: string
  content: MockNode[]
  context: MockNode[]
  overlays: { id: string; content: MockNode[] }[]
}
export type MockRuntime = {
  screenId?: string
  state: MockState
  fields: Record<string, string>
  fieldErrors?: Record<string, string>
  act: (actions: MockAction[], nodeId?: string) => void
  labels?: Record<string, string>
  compactControls?: boolean
  field: (id: string, value: string) => void
  files?: (id: string, files: File[]) => void
  navigate: (route: string) => void
}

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
