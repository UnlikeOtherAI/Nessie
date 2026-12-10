// Types for x4-shared.mjs, so the TypeScript seed can import it under the api's strict settings.
export const PROTOCOL: string
export const EXPECTED_REVISION: string
export const PRODUCT_SOURCE_PATHS: string[]
export type DatabaseIdentity = { host: string; port: string; name: string }
export type RevisionStatus = {
  checkout: string
  head: string | null
  expected: string
  match: 'exact' | 'product-source-identical' | null
  allowedMismatch: boolean
}
export function databaseGuard(script: string): DatabaseIdentity
export function outDir(script: string, ...sub: string[]): string
export function revisionStatus(scriptUrl: string): RevisionStatus
export function revisionGuard(script: string, scriptUrl: string): RevisionStatus
export function runHeader(scriptUrl: string, extra?: Record<string, unknown>): Record<string, unknown>
export function sha256File(path: string): string
export function coldStartPrompt(input: { team: string; project: string; epicTitle: string }): string
export function exactIdsPrompt(input: { pageIds: string[]; ticketIds: string[] }): string
export const SESSIONS: string[]
