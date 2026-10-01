import type { TeamAuthorityRecord } from './team-admission.js'

export type LocalBootstrapState = Readonly<{ token: string; expiresAt: Date }>
export type LocalInstallationPhase = 'setup' | 'installed' | 'unprepared' | 'invalidated'
export type LocalBootstrapOwnerInput = Readonly<{
  token: string; email: string; displayName: string; passwordHash: string; userAgent: string
}>

/** The opaque setup token is internal to local startup; public /me returns only availability. */
export type LocalBootstrapControl = Readonly<{
  resolveState(): Promise<LocalBootstrapState | null>
  readPhase(): Promise<LocalInstallationPhase>
  isOperationalReady(): Promise<boolean>
  consume(input: LocalBootstrapOwnerInput): Promise<TeamAuthorityRecord>
}>
