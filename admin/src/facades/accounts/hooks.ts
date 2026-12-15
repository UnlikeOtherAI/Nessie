import {
  AccessCheckResultSchema,
  AccountAgentGrantSchema,
  AccountAgentGrantsSchema,
  AccountDetailSchema,
  AccountListResponseSchema,
  AgentAccountGrantsSchema,
  MailAutomationSettingsInputSchema,
  MailAutomationSettingsSchema,
  MailSyncSettingsSchema,
  type MailAutomationSettings,
} from '@nessie/schemas'
import { z } from 'zod'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { agentKeys } from '../agents/keys'
import { executorKeys } from '../executors/keys'
import { mailboxConnectionKeys } from '../mailbox-connections/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { triggerKeys } from '../triggers/keys'
import { accountKeys } from './keys'

const path = (accountId: string): string => `/api/v1/identity/accounts/${encodeURIComponent(accountId)}`

export const ORGANISATION_ACCOUNTS = 'organisation'
export const teamAccountsScope = (teamId: string): string => `team:${teamId}`

export const useAccessCheckCapability = () =>
  useApiQuery({
    placeholderData: undefined,
    queryFn: (api) => api.get('/api/v1/identity/accounts/access-check-capability', z.object({ allowed: z.boolean() })),
    queryKey: accountKeys.diagnosticCapability,
    refetchOnReconnect: true,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 0,
  })

export const useAccounts = (scope: string, enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: (api) => api.get(withQueryParams('/api/v1/identity/accounts', { scope }), AccountListResponseSchema),
    queryKey: accountKeys.list(scope),
  })

export const useAccount = (accountId: string | null) =>
  useApiQuery({
    enabled: Boolean(accountId),
    placeholderData: undefined,
    queryFn: (api) => api.get(path(accountId ?? ''), AccountDetailSchema),
    queryKey: accountKeys.detail(accountId ?? 'none'),
  })

export const useAccountAgentGrants = (accountId: string | null) =>
  useApiQuery({
    enabled: Boolean(accountId),
    placeholderData: undefined,
    queryFn: (api) => api.get(`${path(accountId ?? '')}/agents`, AccountAgentGrantsSchema),
    queryKey: accountKeys.grants(accountId ?? 'none'),
  })

export const useAgentAccountGrants = (agentId: string | null) =>
  useApiQuery({
    enabled: Boolean(agentId),
    placeholderData: undefined,
    queryFn: (api) => api.get(`/api/v1/identity/accounts/for-agent/${encodeURIComponent(agentId ?? '')}`, AgentAccountGrantsSchema),
    queryKey: accountKeys.forAgent(agentId ?? 'none'),
  })

const SetAccessResponseSchema = z.object({
  agent: AccountAgentGrantSchema.nullable(),
  subjectId: z.string(),
})

export const useSetAccountAgentAccess = () =>
  useApiMutation({
    mutationFn: (api, { accountId, agentId, allowed }: { accountId: string; agentId: string; allowed: boolean }) =>
      api.put(`${path(accountId)}/agents/${encodeURIComponent(agentId)}`, { allowed }, undefined, SetAccessResponseSchema),
    onSettled: (_d, _e, _v, { queryClient }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: accountKeys.all }),
        queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list }),
        queryClient.invalidateQueries({ queryKey: agentKeys.all }),
        queryClient.invalidateQueries({ queryKey: executorKeys.all }),
      ]),
  })

export const useAccessCheck = (accountId: string, agentId: string | null, context: string) =>
  useApiQuery({
    enabled: Boolean(agentId),
    placeholderData: undefined,
    queryFn: (api) =>
      api.get(withQueryParams(`${path(accountId)}/access-check`, { agentId: agentId ?? '', context }), AccessCheckResultSchema),
    queryKey: accountKeys.check(accountId, agentId ?? 'none', context),
    retry: false,
  })

export const useMailSyncSettings = (accountId: string) =>
  useApiQuery({
    placeholderData: undefined,
    queryFn: (api) => api.get(`${path(accountId)}/mail-sync`, MailSyncSettingsSchema),
    queryKey: accountKeys.mailSync(accountId),
  })

export const useSetMailSyncSettings = (accountId: string) =>
  useApiMutation({
    mutationFn: (api, pollIntervalMinutes: number | null) =>
      api.put(`${path(accountId)}/mail-sync`, { pollIntervalMinutes }, undefined, MailSyncSettingsSchema),
    onSuccess: (settings, _v, { queryClient }) => queryClient.setQueryData(accountKeys.mailSync(accountId), settings),
  })

export const useMailAutomationSettings = (accountId: string, enabled = true) => {
  const teamId = useAuthSession().me?.context.teamId ?? null
  return useApiQuery({
    enabled,
    placeholderData: undefined,
    queryFn: (api) => api.get(`${path(accountId)}/mail-automation`, MailAutomationSettingsSchema),
    queryKey: accountKeys.mailAutomation(accountId, teamId),
  })
}

export const useSetMailAutomationSettings = (accountId: string) => {
  const teamId = useAuthSession().me?.context.teamId ?? null
  return useApiMutation({
    mutationFn: (api, input: MailAutomationSettings) =>
      api.put(
        `${path(accountId)}/mail-automation`,
        MailAutomationSettingsInputSchema.parse({
          defaultAction: input.defaultAction,
          folderActions: input.folderActions,
          inboxAgentIds: input.inboxAgentIds,
        }),
        undefined,
        MailAutomationSettingsSchema,
      ),
    onSuccess: (settings, _v, { queryClient }) => {
      queryClient.setQueryData(accountKeys.mailAutomation(accountId, teamId), settings)
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}
