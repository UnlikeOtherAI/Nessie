import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ApiErrorSchema, createApiResponseSchema } from '@nessie/schemas'
import {
  AgentTemplateImportResponseSchema,
  type AgentPackage,
  type AgentPackageExportSummary,
  type AgentTemplateDetail,
  type AgentTemplateImportResponse,
  type AgentTemplatesResponse,
} from '@nessie/schemas/agent-packages'

import { getBaseUrl } from '../../lib/api-client'
import { readTeamContentContext } from '../../lib/team-content-context'
import { saveDownloadBlob } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { recruitKeys } from '../recruits/keys'
import { specialistTeamKeys } from '../specialist-teams/keys'
import { agentTemplateKeys } from './keys'

const templatePath = (key: string | undefined): string => `/api/v1/agents/agent-templates/${encodeURIComponent(key ?? '')}`

const CHECK_RUNNING = new Set(['pending', 'checking'])
export const isAgentTemplateCheckRunning = (detail: AgentTemplateDetail | undefined): boolean =>
  detail?.check ? CHECK_RUNNING.has(detail.check.state) : false

export const useAgentTemplates = (enabled: boolean) =>
  useApiQuery<AgentTemplatesResponse>({
    enabled,
    path: '/api/v1/agents/agent-templates',
    queryKey: agentTemplateKeys.list,
  })

export const useAgentTemplate = (key: string | undefined, enabled: boolean) =>
  useApiQuery<AgentTemplateDetail>({
    enabled: enabled && Boolean(key),
    path: templatePath(key),
    queryKey: agentTemplateKeys.detail(key),
    refetchInterval: (query) => (isAgentTemplateCheckRunning(query.state.data) ? 2000 : false),
  })

const rememberTemplate = async (
  queryClient: ReturnType<typeof useQueryClient>,
  detail: AgentTemplateDetail,
): Promise<void> => {
  queryClient.setQueryData(agentTemplateKeys.detail(detail.key), detail)
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: agentTemplateKeys.list }),
    queryClient.invalidateQueries({ queryKey: recruitKeys.all }),
    queryClient.invalidateQueries({ queryKey: specialistTeamKeys.all }),
  ])
}

const useTemplateWrite = <TInput>(
  mutationFn: (api: Parameters<Parameters<typeof useApiMutation>[0]['mutationFn']>[0], input: TInput) => Promise<AgentTemplateDetail>,
) =>
  useApiMutation<AgentTemplateDetail, TInput>({
    mutationFn,
    onSuccess: (detail, _vars, { queryClient }) => rememberTemplate(queryClient, detail),
  })

export const useCreateAgentTemplate = () =>
  useTemplateWrite<AgentPackage>((api, pkg) => api.put(templatePath(pkg.key), { package: pkg, revision: 0 }))

export const useSaveAgentTemplate = (key: string) =>
  useTemplateWrite<{ package: AgentPackage; revision: number }>((api, input) => api.put(templatePath(key), input))

export const useCheckAgentTemplate = (key: string) =>
  useTemplateWrite<number>((api, revision) => api.post(`${templatePath(key)}/check`, { revision }))

export const usePublishAgentTemplate = (key: string) =>
  useTemplateWrite<number>((api, revision) => api.post(`${templatePath(key)}/publish`, { revision }))

export const useWithdrawAgentTemplate = (key: string) =>
  useTemplateWrite<void>((api) => api.post(`${templatePath(key)}/withdraw`, {}))

export const useDiscardAgentTemplate = (key: string) =>
  useApiMutation<{ key: string; remains: boolean }, void>({
    mutationFn: (api) => api.delete(templatePath(key)),
    onSuccess: async (_data, _vars, { queryClient }) => {
      queryClient.removeQueries({ queryKey: agentTemplateKeys.detail(key) })
      await queryClient.invalidateQueries({ queryKey: agentTemplateKeys.list })
    },
  })

const parseApiFailure = (payload: unknown, status: number, fallback: string) => {
  const parsed = ApiErrorSchema.safeParse(payload)
  return new ApiClientError(
    parsed.success ? parsed.data.error.message : fallback,
    parsed.success ? parsed.data.error.code : undefined,
    status,
    parsed.success ? parsed.data.error.details : undefined,
  )
}

/** Device uploads send the import receipt. Refetch the replacement through this installation's query client. */
export const useRefreshImportedTemplate = () => {
  const client = useQueryClient()
  return (key: string) => {
    void client.invalidateQueries({ queryKey: agentTemplateKeys.detail(key) })
    void client.invalidateQueries({ queryKey: agentTemplateKeys.list })
    void client.invalidateQueries({ queryKey: recruitKeys.all })
    void client.invalidateQueries({ queryKey: specialistTeamKeys.all })
  }
}

export const useUploadAgentTemplate = () => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  return useMutation({
    onSuccess: (imported: AgentTemplateImportResponse) => rememberTemplate(queryClient, imported.template),
    mutationFn: async (file: File): Promise<AgentTemplateImportResponse> => {
      const form = new FormData()
      form.append('file', file)
      const response = await fetch(`${getBaseUrl()}/api/v1/agents/agent-templates/import`, {
        body: form,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        method: 'POST',
      })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw parseApiFailure(payload, response.status, 'The package could not be uploaded')
      return createApiResponseSchema(AgentTemplateImportResponseSchema).parse(payload).data
    },
  })
}

export const agentTemplateProblems = (error: unknown): string[] => {
  const details = error instanceof ApiClientError ? error.details : null
  const problems = typeof details === 'object' && details !== null ? (details as { problems?: unknown }).problems : null
  return Array.isArray(problems) ? problems.filter((entry): entry is string => typeof entry === 'string') : []
}

const savePackageZip = async (path: string, token: string | null, fileName: string): Promise<void> => {
  const context = readTeamContentContext()
  const response = await fetch(`${getBaseUrl()}${path}`, {
    signal: context.signal,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    throw parseApiFailure(await response.json().catch(() => null), response.status, 'The package could not be downloaded')
  }
  await saveDownloadBlob(await response.blob(), fileName, context)
}

export const useDownloadAgentTemplate = () => {
  const { token } = useAuthSession()
  return useMutation({
    mutationFn: (key: string) => savePackageZip(`${templatePath(key)}/package`, token, `${key}.nessie-agent.zip`),
  })
}

const agentPackagePath = (agentId: string): string => `/api/v1/agents/${encodeURIComponent(agentId)}/package`

export const useAgentPackageSummary = (agentId: string, enabled: boolean) =>
  useApiQuery<AgentPackageExportSummary>({
    enabled,
    gcTime: 0,
    path: `${agentPackagePath(agentId)}/summary`,
    queryKey: agentTemplateKeys.agentPackage(agentId),
  })

export const useDownloadAgentPackage = (agentId: string) => {
  const { token } = useAuthSession()
  return useMutation({
    mutationFn: (fileName: string) => savePackageZip(agentPackagePath(agentId), token, fileName),
  })
}
