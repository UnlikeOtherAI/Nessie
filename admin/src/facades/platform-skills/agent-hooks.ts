import { useEffect, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import {
  AgentSkillPolicyRecordSchema, PublishedSkillSummarySchema, PlatformSkillCategorySchema, CatalogSourceSchema,
  CatalogClassificationSchema,
  type AgentSkillPolicyInput, type AgentSkillPolicyRecord, type PublishedSkillSummary, type PlatformSkillCategoryRecord,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { usePagedList } from '../pagination/usePagedList'
import { agentKeys } from '../agents/keys'

const agentSkillsPath = (agentId: string) => `/api/agents/${encodeURIComponent(agentId)}/skills`
export const useAgentSkillForm = (id: string) => {
  const api = useApiClient(), queries = useQueryClient()
  const query = useQuery({ queryKey: agentKeys.skills(id),
    queryFn: () => api.get(agentSkillsPath(id), AgentSkillPolicyRecordSchema),
    gcTime: 0, staleTime: 0 })
  const [draft, setDraft] = useState<AgentSkillPolicyInput | null>(null)
  const saved = query.data
  useEffect(() => {
    if (saved?.canEdit === false || (query.error instanceof ApiClientError
      && [403, 404].includes(query.error.status))) setDraft(null)
  }, [saved?.canEdit, query.error])
  const policy = draft ?? (saved ? { mode: saved.mode, revision: saved.revision, selections: saved.selections,
    unavailableSelections: saved.unavailableSelections } : null)
  const mutation = useMutation({ mutationFn: (input: AgentSkillPolicyInput) =>
    api.put<AgentSkillPolicyRecord>(agentSkillsPath(id), input, undefined, AgentSkillPolicyRecordSchema),
  onError: () => undefined, // The form renders the actionable save error in place.
  onSuccess: (data, submitted) => {
    queries.setQueryData(agentKeys.skills(id), data)
    setDraft(current => !current || JSON.stringify(current) === JSON.stringify(submitted)
      ? null : { ...current, revision: data.revision })
  } })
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
  const reloadLatest = async () => {
    const { data } = await query.refetch({ throwOnError: true })
    if (!data) return
    setDraft(current => current ? { ...current, revision: data.revision } : null)
    mutation.reset()
  }
  return { query, saved, policy, dirty, change, choose, mutation, discard: () => setDraft(null),
    reloadLatest, save: () => policy ? mutation.mutateAsync(policy) : Promise.resolve(null) }
}

export const useAgentSkillCatalogue = (agentId: string, query?: string,
  categoryId?: string) => usePagedList<PublishedSkillSummary>({
  preferenceKey: 'agent-skills', paramPrefix: 'skills', backward: 'trail', limit: 20, maxPageSize: 20,
  scope: `${agentId}:${query ?? ''}:${categoryId ?? ''}`, queryKey: agentKeys.skillCatalogue(agentId),
  path: `${agentSkillsPath(agentId)}/catalogue`, params: { query, categoryId },
    schema: PublishedSkillSummarySchema.array(),
})

export const useAgentSkillCategories = (agentId: string) => {
  const api = useApiClient()
  return useQuery({ queryKey: agentKeys.skillCategories(agentId),
    queryFn: async () => {
      const rows: PlatformSkillCategoryRecord[] = []
      let cursor: string | undefined
      do {
        const page = await api.getPage(`${agentSkillsPath(agentId)}/categories?` + new URLSearchParams({ limit: '50',
          ...(cursor ? { cursor } : {}) }), PlatformSkillCategorySchema.array())
        rows.push(...page.data)
        cursor = page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined
      } while (cursor)
      return rows.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    } })
}

const ReaderSchema = z.object({ skillId: z.string(), name: z.string(), releaseId: z.string(), path: z.string(),
  versionId: z.string(), versionNumber: z.number(), contentHash: z.string(), references: z.array(z.string()),
  body: z.string(), offset: z.number(), end: z.number(), totalCharacters: z.number(), nextOffset: z.number().nullable(),
  source: CatalogSourceSchema.nullable(), classification: CatalogClassificationSchema })
export type PublishedSkillDocument = z.infer<typeof ReaderSchema>

export const useAgentSkillDocument = (agentId: string, skillId: string | undefined, path: string) => {
  const api = useApiClient()
  return useQuery({ enabled: Boolean(skillId), queryKey: agentKeys.skillDocument(agentId, skillId, path), gcTime: 0,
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
