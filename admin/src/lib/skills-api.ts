import type { SkillDetail, SkillKind, SkillSummary } from '@nessie/schemas'
import { getBaseUrl } from './api-client'

export type AgentSkillListItem = {
  description: string
  enabled: boolean
  id: string
  kind: SkillKind
  name: string
  referenceCount: number
  revision: number
  slug: string
  toolIds: string[]
}

export type AgentSkillsPayload = {
  skillPickerEnabled: boolean
  skills: AgentSkillListItem[]
}

export type ImportSkillResult = {
  droppedToolIds: string[]
  skill: SkillDetail
  skippedFiles: Array<{ name: string; reason: string }>
}

export type ExportSkillResult = {
  files: Array<{ body: string; mimeType: string; name: string }>
  slug: string
}

const requestJson = async <T>(
  path: string,
  token: string | null,
  init: RequestInit = {},
): Promise<T> => {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`${getBaseUrl()}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  })
  const payload = (await response.json().catch(() => ({}))) as {
    data?: T
    error?: { message?: string }
  }
  if (!response.ok) {
    throw new Error(payload.error?.message || `Request failed (${response.status})`)
  }
  return payload.data as T
}

export const fetchSkills = (
  token: string | null,
  source: 'all' | 'curated' | 'custom' = 'all',
): Promise<SkillSummary[]> =>
  requestJson<SkillSummary[]>(`/api/skills?source=${encodeURIComponent(source)}`, token)

export const fetchSkillDetail = (
  token: string | null,
  skillId: string,
): Promise<SkillDetail> =>
  requestJson<SkillDetail>(`/api/skills/${encodeURIComponent(skillId)}`, token)

export const createSkillApi = (
  token: string | null,
  body: {
    description: string
    instructions: string
    name: string
    rules?: string[]
    slug?: string
    toolIds?: string[]
  },
): Promise<SkillDetail> =>
  requestJson<SkillDetail>('/api/skills', token, {
    body: JSON.stringify(body),
    method: 'POST',
  })

export const updateSkillApi = (
  token: string | null,
  skillId: string,
  body: {
    description?: string
    instructions?: string
    name?: string
    rules?: string[]
    toolIds?: string[]
  },
): Promise<SkillDetail> =>
  requestJson<SkillDetail>(`/api/skills/${encodeURIComponent(skillId)}`, token, {
    body: JSON.stringify(body),
    method: 'PATCH',
  })

export const archiveSkillApi = (
  token: string | null,
  skillId: string,
): Promise<SkillDetail> =>
  requestJson<SkillDetail>(`/api/skills/${encodeURIComponent(skillId)}`, token, {
    method: 'DELETE',
  })

export const importSkillApi = (
  token: string | null,
  body: {
    files?: Array<{ body: string; mimeType?: string; name: string }>
    markdown?: string
    slug?: string
  },
): Promise<ImportSkillResult> =>
  requestJson<ImportSkillResult>('/api/skills/import', token, {
    body: JSON.stringify(body),
    method: 'POST',
  })

export const exportSkillApi = (
  token: string | null,
  skillId: string,
): Promise<ExportSkillResult> =>
  requestJson<ExportSkillResult>(`/api/skills/${encodeURIComponent(skillId)}/export`, token)

export const fetchAgentSkills = (
  token: string | null,
  agentId: string,
): Promise<AgentSkillsPayload> =>
  requestJson<AgentSkillsPayload>(`/api/agents/${encodeURIComponent(agentId)}/skills`, token)

export const toggleAgentSkillApi = (
  token: string | null,
  agentId: string,
  skillId: string,
  enabled: boolean,
): Promise<{ enabled: boolean; skillId: string }> =>
  requestJson<{ enabled: boolean; skillId: string }>(
    `/api/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(skillId)}`,
    token,
    { body: JSON.stringify({ enabled }), method: 'PUT' },
  )

export const updateAgentSkillPickerApi = (
  token: string | null,
  agentId: string,
  enabled: boolean,
): Promise<{ skillPickerEnabled: boolean }> =>
  requestJson<{ skillPickerEnabled: boolean }>(
    `/api/agents/${encodeURIComponent(agentId)}/skill-picker`,
    token,
    { body: JSON.stringify({ enabled }), method: 'PATCH' },
  )
