import { type ChatRecord, label, string } from './conversation-model'

export const AGENT_PALETTE = [
  '#F8D7DA', '#FCE1C3', '#F9EDB7', '#D9F0D3',
  '#CDEDE7', '#D5E8FA', '#E1D8FA', '#F3D7EB',
] as const

const MAX_SAFE_REMOTE_URL = 2048
const MAX_SAFE_DATA_URI = 4 * Math.ceil(5 * 1024 * 1024 / 3) + 64

/** Deterministic pastel background matching `@nessie/schemas` `fallbackAgentBackgroundColor`. */
export function fallbackAgentBackgroundColor(agentId: string): string {
  let hash = 0
  for (let i = 0; i < agentId.length; i += 1) {
    hash = (Math.imul(hash, 31) + agentId.charCodeAt(i)) >>> 0
  }
  return AGENT_PALETTE[hash % AGENT_PALETTE.length]!
}

/** Role fallback glyph matching `admin/src/components/shared/agent-identity.ts` `getAgentGlyph`. */
export function getAgentGlyph(agent?: { role?: unknown; avatarEmoji?: unknown; emoji?: unknown }): string {
  const emoji = string(agent?.avatarEmoji).trim() || string(agent?.emoji).trim()
  if (emoji) return emoji
  const role = string(agent?.role).toLowerCase()
  if (role.includes('research')) return '🔍'
  if (role.includes('write')) return '📝'
  return '⚡'
}

export function hidesAgentPortrait(
  agent: ChatRecord | undefined,
  viewerId?: string,
  withoutPortrait = false,
): boolean {
  if (withoutPortrait) return true
  if (!agent || !viewerId) return false
  const principal = string(agent.personalAssistantPrincipalId)
  if (principal && principal !== viewerId) return true
  const behalf = string(agent.onBehalfOfUserId)
  if (behalf && behalf !== viewerId) return true
  return false
}

export function safeRemoteAvatarUrl(raw: unknown): string | undefined {
  const value = string(raw).trim()
  if (!value || value.length > MAX_SAFE_REMOTE_URL) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
  return undefined
}

export function safeRasterDataUri(raw: unknown): string | undefined {
  const value = string(raw)
  if (!value || value.length > MAX_SAFE_DATA_URI) return undefined
  return /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : undefined
}

export function decodeSvgDataUri(raw: unknown): string | undefined {
  const value = string(raw)
  if (!value || value.length > MAX_SAFE_DATA_URI) return undefined
  const match = /^data:image\/svg\+xml(?:;charset=utf-8)?;base64,([A-Za-z0-9+/=]+)$/i.exec(value)
  if (!match) return undefined
  try {
    const binary = atob(match[1]!)
    const xml = decodeURIComponent(
      Array.from(binary, ch => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''),
    )
    const trimmed = xml.trim()
    return /<svg[\s>]/i.test(trimmed) ? trimmed : undefined
  } catch {
    return undefined
  }
}

export type ResolvedAvatarPaths = {
  paths: string[]
  remote?: string
  background?: string
  glyph?: string
}

export function resolvePersonAvatarPaths(
  person?: ChatRecord,
  idOverride?: string,
): ResolvedAvatarPaths {
  const id = string(person?.id) || string(person?.userId) || idOverride || ''
  const uoaSub = string(person?.uoaSub)
  const attachment = string(person?.avatarAttachmentId)
  const paths: string[] = []
  if (id) {
    paths.push(`/api/users/${encodeURIComponent(id)}/avatar`)
  } else if (uoaSub) {
    paths.push(`/api/team/members/${encodeURIComponent(uoaSub)}/avatar`)
  }
  if (attachment) {
    paths.push(`/api/attachments/${encodeURIComponent(attachment)}`)
  }
  const remote = safeRemoteAvatarUrl(person?.avatarUrl) ?? safeRemoteAvatarUrl(person?.photo)
  return { paths, remote }
}

export function resolveAgentAvatarPaths(
  agent?: ChatRecord,
  viewerId?: string,
  withoutPortrait = false,
): ResolvedAvatarPaths {
  const hidden = hidesAgentPortrait(agent, viewerId, withoutPortrait)
  const attachment = !hidden ? string(agent?.avatarAttachmentId) : ''
  const remote = !hidden ? safeRemoteAvatarUrl(agent?.avatarUrl) : undefined
  const paths = attachment ? [`/api/attachments/${encodeURIComponent(attachment)}`] : []
  const storedBg = string(agent?.avatarBackgroundColor).trim()
  const agentId = string(agent?.id)
  const background = storedBg || (agentId ? fallbackAgentBackgroundColor(agentId) : undefined)
  return { paths, remote, background, glyph: getAgentGlyph(agent) }
}

export function resolveProjectAvatarPaths(project?: ChatRecord): ResolvedAvatarPaths {
  const attachment = string(project?.avatarAttachmentId)
  const emoji = string(project?.avatarEmoji).trim() || string(project?.emoji).trim()
  const paths = attachment ? [`/api/attachments/${encodeURIComponent(attachment)}`] : []
  return { paths, glyph: emoji || undefined }
}

export function initialsForLabel(value: string, fallback = ''): string {
  const parts = value.trim().split(/\s+/u).filter(Boolean).slice(0, 2)
  const initials = parts.map(part => [...part][0] ?? '').join('').toUpperCase()
  return initials || fallback
}

export function personLabel(person?: ChatRecord, fallback = ''): string {
  return string(person?.displayName) || string(person?.name) || (person ? label(person) : '') || fallback
}

export function contrastingInk(background: string | undefined, fallbackInk: string): string {
  const hex = (background ?? '').trim()
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex)
  if (!match) return fallbackInk
  const n = Number.parseInt(match[1]!, 16)
  const r = (n >> 16) & 0xff
  const g = (n >> 8) & 0xff
  const b = n & 0xff
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return luminance > 0.6 ? '#18181B' : '#FFFFFF'
}
