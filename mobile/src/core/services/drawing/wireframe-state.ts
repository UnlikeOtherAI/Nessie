/** What a wireframe remembers while somebody tries it, and the questions its elements ask of that. */

export type State = Record<string, unknown>

export const isObject = (value: unknown): value is State =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const objectOf = (value: unknown): State => isObject(value) ? value : {}

export const copyOf = (state: State): State => JSON.parse(JSON.stringify(state)) as State

/** Words that hold JSON, or undefined. Everything here comes out of a file somebody wrote. */
export const jsonOf = (words: string | undefined): unknown => {
  if (!words) return undefined
  try { return JSON.parse(words) as unknown } catch { return undefined }
}

export const valueAt = (state: State, path: string): unknown => {
  let at: unknown = state
  for (const part of path.split('.')) {
    if (!isObject(at) || !Object.hasOwn(at, part)) return undefined
    at = at[part]
  }
  return at
}

export const setValueAt = (state: State, path: string, value: unknown): void => {
  const parts = path.split('.')
  if (parts.some(part => part === '__proto__' || part === 'constructor' || part === 'prototype')) return
  const last = parts.pop()!
  let at = state
  for (const part of parts) {
    if (!isObject(at[part])) at[part] = {}
    at = at[part] as State
  }
  at[last] = value
}

export const isOn = (value: unknown): boolean => value === true || value === 1 || value === 'true'

const isApp = (scope: unknown): boolean => scope === 'app' || scope === 'appState'

export class Memory {
  /** `app` outlives a page; `page` starts anew with each. */
  constructor(readonly app: State, readonly page: State, readonly route: string) {}

  read(scope: unknown, key: unknown): unknown {
    return typeof key === 'string' && key ? valueAt(isApp(scope) ? this.app : this.page, key) : undefined
  }

  write(scope: unknown, key: unknown, value: unknown): void {
    if (typeof key === 'string' && key.trim()) setValueAt(isApp(scope) ? this.app : this.page, key, value)
  }

  /** `{{state.name}}` as its value; anything else as it is. */
  resolve(words: unknown, event?: State): unknown {
    if (typeof words !== 'string') return words
    const match = /^\{\{\s*(state|appState|route|event|props|item)\.([a-zA-Z0-9_.]+)\s*\}\}$/.exec(words)
    if (!match) return words
    switch (match[1]) {
      case 'state': return this.read('page', match[2])
      case 'appState': return this.read('app', match[2])
      case 'route': return match[2] === 'id' ? this.route : undefined
      case 'event': return event && valueAt(event, match[2]!)
      default: return undefined
    }
  }

  holds(condition: unknown, event?: State): boolean {
    if (!isObject(condition)) return false
    const several = Array.isArray(condition.conditions) ? condition.conditions as unknown[] : []
    switch (condition.type) {
      case 'state_equals': return this.read(condition.scope, condition.key) === condition.equals
      case 'route_match': return String(condition.routeId ?? '') === this.route
      case 'compare': return compared(condition.op, this.resolve(condition.left, event), this.resolve(condition.right, event))
      case 'and': return several.length > 0 && several.every(item => this.holds(item, event))
      case 'or': return several.some(item => this.holds(item, event))
      case 'not': return !this.holds(condition.condition, event)
      default: return false
    }
  }
}

const compared = (op: unknown, left: unknown, right: unknown): boolean => {
  if (op === 'eq') return left === right
  if (op === 'ne') return left !== right
  if (left === null || left === undefined || right === null || right === undefined) return false
  const [one, two] = [left as number, right as number]
  if (op === 'gt') return one > two
  if (op === 'gte') return one >= two
  if (op === 'lt') return one < two
  return op === 'lte' && one <= two
}
