import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  AgentSkillsViewSchema,
  SkillImportResultSchema,
  SkillRecordSchema,
  type AddSkillReferenceBody,
  type AgentSkillsView,
  type CreateSkillBody,
  type ImportSkillBody,
  type SkillFollowingAgent,
  type SkillImportResult,
  type SkillListSource,
  type SkillRecord,
  type UpdateSkillBody,
} from '@nessie/schemas'
import { z } from 'zod'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { skillKeys } from './keys'

export type { AgentSkillsView, SkillFollowingAgent, SkillImportResult, SkillRecord }

/**
 * The skills directory (docs/standards/skills.md): one list per organisation,
 * a detail with the agents following it, and each agent's switches. Every
 * write invalidates the family, and a switch invalidates the agent's page
 * too, because that is where the change is read.
 */

export type SkillDetail = { skill: SkillRecord; agents: SkillFollowingAgent[] }
const SkillDetailSchema = z.object({
  skill: SkillRecordSchema,
  agents: z.object({
    id: z.string(), name: z.string(), agentKind: z.string(), systemManaged: z.boolean(), visibility: z.string(),
    enabledAt: z.string(),
  }).array(),
})

export const skillPath = (skillId: string) => `/api/skills/${skillId}`
export const skillExportPath = (skillId: string) => `${skillPath(skillId)}/export`

export const useSkills = (source: SkillListSource = 'all') => {
  const apiClient = useApiClient()
  return useQuery<SkillRecord[]>({
    queryKey: skillKeys.list(source),
    queryFn: () => apiClient.get(`/api/skills?source=${source}`, SkillRecordSchema.array()),
  })
}

export const useSkill = (skillId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<SkillDetail>({
    // Arriving with content: a skill's page is the same for every reader.
    placeholderData: keepPreviousData,
    queryKey: skillKeys.detail(skillId),
    queryFn: () => apiClient.get(skillPath(skillId ?? ''), SkillDetailSchema),
    enabled: Boolean(skillId),
  })
}

const useInvalidateSkills = () => {
  const queryClient = useQueryClient()
  return (agentId?: string) => {
    void queryClient.invalidateQueries({ queryKey: skillKeys.all })
    if (agentId) void queryClient.invalidateQueries({ queryKey: agentKeys.all })
  }
}

export const useCreateSkill = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateSkills()
  return useMutation<SkillRecord, Error, CreateSkillBody>({
    mutationFn: (body) => apiClient.post('/api/skills', body, undefined, SkillRecordSchema),
    onSuccess: () => invalidate(),
  })
}

export const useUpdateSkill = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateSkills()
  return useMutation<SkillRecord, Error, { skillId: string; body: UpdateSkillBody }>({
    mutationFn: ({ skillId, body }) => apiClient.put(skillPath(skillId), body, undefined, SkillRecordSchema),
    onSuccess: () => invalidate(),
  })
}

export const useArchiveSkill = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateSkills()
  return useMutation<SkillRecord, Error, string>({
    mutationFn: async (skillId) => SkillRecordSchema.parse(await apiClient.delete(skillPath(skillId))),
    onSuccess: () => invalidate(),
  })
}

export const useImportSkill = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateSkills()
  return useMutation<SkillImportResult, Error, ImportSkillBody>({
    mutationFn: (body) => apiClient.post('/api/skills/import', body, undefined, SkillImportResultSchema),
    onSuccess: () => invalidate(),
  })
}

export const useAddSkillReference = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateSkills()
  return useMutation<SkillRecord, Error, { skillId: string; body: AddSkillReferenceBody }>({
    mutationFn: ({ skillId, body }) =>
      apiClient.post(`${skillPath(skillId)}/references`, body, undefined, SkillRecordSchema),
    onSuccess: () => invalidate(),
  })
}

export const useRemoveSkillReference = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateSkills()
  return useMutation<SkillRecord, Error, { skillId: string; referenceId: string }>({
    mutationFn: async ({ skillId, referenceId }) =>
      SkillRecordSchema.parse(await apiClient.delete(`${skillPath(skillId)}/references/${referenceId}`)),
    onSuccess: () => invalidate(),
  })
}

export const useAgentSkills = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<AgentSkillsView>({
    placeholderData: keepPreviousData,
    queryKey: skillKeys.agent(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId ?? ''}/skills`, AgentSkillsViewSchema),
    enabled: Boolean(agentId),
  })
}

export const useSetAgentSkill = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const invalidate = useInvalidateSkills()
  return useMutation<AgentSkillsView, Error, { agentId: string; skillId: string; enabled: boolean }>({
    mutationFn: ({ agentId, skillId, enabled }) =>
      apiClient.put(`/api/agents/${agentId}/skills/${skillId}`, { enabled }, undefined, AgentSkillsViewSchema),
    onSuccess: (view, { agentId }) => {
      queryClient.setQueryData(skillKeys.agent(agentId), view)
      invalidate(agentId)
    },
  })
}

/** The slug a `409 SKILL_SLUG_TAKEN` names, so the form can offer another. */
export const takenSlugFromError = (error: unknown): string | null => {
  if (!(error instanceof ApiClientError) || error.code === undefined) return null
  if (!['SKILL_SLUG_TAKEN', 'SKILL_SLUG_RESERVED'].includes(error.code)) return null
  const details = error.details as { slug?: unknown } | null | undefined
  return typeof details?.slug === 'string' ? details.slug : null
}
