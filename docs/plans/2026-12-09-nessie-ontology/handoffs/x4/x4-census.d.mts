// Types for x4-census.mjs, so the TypeScript seed can import it under the api's strict settings.
type Queryable = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>
  $transaction<T>(work: (tx: Queryable) => Promise<T>, options?: Record<string, unknown>): Promise<T>
}
export type SchemaTable = {
  name: string
  columns: { name: string; type: string }[]
  primaryKey: string[] | null
  keyExpression: string
  textExpression: string
}
export type Schema = { tables: SchemaTable[] }
export type KeyMap = Record<string, string[]>
export type ScannedRow = { table: string; key: string; ownIds: string[]; mentions: Set<string> }
export type PrivilegeSnapshot = {
  takenAt: string
  tables: Record<string, { columns: string[]; rows: Record<string, string> }>
  content?: Record<string, { columns: string[]; rows: Record<string, string> }>
  absent: string[]
}
export function q(name: string): string
export function uuidsIn(text: string): Set<string>
export function loadSchema(prisma: unknown): Promise<Schema>
export function snapshotKeys(prisma: unknown, schema: Schema): Promise<KeyMap>
export function scanRows(prisma: unknown, schema: Schema,
  options?: { exclude?: KeyMap; tables?: Set<string> | null }): Promise<ScannedRow[]>
export function closure(rows: ScannedRow[], rootIds: Iterable<string>): { rows: KeyMap; ids: string[]; untied: KeyMap }
export function countRows(map: KeyMap): number
export function existingRows(prisma: unknown, schema: Schema, map: KeyMap): Promise<KeyMap>
export function deleteRows(prisma: unknown, schema: Schema, map: KeyMap,
  verify: (tx: Queryable) => Promise<unknown>): Promise<Record<string, unknown>>
export const PRIVILEGE_TABLES: string[]
export const PRIVILEGE_COLUMNS: Record<string, string[]>
export const CONTENT_COLUMNS: Record<string, string[]>
export function privilegeSnapshot(prisma: unknown, schema: Schema): Promise<PrivilegeSnapshot>
export function diffPrivileges(before: PrivilegeSnapshot | null, after: PrivilegeSnapshot | null):
  Record<string, { added: string[]; removed: string[]; changed: string[] }>
export function diffContentCreated(before: PrivilegeSnapshot | null, after: PrivilegeSnapshot | null):
  Record<string, { added: string[]; removed: string[]; changed: string[] }>
