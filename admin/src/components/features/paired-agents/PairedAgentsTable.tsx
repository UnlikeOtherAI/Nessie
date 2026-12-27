import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentAccessScope } from '../../../facades/agent-access/hooks'
import { Pill } from '../../primitives/Pill'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import {
  credentialLifecycle,
  credentialTone,
  describeScopes,
  formatCredentialDate,
  formatLastUsed,
} from './paired-agent-presentation'
import { RevokeProgramConfirm } from './RevokeProgramConfirm'

/**
 * The fields both paired-agent lists share. The organisation view adds the
 * person whose account a credential borrows; the personal one does not, because
 * there the answer is always "you".
 */
export type PairedAgentRow = {
  resourceTeamId?: string | null
  allTeams?: boolean
  homeTeamId?: string | null
  createdAt: string
  expiresAt: string
  id: string
  label: string
  lastUsedAt: string | null
  revokedAt: string | null
  scopes: AgentAccessScope[]
  /** The teams it works in, the approving one first. */
  teams?: { id: string; name: string }[]
  user?: { displayName: string; id: string }
}

type PairedAgentsTableProps = {
  credentials: PairedAgentRow[]
  emptyMessage: string
  isLoading: boolean
  onOpen: (credentialId: string) => void
  onRevoke: (credentialId: string) => void
  revokePending: boolean
  /** The organisation view names whose account each credential works as. */
  showOwner: boolean
}

export const PairedAgentsTable = ({
  credentials,
  emptyMessage,
  isLoading,
  onOpen,
  onRevoke,
  revokePending,
  showOwner,
}: PairedAgentsTableProps) => {
  const { i18n, t } = useTranslation('settings')
  const { t: pairedT } = useTranslation('settingsConnections')
  const [pendingRevoke, setPendingRevoke] = useState<PairedAgentRow | null>(null)
  const columns: DataTableColumn<PairedAgentRow>[] = [
    {
      key: 'program',
      header: pairedT('pairedAgents.program'),
      render: (credential) => (
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-[color:var(--tx)]">{credential.label}</div>
          <div className="truncate text-xs text-[color:var(--tx3)]">
            {describeScopes(credential.scopes, t)}
            {credential.allTeams
              ? ` · ${t('pairedAgents.allTeams')}`
              : credential.teams?.length ? ` · ${credential.teams.map((team) => team.name).join(', ')}` : ''}
            {' · '}{formatLastUsed(credential.lastUsedAt, i18n.language, t)}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: pairedT('pairedAgents.status'),
      width: '8rem',
      render: (credential) => {
        const lifecycle = credentialLifecycle(credential)
        return <Pill height="control" tone={credentialTone(lifecycle)} uppercase={false}>
          {t(`pairedAgents.lifecycle.${lifecycle}`)}
        </Pill>
      },
    },
    ...(showOwner ? [{
      key: 'owner',
      header: t('pairedAgents.worksAsLabel'),
      hideBelow: 'md' as const,
      width: '11rem',
      render: (credential: PairedAgentRow) => <span className="text-xs text-[color:var(--tx2)]">{credential.user?.displayName ?? '—'}</span>,
    }] : []),
    {
      key: 'expires',
      header: t('pairedAgents.expires'),
      hideBelow: 'lg',
      width: '10rem',
      render: (credential) => <span className="text-xs text-[color:var(--tx3)]">
        {credential.revokedAt
          ? t('pairedAgents.revokedAt', { date: formatCredentialDate(credential.revokedAt, i18n.language) })
          : formatCredentialDate(credential.expiresAt, i18n.language)}
      </span>,
    },
    {
      key: 'revoke',
      header: t('pairedAgents.revoke'),
      headerSrOnly: true,
      width: '6rem',
      align: 'right',
      compact: true,
      render: (credential) => credentialLifecycle(credential) === 'active' ? (
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={revokePending}
          onClick={(event) => {
            // The row opens the credential; revoking must not do both.
            event.stopPropagation()
            setPendingRevoke(credential)
          }}
          type="button"
        >
          {t('pairedAgents.revoke')}
        </button>
      ) : null,
    },
  ]

  return (
    <>
      <DataTable
        columns={columns}
        emptyRow={emptyMessage}
        expandable={false}
        label={t('pairedAgents.table')}
        layout="auto"
        loading={isLoading}
        rows={credentials}
        rowKey={(credential) => credential.id}
        onRowClick={(credential) => onOpen(credential.id)}
        rowActionLabel={(credential) => `${t('pairedAgents.open')} ${credential.label}`}
      />
      <RevokeProgramConfirm
        onCancel={() => setPendingRevoke(null)}
        onConfirm={() => {
          setPendingRevoke(null)
          if (pendingRevoke) onRevoke(pendingRevoke.id)
        }}
        program={pendingRevoke}
      />
    </>
  )
}
