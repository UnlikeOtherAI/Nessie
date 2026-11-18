import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  ApiErrorSchema,
  AgentTemplateDetailSchema,
  createApiResponseSchema,
  type AgentPackage,
  type AgentTemplateDetail,
  type AgentTemplatesResponse,
} from '@nessie/schemas'

import { getBaseUrl } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { recruitKeys } from '../recruits/keys'
import { specialistTeamKeys } from '../specialist-teams/keys'
import { agentTemplateKeys } from './keys'

/**
 * Domain facade for agent templates (`/api/agent-templates`,
 * docs/standards/agent-templates.md): the teams of agents Nessie offers, as a
 * platform superuser edits, checks and publishes them. The server refuses
 * every read and write here for anybody else; `enabled` only spares the
 * request.
 */

const templatePath = (key: string | undefined): string => `/api/agent-templates/${encodeURIComponent(key ?? '')}`

/** A safety check that has not settled yet: the page asks again until it has. */
const CHECK_RUNNING = new Set(['pending', 'checking'])
export const isAgentTemplateCheckRunning = (detail: AgentTemplateDetail | undefined): boolean =>
  detail?.check ? CHECK_RUNNING.has(detail.check.state) : false

export const useAgentTemplates = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<AgentTemplatesResponse>({
    enabled,
    queryKey: agentTemplateKeys.list,
    queryFn: () => apiClient.get('/api/agent-templates'),
  })
}

export const useAgentTemplate = (key: string | undefined, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<AgentTemplateDetail>({
    enabled: enabled && Boolean(key),
    queryKey: agentTemplateKeys.detail(key),
    queryFn: () => apiClient.get(templatePath(key)),
    // The check runs on the server for a few seconds; nothing pushes its result.
    refetchInterval: (query) => (isAgentTemplateCheckRunning(query.state.data) ? 2000 : false),
  })
}

/** Every write answers with the template as it now stands, which replaces the cached one. */
const useTemplateWrite = <TInput>(run: (input: TInput) => Promise<AgentTemplateDetail>) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: async (detail: AgentTemplateDetail) => {
      queryClient.setQueryData(agentTemplateKeys.detail(detail.key), detail)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: agentTemplateKeys.list }),
        // What teams are offered may have changed: the store shelf and every Sub-agents tab read it.
        queryClient.invalidateQueries({ queryKey: recruitKeys.all }),
        queryClient.invalidateQueries({ queryKey: specialistTeamKeys.all }),
      ])
    },
  })
}

export const useSaveAgentTemplate = (key: string) => {
  const apiClient = useApiClient()
  return useTemplateWrite((input: { package: AgentPackage; revision: number }) =>
    apiClient.put<AgentTemplateDetail>(templatePath(key), input))
}

export const useCheckAgentTemplate = (key: string) => {
  const apiClient = useApiClient()
  return useTemplateWrite((revision: number) =>
    apiClient.post<AgentTemplateDetail>(`${templatePath(key)}/check`, { revision }))
}

export const usePublishAgentTemplate = (key: string) => {
  const apiClient = useApiClient()
  return useTemplateWrite((revision: number) =>
    apiClient.post<AgentTemplateDetail>(`${templatePath(key)}/publish`, { revision }))
}

export const useWithdrawAgentTemplate = (key: string) => {
  const apiClient = useApiClient()
  return useTemplateWrite(() => apiClient.post<AgentTemplateDetail>(`${templatePath(key)}/withdraw`, {}))
}

export const useDiscardAgentTemplate = (key: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiClient.delete<{ key: string; remains: boolean }>(templatePath(key)),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: agentTemplateKeys.detail(key) })
      await queryClient.invalidateQueries({ queryKey: agentTemplateKeys.list })
    },
  })
}

/**
 * Uploads a package ZIP. The JSON client cannot send a file, so this is a raw
 * request carrying the session's token; a refusal keeps the server's list of
 * what is wrong with the package (`details.problems`).
 */
export const useUploadAgentTemplate = () => {
  const { token } = useAuthSession()
  return useTemplateWrite(async (file: File) => {
    const form = new FormData()
    form.append('file', file)
    const response = await fetch(`${getBaseUrl()}/api/agent-templates/import`, {
      body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      method: 'POST',
    })
    const payload: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const parsed = ApiErrorSchema.safeParse(payload)
      throw new ApiClientError(
        parsed.success ? parsed.data.error.message : 'The package could not be uploaded',
        parsed.success ? parsed.data.error.code : undefined,
        response.status,
        parsed.success ? parsed.data.error.details : undefined,
      )
    }
    return createApiResponseSchema(AgentTemplateDetailSchema).parse(payload).data
  })
}

/** The reasons a package or a save was refused, when the server listed them. */
export const agentTemplateProblems = (error: unknown): string[] => {
  const details = error instanceof ApiClientError ? error.details : null
  const problems = typeof details === 'object' && details !== null ? (details as { problems?: unknown }).problems : null
  return Array.isArray(problems) ? problems.filter((entry): entry is string => typeof entry === 'string') : []
}

/** Saves a template's package ZIP through the browser. */
export const useDownloadAgentTemplate = () => {
  const { token } = useAuthSession()
  return useMutation({
    mutationFn: async (key: string) => {
      const response = await fetch(`${getBaseUrl()}${templatePath(key)}/package`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      })
      if (!response.ok) {
        const parsed = ApiErrorSchema.safeParse(await response.json().catch(() => null))
        throw new ApiClientError('The package could not be downloaded',
          parsed.success ? parsed.data.error.code : undefined, response.status)
      }
      const url = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${key}.nessie-agent.zip`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
    },
  })
}
