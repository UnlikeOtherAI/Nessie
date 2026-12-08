import type { ToolSchemaDescriptor } from './inference/types.js'

/** A descriptor list's size as a provider receives it: UTF-8 JSON bytes and estimated tokens. */
export type SchemaSize = { bytes: number; tokens: number }

export const jsonBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
export const descriptorTokens = (descriptor: ToolSchemaDescriptor): number => Math.ceil(
  `${descriptor.toolName}: ${descriptor.description} ${JSON.stringify(descriptor.inputSchema)}`.length / 4,
)

/**
 * Loaded schemas sit ahead of the conversation in every request, so each load
 * or release voids the provider's cached prefix: room to load a task's whole
 * set once is cheaper than a tight ceiling that forces release-and-reload
 * cycles. The room is a quarter of the model's real context window and nothing
 * else; when a load does not fit, the catalog makes room by releasing the least
 * recently used operations (`fitSchemaSelection`) instead of refusing.
 */
export const catalogSchemaRoom = (contextWindowTokens: number): SchemaSize => {
  const tokens = Math.max(0, Math.floor(contextWindowTokens / 4))
  return { bytes: tokens * 4, tokens }
}

/** A caller that does not know its model's window sizes the room as a quarter of a 64k one. */
export const DEFAULT_CATALOG_SCHEMA_ROOM: SchemaSize = catalogSchemaRoom(64_000)

/**
 * A capability worker carries one group's whole set beside a short task, so
 * its room is half of its model's window rather than a quarter.
 */
export const capabilityWorkerSchemaRoom = (contextWindowTokens: number): SchemaSize =>
  catalogSchemaRoom(contextWindowTokens * 2)

export const fitsRoom = (size: SchemaSize, room: SchemaSize): boolean =>
  size.bytes <= room.bytes && size.tokens <= room.tokens

/**
 * Put `selection` at the most recently used end of `active` and make it fit:
 * first release the least recently used other operations, then, only when the
 * selection alone is larger than the room, leave out its last operations (a
 * smaller one left out early is taken back when it fits). Pinned operations
 * are never released. Nothing here refuses; the caller reports what happened.
 */
export const fitSchemaSelection = (input: {
  /** Active operations, least recently used first. */
  active: readonly string[]
  selection: readonly string[]
  pinned: (id: string) => boolean
  /** The size of the gateway plus these operations. */
  measure: (ids: readonly string[]) => SchemaSize
  room: SchemaSize
}): { active: string[]; released: string[]; notLoaded: string[] } => {
  const selection = [...new Set(input.selection)]
  const older = input.active.filter((id) => !selection.includes(id))
  const next = [...older, ...selection]
  const fits = (): boolean => fitsRoom(input.measure(next), input.room)
  const drop = (id: string): void => { next.splice(next.indexOf(id), 1) }
  const released: string[] = []
  for (const id of older) {
    if (fits()) break
    if (input.pinned(id)) continue
    drop(id)
    released.push(id)
  }
  const notLoaded: string[] = []
  for (const id of [...selection].reverse()) {
    if (fits()) break
    if (input.pinned(id)) continue
    drop(id)
    notLoaded.unshift(id)
  }
  for (const id of [...notLoaded]) {
    next.push(id)
    if (fits()) notLoaded.splice(notLoaded.indexOf(id), 1)
    else next.pop()
  }
  return { active: next, released, notLoaded }
}
