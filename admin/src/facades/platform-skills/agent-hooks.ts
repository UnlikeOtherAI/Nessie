import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import {
  AgentSkillPolicyRecordSchema, PublishedSkillSummarySchema, PlatformSkillCategorySchema, CatalogSourceSchema,
  type AgentSkillPolicyInput, type AgentSkillPolicyRecord, type PublishedSkillSummary,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { usePagedList } from '../pagination/usePagedList'

const agentSkillsPath = (agentId: string) => `/api/agents/${encodeURIComponent(agentId)}/skills`
const key = (id: string) => ['agent-skills', id] as const
export const useAgentSkillForm = (id: string) => {
  const api = useApiClient(), queries = useQueryClient()
  const query = useQuery({ queryKey: key(id), queryFn: () => api.get(agentSkillsPath(id), AgentSkillPolicyRecordSchema),
    gcTime: 0, staleTime: 0 })
  const [draft, setDraft] = useState<AgentSkillPolicyInput | null>(null)
  const saved = query.data
  const policy = draft ?? (saved ? { mode: saved.mode, revision: saved.revision, selections: saved.selections,
    unavailableSelections: saved.unavailableSelections } : null)
  const mutation = useMutation({ mutationFn: (input: AgentSkillPolicyInput) =>
    api.put<AgentSkillPolicyRecord>(agentSkillsPath(id), input, undefined, AgentSkillPolicyRecordSchema),
  onSuccess: (data) => { queries.setQueryData(key(id), data); setDraft(null) } })
  const change = (patch: Partial<AgentSkillPolicyInput>) => {
    if (policy && saved?.canEdit) setDraft({ ...policy, ...patch })
  }
  const choose = (skillId: string, loadMode: AgentSkillPolicyInput['selections'][number]['loadMode'] | null) => {
    if (!policy) return
    change({ selections: [...policy.selections.filter(row => row.skillId !== skillId),
      ...(loadMode ? [{ skillId, loadMode }] : [])] })
  }
  const dirty = Boolean(draft && saved && (draft.mode !== saved.mode
    || JSON.stringify(draft.selections) !== JSON.stringify(saved.selections)
    || JSON.stringify(draft.unavailableSelections) !== JSON.stringify(saved.unavailableSelections)))
  return { query, saved, policy, dirty, change, choose, mutation, discard: () => setDraft(null),
    save: () => policy ? mutation.mutateAsync(policy) : Promise.resolve(null) }
}

export const useAgentSkillCatalogue = (agentId: string, query?: string,
  categoryId?: string) => usePagedList<PublishedSkillSummary>({
  preferenceKey: 'agent-skills', paramPrefix: 'skills', backward: 'trail', limit: 20, maxPageSize: 20,
  scope: `${agentId}:${query ?? ''}:${categoryId ?? ''}`, queryKey: [...key(agentId), 'catalogue'],
  path: `${agentSkillsPath(agentId)}/catalogue`, params: { query, categoryId },
    schema: PublishedSkillSummarySchema.array(),
})

export const useAgentSkillCategories = (agentId: string) => {
  const api = useApiClient()
  return useQuery({ queryKey: [...key(agentId), 'categories'],
    queryFn: () => api.get(`${agentSkillsPath(agentId)}/categories`, PlatformSkillCategorySchema.array()) })
}

const ReaderSchema = z.object({ skillId: z.string(), name: z.string(), releaseId: z.string(), path: z.string(),
  versionId: z.string(), versionNumber: z.number(), contentHash: z.string(), references: z.array(z.string()),
  body: z.string(), offset: z.number(), end: z.number(), totalCharacters: z.number(), nextOffset: z.number().nullable(),
  source: CatalogSourceSchema.nullable() })
export type PublishedSkillDocument = z.infer<typeof ReaderSchema>

export const useAgentSkillDocument = (agentId: string, skillId: string | undefined, path: string) => {
  const api = useApiClient()
  return useQuery({ enabled: Boolean(skillId), queryKey: [...key(agentId), 'reader', skillId, path], gcTime: 0,
    queryFn: async () => {
      const url = `${agentSkillsPath(agentId)}/catalogue/${skillId}`
      const first = await api.get(url + '?' + new URLSearchParams({ path, limit: '20000' }), ReaderSchema)
      let body = first.body, offset = first.nextOffset
      while (offset !== null) {
        const next = await api.get(url + '?' + new URLSearchParams({ path, limit: '20000', offset: String(offset),
          releaseId: first.releaseId, versionId: first.versionId }), ReaderSchema)
        body += next.body; offset = next.nextOffset
      }
      return { ...first, body, nextOffset: null }
    } })
}
