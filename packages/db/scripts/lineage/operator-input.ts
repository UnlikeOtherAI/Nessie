/** Protected offline operator metadata. This module has no serving export. */
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve, sep } from 'node:path'
import { type LineageDecision } from './solve.js'
import { type HistoricalPreview } from './activation.js'

export type BindingReceipt = Readonly<{
  organizationId: string; teamId: string; sourceKind: 'explicit_local_installation' | 'independent_uoa_directory_receipt'
  externalOrganizationId: string | null; externalTeamId: string | null; proofDigest: string
}>
export type ActivationManifest = Readonly<{
  version: 'original-historical-activation-v1'; registryDigest: string; backupDigest: string; drainDigest: string
  bindings: readonly BindingReceipt[]
}>
export const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Closed operator metadata required.')
  return value as Record<string, unknown>
}
const exact = (input: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(input).sort().join(',') !== keys.sort().join(',')) throw new Error('Unknown operator metadata field.')
}
export const digest = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw new Error('Exact original digest required.')
  return value
}
const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) {
    throw new Error('Stable native reference required.')
  }
  return value
}
const issuerId = (value: unknown): string | null => {
  if (value === null) return null
  if (typeof value !== 'string' || value.length < 1 || value.length > 256) throw new Error('Stable issuer reference required.')
  return value
}

export const parseManifest = (value: unknown): ActivationManifest => {
  const input = record(value)
  exact(input, ['version', 'registryDigest', 'backupDigest', 'drainDigest', 'bindings'])
  if (input.version !== 'original-historical-activation-v1' || !Array.isArray(input.bindings)
    || input.bindings.length < 1 || input.bindings.length > 1000) throw new Error('Bounded original bindings required.')
  const seen = new Set<string>()
  const bindings = input.bindings.map((value): BindingReceipt => {
    const binding = record(value)
    exact(binding, ['organizationId', 'teamId', 'sourceKind', 'externalOrganizationId', 'externalTeamId', 'proofDigest'])
    if (binding.sourceKind !== 'explicit_local_installation' && binding.sourceKind !== 'independent_uoa_directory_receipt') {
      throw new Error('Unknown original binding source.')
    }
    const teamId = uuid(binding.teamId)
    if (seen.has(teamId)) throw new Error('An original Team cannot have two bindings.')
    seen.add(teamId)
    const externalOrganizationId = issuerId(binding.externalOrganizationId)
    const externalTeamId = issuerId(binding.externalTeamId)
    if ((binding.sourceKind === 'explicit_local_installation' && (externalOrganizationId !== null || externalTeamId !== null))
      || (binding.sourceKind === 'independent_uoa_directory_receipt' && (!externalOrganizationId || !externalTeamId))) {
      throw new Error('The exact installation/issuer binding is required.')
    }
    return Object.freeze({ organizationId: uuid(binding.organizationId), teamId, sourceKind: binding.sourceKind,
      externalOrganizationId, externalTeamId, proofDigest: digest(binding.proofDigest) })
  })
  return Object.freeze({ version: input.version, registryDigest: digest(input.registryDigest),
    backupDigest: digest(input.backupDigest), drainDigest: digest(input.drainDigest),
    bindings: Object.freeze(bindings) })
}

export const protectedPath = async (file: string): Promise<string> => {
  if (!isAbsolute(file)) throw new Error('An absolute protected artifact path is required.')
  const repository = await realpath(new URL('../../../../', import.meta.url).pathname)
  const parent = await realpath(dirname(file)), path = resolve(parent, file.slice(file.lastIndexOf(sep) + 1))
  if (path === repository || path.startsWith(repository + sep)) throw new Error('Durable artifacts stay outside the checkout.')
  const permissions = await stat(parent)
  if (!permissions.isDirectory() || (permissions.mode & 0o077) !== 0) throw new Error('Protected operator directory required.')
  return path
}

export const readProtectedMetadata = async (file: string): Promise<unknown> => {
  const path = await protectedPath(file), permissions = await stat(path)
  if (!permissions.isFile() || (permissions.mode & 0o077) !== 0 || permissions.size > 64 * 1024 * 1024
    || await realpath(path) !== path) throw new Error('Bounded original private artifact required.')
  return JSON.parse(await readFile(path, 'utf8')) as unknown
}

export const parsePreview = (value: unknown): HistoricalPreview => {
  const input = record(value)
  exact(input, ['version', 'registryDigest', 'batchId', 'snapshotDigest', 'previewDigest', 'decisions', 'components'])
  if (input.version !== 'original-historical-preview-v1' || !Array.isArray(input.components)
    || input.components.length > 50000 || input.components.some((v) => typeof v !== 'string' || v.length > 1_000_000)
    || !Array.isArray(input.decisions) || input.decisions.length > 50000) throw new Error('Closed reviewed preview required.')
  // Stored database decisions and exact digests remain authoritative; this file grants nothing.
  return Object.freeze({ batchId: uuid(input.batchId), snapshotDigest: digest(input.snapshotDigest),
    previewDigest: digest(input.previewDigest), components: Object.freeze(input.components as string[]),
    decisions: Object.freeze(input.decisions as LineageDecision[]) })
}
