import { useState } from 'react'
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
import { usePatchQueue } from '../../hooks/usePatchQueue'
import { applySkillPatch, withPendingChoices, type SkillPolicyPatch } from './skill-choice'

const agentSkillsPath = (agentId: string) => `/api/agents/${encodeURIComponent(agentId)}/skills`

/**
 * An agent's skill choices, saved as each switch is pressed. Presses go one
 * save at a time through the patch queue, each built on the policy the last
 * save returned, so a burst of presses never sends a stale revision; until a
 * press is saved, `policy` already reads with it applied.
 */
export const useAgentSkillPolicy = (id: string) => {
  const api = useApiClient(), queries = useQueryClient()
  const query = useQuery({ queryKey: agentKeys.skills(id),
    queryFn: () => api.get(agentSkillsPath(id), AgentSkillPolicyRecordSchema),
    staleTime: Infinity })
  const [pending, setPending] = useState<SkillPolicyPatch>({})
  const [failure, setFailure] = useState<'conflict' | 'failed' | null>(null)
  const mutation = useMutation({ mutationFn: (input: AgentSkillPolicyInput) =>
    api.put<AgentSkillPolicyRecord>(agentSkillsPath(id), input, undefined, AgentSkillPolicyRecordSchema),
  onError: () => undefined, // The tab says what failed beside the switches.
  onSuccess: data => { queries.setQueryData(agentKeys.skills(id), data) } })
  const { mutateAsync } = mutation
  const queue = usePatchQueue<SkillPolicyPatch>(async patch => {
    const saved = queries.getQueryData<AgentSkillPolicyRecord>(agentKeys.skills(id))
    if (!saved?.canEdit) return
    await mutateAsync(applySkillPatch(saved, patch))
    // A later press of the same switch stays pending until its own save lands.
    setPending(current => Object.fromEntries(Object.entries(current)
      .filter(([key, value]) => !(key in patch) || patch[key] !== value)))
  }, (_refused, error) => {
    // A refused save draws every switch back to what the server holds now.
    setPending({})
    setFailure(error instanceof ApiClientError && error.status === 409 ? 'conflict' : 'failed')
    void query.refetch()
  })
  const save = (patch: SkillPolicyPatch) => {
    if (!query.data?.canEdit) return
    setFailure(null)
    setPending(current => ({ ...current, ...patch }))
    queue.save(patch)
  }
  return { query, saved: query.data, policy: query.data ? withPendingChoices(query.data, pending) : undefined,
    failure, save, saving: queue.saving }
}

export const useAgentSkillCatalogue = (agentId: string, query?: string,
  categoryId?: string, enabled = true) => usePagedList<PublishedSkillSummary>({
  enabled,
  preferenceKey: 'agent-skills', paramPrefix: 'skills', backward: 'trail', limit: 20, maxPageSize: 20,
  scope: `${agentId}:${query ?? ''}:${categoryId ?? ''}`, queryKey: agentKeys.skillCatalogue(agentId),
  path: `${agentSkillsPath(agentId)}/catalogue`, params: { query, categoryId },
    schema: PublishedSkillSummarySchema.array(),
})

export const useAgentSkillCategories = (agentId: string, enabled = true) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: agentKeys.skillCategories(agentId),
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
