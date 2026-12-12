import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  MailAutomationSettingsSchema,
  MailAutomationSettingsInputSchema,
  MailSyncSettingsSchema,
  AccessCheckResultSchema,
  AccountAgentGrantSchema,
  AccountAgentGrantsSchema,
  AccountDetailSchema,
  AccountListResponseSchema,
  AgentAccountGrantsSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { executorKeys } from '../executors/keys'
import { mailboxConnectionKeys } from '../mailbox-connections/keys'
import { triggerKeys } from '../triggers/keys'
import { accountKeys } from './keys'

/**
 * Accounts (plan §10.1, §10.2, §10.13): one list of every login at another
 * service, an account's page with what depends on it, the one grant write,
 * and Check access. An account id is `<kind>:<id>` and travels URL-encoded.
 *
 * Every per-account read opts out of replaying the previous account's data
 * (`placeholderData: undefined`): an account, its agents and a check are
 * somebody's private connection, and another account's rows must never paint
 * under this one's address while it loads.
 */

const path = (accountId: string): string => `/api/v1/identity/accounts/${encodeURIComponent(accountId)}`

/** UOA platform authority, rechecked live by the diagnostic API itself. */
export const useAccessCheckCapability = () => {
  const client = useApiClient()
  return useQuery({
    queryKey: accountKeys.diagnosticCapability,
    queryFn: () => client.get('/api/v1/identity/accounts/access-check-capability', z.object({ allowed: z.boolean() })),
    placeholderData: undefined,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
  })
}

/** The accounts read's name for the whole organisation's accounts. */
export const ORGANISATION_ACCOUNTS = 'organisation'

/** The accounts read's name for one team's accounts — the working team's; the server answers for no other. */
export const teamAccountsScope = (teamId: string): string => `team:${teamId}`

/** `me`, `organisation` or `team:<id>`; `enabled` is the page's own gate for the scope. */
export const useAccounts = (scope: string, enabled = true) => {
  const client = useApiClient()
  return useQuery({
    enabled,
    queryFn: () => client.get(`/api/v1/identity/accounts?scope=${encodeURIComponent(scope)}`, AccountListResponseSchema),
    queryKey: accountKeys.list(scope),
  })
}

export const useAccount = (accountId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(accountId),
    // Somebody's private account; never another account's under this address.
    placeholderData: undefined,
    queryFn: () => client.get(path(accountId ?? ''), AccountDetailSchema),
    queryKey: accountKeys.detail(accountId ?? 'none'),
  })
}

export const useAccountAgentGrants = (accountId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(accountId),
    // Which agents may use one account is that account's decision alone.
    placeholderData: undefined,
    queryFn: () => client.get(`${path(accountId ?? '')}/agents`, AccountAgentGrantsSchema),
    queryKey: accountKeys.grants(accountId ?? 'none'),
  })
}

/** The same decisions from one agent's side, for its Access tab. */
export const useAgentAccountGrants = (agentId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(agentId),
    // Another agent's switches must never stand in for this agent's.
    placeholderData: undefined,
    queryFn: () => client.get(
      `/api/v1/identity/accounts/for-agent/${encodeURIComponent(agentId ?? '')}`,
      AgentAccountGrantsSchema,
    ),
    queryKey: accountKeys.forAgent(agentId ?? 'none'),
  })
}

const SetAccessResponseSchema = z.object({
  agent: AccountAgentGrantSchema.nullable(),
  subjectId: z.string(),
})

export const useSetAccountAgentAccess = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ accountId, agentId, allowed }: { accountId: string; agentId: string; allowed: boolean }) =>
      client.put(`${path(accountId)}/agents/${encodeURIComponent(agentId)}`, { allowed }, undefined,
        SetAccessResponseSchema),
    // The write lands in the store that holds the decision — a mailbox's access
    // rows, an agent's policy, a computer's assignment — so every read built on
    // those stores refreshes with it.
    onSettled: () => Promise.all([
      cache.invalidateQueries({ queryKey: accountKeys.all }),
      cache.invalidateQueries({ queryKey: mailboxConnectionKeys.list }),
      cache.invalidateQueries({ queryKey: agentKeys.all }),
      cache.invalidateQueries({ queryKey: executorKeys.all }),
    ]),
  })
}

/** `direct`, `unattended` or `channel:<id>`; runs only once an agent is chosen. */
export const useAccessCheck = (accountId: string, agentId: string | null, context: string) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(agentId),
    // A check is one account, one agent and one place; never another's answer.
    placeholderData: undefined,
    queryFn: () => client.get(
      `${path(accountId)}/access-check?agentId=${encodeURIComponent(agentId ?? '')}`
        + `&context=${encodeURIComponent(context)}`,
      AccessCheckResultSchema,
    ),
    queryKey: accountKeys.check(accountId, agentId ?? 'none', context),
    retry: false,
  })
}

export const useMailSyncSettings = (accountId: string) => {
  const client = useApiClient()
  return useQuery({
    queryKey: accountKeys.mailSync(accountId), placeholderData: undefined,
    queryFn: () => client.get(`${path(accountId)}/mail-sync`, MailSyncSettingsSchema),
  })
}

export const useSetMailSyncSettings = (accountId: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (pollIntervalMinutes: number | null) => client.put(
      `${path(accountId)}/mail-sync`, { pollIntervalMinutes }, undefined, MailSyncSettingsSchema,
    ),
    onSuccess: (settings) => cache.setQueryData(accountKeys.mailSync(accountId), settings),
  })
}

export const useMailAutomationSettings = (accountId: string, enabled = true) => {
  const client = useApiClient()
  const teamId = useAuthSession().me?.context.teamId ?? null
  return useQuery({ queryKey: accountKeys.mailAutomation(accountId, teamId), placeholderData: undefined, enabled,
    queryFn: () => client.get(`${path(accountId)}/mail-automation`, MailAutomationSettingsSchema) })
}
export const useSetMailAutomationSettings = (accountId: string) => {
  const client = useApiClient()
  const teamId = useAuthSession().me?.context.teamId ?? null
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: import('@nessie/schemas').MailAutomationSettings) => client.put(
      `${path(accountId)}/mail-automation`, MailAutomationSettingsInputSchema.parse({
        defaultAction: input.defaultAction, folderActions: input.folderActions, inboxAgentIds: input.inboxAgentIds,
      }), undefined, MailAutomationSettingsSchema),
    onSuccess: (settings) => {
      cache.setQueryData(accountKeys.mailAutomation(accountId, teamId), settings)
      void cache.invalidateQueries({ queryKey: triggerKeys.all })
      void cache.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}
