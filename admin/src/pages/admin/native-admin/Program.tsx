import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  useAgentAccessCredentials, useOrgAgentAccessCredentials, useRevokeAgentAccessCredential,
} from '../../../facades/agent-access/hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import {
  SCOPE_ORDER, credentialLifecycle, formatCredentialDate, formatLastUsed,
} from '../../../components/features/paired-agents/paired-agent-presentation'
import type { PairedAgentRow } from '../../../components/features/paired-agents/PairedAgentsTable'
import { AdminContent, useAdminList } from './AdminContent'
import { OrganizationGate } from './OrganizationGate'
import { useProgramTeams } from './useProgramTeams'
import { useLaunchGrants } from './useLaunchGrants'
import { programAccess } from './program-access'

export default function Program({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const { pathname } = useLocation()
  if (/^\/(?:admin\/personal|settings)\//.test(pathname)) return <PersonalProgram publish={publish} />
  return <OrganizationGate publish={publish} title={t('pairedAgents.program')}>
    <OrganizationProgram publish={publish} />
  </OrganizationGate>
}

function OrganizationProgram({ publish }: AdminPublisher) {
  const query = useOrgAgentAccessCredentials(true)
  return <ProgramContent publish={publish} query={query} />
}

function PersonalProgram({ publish }: AdminPublisher) {
  const query = useAgentAccessCredentials()
  const { me } = useAuthSession()
  return <ProgramContent publish={publish} query={query} teamId={me?.context.teamId} personal />
}

type ProgramProps = AdminPublisher & {
  query: ReturnType<typeof useAgentAccessCredentials> | ReturnType<typeof useOrgAgentAccessCredentials>
  teamId?: string | null
  personal?: boolean
}

function ProgramContent({ publish, query, personal, teamId }: ProgramProps) {
  const { t } = useTranslation('settings')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const { pathname } = useLocation()
  const id = pathname.split('/').at(-1)
  const credential = query.data?.credentials.find(entry => entry.id === id)
  const pending = state(query, t('pairedAgents.loadFailed'))
  const list: AdminItem = { id: 'security', kind: 'row',
    label: t(personal ? 'pairedAgents.userListTitle' : 'pairedAgents.orgListTitle'),
    run: () => void open((pathname.startsWith('/settings/') ? '/settings' : '/admin') + '/security?tab=programs') }
  if (pending || !credential) return <AdminContent publish={publish} title={t('pairedAgents.program')}
    items={[list, ...pending ?? [{ id: 'missing', kind: 'empty' as const, label: t('pairedAgents.notFound') }]]} />
  return <Details key={credential.id + ':' + teamId} credential={credential} list={list} publish={publish}
    personal={!!personal} teamId={teamId ?? undefined} />
}

function Details({ publish, credential, list, personal, teamId }: AdminPublisher & {
  credential: PairedAgentRow; list: AdminItem; personal: boolean; teamId?: string
}) {
  const { t, i18n } = useTranslation('settings')
  const revoke = useRevokeAgentAccessCredential()
  const lifecycle = credentialLifecycle(credential)
  const access = programAccess(credential, personal, teamId)
  const teams = useProgramTeams(credential, access)
  const grants = useLaunchGrants(credential.id, access.launchTeam)
  const items: AdminItem[] = [list, {
    id: 'status', kind: 'row', label: t(`pairedAgents.lifecycle.${lifecycle}`),
    detail: credential.user ? t('pairedAgents.worksAs', { name: credential.user.displayName })
      : t('pairedAgents.worksAsYou'),
  }, { id: 'permissions', kind: 'row', label: t('pairedAgents.permissions') }]
  for (const scope of SCOPE_ORDER) {
    items.push({ id: 'scope-' + scope, kind: 'row', label: t(`pairedAgents.scopes.${scope}.label`),
      detail: t(`pairedAgents.scopes.${scope}.detail`),
      meta: credential.scopes.includes(scope) ? '✓' : t('pairedAgents.notGranted') })
  }
  items.push(...teams, ...grants, { id: 'credential', kind: 'row', label: t('pairedAgents.credential') })
  const row = (id: string, label: string, detail: string) => items.push({ id, kind: 'row', label, detail })
  row('account', t('pairedAgents.worksAsLabel'), credential.user?.displayName ?? t('pairedAgents.you'))
  if (credential.allTeams) row('teams', t('pairedAgents.teamsTitle'), t('pairedAgents.allTeams'))
  else if (credential.teams?.length) {
    row('teams', t('pairedAgents.teamsTitle'), credential.teams.map(team => team.name).join(', '))
  }
  row('created', t('pairedAgents.pairedOn'), formatCredentialDate(credential.createdAt, i18n.language))
  row('expires', t(lifecycle === 'revoked' ? 'pairedAgents.revoked' : 'pairedAgents.expires'),
    formatCredentialDate(credential.revokedAt ?? credential.expiresAt, i18n.language))
  row('last', t('pairedAgents.lastUsed'), formatLastUsed(credential.lastUsedAt, i18n.language, t))
  if (revoke.isError) items.push({ id: 'revoke-error', kind: 'notice', tone: 'danger',
    label: t('pairedAgents.revokeFailed') })
  if (lifecycle === 'active') items.push({ id: 'revoke', kind: 'button', danger: true,
    label: t(revoke.isPending ? 'pairedAgents.revoking' : 'pairedAgents.revoke'), disabled: revoke.isPending,
    run: () => revoke.mutate(credential.id) })
  return <AdminContent publish={publish} title={credential.label} items={items} />
}
