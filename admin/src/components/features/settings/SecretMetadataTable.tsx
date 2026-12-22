import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  computeSecretPrecedence,
  type SecretPrecedenceContext,
  type SecretScopeType,
  type SecretWithPrecedence,
} from '@nessie/schemas'

import { Pill, type PillTone } from '../../primitives/Pill'
import type { SecretRecord } from '../../../facades/secrets/hooks'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { EmptyState } from '../../shared/EmptyState'
import { SecretValueReveal } from '../secrets/SecretValueReveal'
import { settingsRevealCopy } from './secret-reveal-settings-copy'

export type SecretsTab = 'active' | 'revoked'

export type SecretRow = SecretWithPrecedence<SecretRecord> & { projectName?: string }

type SecretMetadataTableProps = {
  isLoading: boolean
  /** Opens the edit dialog for a row the viewer may manage. */
  onEdit: (secret: SecretRow) => void
  /** Opens the revoke confirmation for a row the viewer may manage. */
  onRevoke: (secret: SecretRow) => void
  revokingReference: string | null
  /** One page of rows, already resolved and paged by `SecretsPanel`. */
  rows: SecretRow[]
  tab: SecretsTab
}

/** One spelling of each scope, shared with the creation form's picker. */
export const secretScopeLabel = (scope: SecretScopeType, t: (key: string) => string): string =>
  t(`secrets.scopes.${scope}`)

const statusTone: Record<SecretRecord['status'], PillTone> = {
  active: 'success',
  expired: 'warning',
  revoked: 'danger',
}

/**
 * The rows the page shows: every level that reaches the person through the
 * team they are working in — the organisation's, that team's, their session's
 * project's and their own. Another team's never appears —
 * `computeSecretPrecedence` would not resolve it either.
 */
export const reachesViewer = (
  secret: Pick<SecretRecord, 'scopeId' | 'scopeType'>,
  context: SecretPrecedenceContext,
): boolean => {
  if (secret.scopeType === 'organization') return true
  if (secret.scopeType === 'team') return secret.scopeId === context.teamId
  if (secret.scopeType === 'project') return secret.scopeId === context.projectId
  return secret.scopeId === context.userId
}

/**
 * Every row one page shows, in the order it shows them — resolved once, above
 * the tab split, because the panel needs the whole set twice over: for the
 * per-tab counts on the strip and for the slice a page of rows is taken from.
 *
 * Precedence is resolved over every secret the viewer can see and only then
 * filtered; resolving the filtered set would let a page's own narrowing invent
 * a winner that does not apply in reality.
 */
export const resolveSecretRows = (
  secrets: SecretRecord[],
  context: SecretPrecedenceContext,
): SecretRow[] => computeSecretPrecedence(secrets, context)
  .filter((secret) => reachesViewer(secret, context))

/**
 * The vault has already checked the team and each grant. Keep every permitted project
 * in the list, resolving a project's keys in that project. The session's project can
 * change which shared key wins, never which projects a person can see.
 */
export function teamSecretRows(secrets: SecretRecord[], context: SecretPrecedenceContext,
  projects: readonly { id: string; name: string }[]): SecretRow[] {
  const names = new Map(projects.map(project => [project.id, project.name]))
  const shared = secrets.filter(secret => secret.scopeType !== 'project')
  const byProject = new Map<string, SecretRecord[]>()
  for (const secret of secrets) {
    if (secret.scopeType !== 'project') continue
    const group = byProject.get(secret.scopeId) ?? []
    group.push(secret)
    byProject.set(secret.scopeId, group)
  }
  const resolved = new Map<string, SecretRow>()
  const active = computeSecretPrecedence([...shared, ...(byProject.get(context.projectId) ?? [])], context)
  for (const row of active) {
    if (row.scopeType !== 'project' && (row.scopeType !== 'team' || row.scopeId === context.teamId)) {
      resolved.set(row.reference, row)
    }
  }
  for (const [projectId, group] of byProject) {
    const rows = projectId === context.projectId ? active
      : computeSecretPrecedence([...shared, ...group], { ...context, projectId })
    for (const row of rows) {
      if (row.scopeType === 'project') {
        resolved.set(row.reference, { ...row, projectName: names.get(projectId) ?? projectId })
      }
    }
  }
  return secrets.flatMap(secret => resolved.get(secret.reference) ?? [])
}

/** The tab a row belongs under: Active holds live secrets, Revoked the rest. */
export const secretMatchesTab = (secret: SecretRow, tab: SecretsTab): boolean =>
  tab === 'active' ? secret.status === 'active' : secret.status !== 'active'

type CopySecretMetadataButtonProps = {
  label: string
  value: string
}

const CopySecretMetadataButton = ({ label, value }: CopySecretMetadataButtonProps) => {
  const { t } = useTranslation('settings')
  const feedbackId = useId()
  const [feedback, setFeedback] = useState<'copied' | 'error' | null>(null)

  useEffect(() => {
    if (!feedback) return undefined
    const timer = window.setTimeout(() => setFeedback(null), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard is unavailable')
      await navigator.clipboard.writeText(value)
      setFeedback('copied')
    } catch {
      setFeedback('error')
    }
  }

  const buttonLabel = t(feedback === 'copied' ? 'secrets.copyCopied' : feedback === 'error' ? 'secrets.copyFailed' : 'secrets.copyLabel', { label })
  // The visible label is just "Copy": the column header beside it already says
  // *what* is being copied, and spelling it out twice per row pushed the
  // Where-it-comes-from and Actions columns off the side of a 1440px viewport. The full
  // sentence stays in the accessible name and the tooltip.
  const visibleLabel = feedback === 'copied'
    ? t('secrets.copied')
    : feedback === 'error'
      ? t('common.retry')
      : t('secrets.copy')
  const message = feedback === 'copied'
    ? t('secrets.copiedMessage', { label })
    : feedback === 'error'
      ? t('secrets.copyFailed', { label })
      : ''

  return (
    <>
      <button
        aria-describedby={feedback ? feedbackId : undefined}
        aria-label={buttonLabel}
        className="admin-button admin-button-secondary admin-button-compact shrink-0"
        onClick={() => void copy()}
        title={buttonLabel}
        type="button"
      >
        {visibleLabel}
      </button>
      <span aria-live="polite" className="sr-only" id={feedbackId}>{message}</span>
    </>
  )
}

const MetadataCell = ({ label, maxWidth, value }: { label: string; maxWidth?: string; value: string }) => (
  <div className="flex min-w-0 items-center gap-2">
    <code className={['min-w-0 truncate font-mono text-sm text-[color:var(--tx)]', maxWidth].filter(Boolean).join(' ')}
      title={value}>{value}</code>
    <CopySecretMetadataButton label={label} value={value} />
  </div>
)

/**
 * The key; under it the login details a person keeps beside it; and, on a
 * live key the viewer may manage, its value behind Show and Copy. The server
 * refuses everyone else, so nobody else is offered them.
 */
const KeyCell = ({ revealable, secret }: { revealable: boolean; secret: SecretRow }) => {
  const { t } = useTranslation('settings')
  const details = [secret.userName, secret.webAddress].filter(Boolean).join(' · ')
  return (
    <div className="grid min-w-0 gap-1">
      <MetadataCell label={t('secrets.secretKey')} value={secret.name} />
      {details ? <span className="max-w-[16rem] truncate text-xs text-[color:var(--tx3)]" title={details}>{details}</span> : null}
      {revealable && secret.viewerMayManage ? (
        <SecretValueReveal className="max-w-[22rem]" copy={settingsRevealCopy(t, secret.name)}
          reference={secret.reference} />
      ) : null}
    </div>
  )
}

const PrecedenceCell = ({ secret }: { secret: SecretRow }) => {
  const { t } = useTranslation('settings')
  if (secret.lockedBy) {
    return (
      <span className="text-sm text-[color:var(--tx3)]">
        {t('secrets.lockedBy', { scope: secretScopeLabel(secret.lockedBy.scopeType, t).toLowerCase() })}
      </span>
    )
  }
  if (secret.isEffective) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Pill radius="chip" size="sm" tone="success" uppercase={false}>{t('secrets.effective')}</Pill>
        {secret.locked ? (
          <Pill radius="chip" size="sm" tone="muted" uppercase={false}>{t('secrets.locked')}</Pill>
        ) : null}
      </span>
    )
  }
  if (secret.overriddenBy) {
    return (
      <span className="text-sm text-[color:var(--tx3)]">
        {t('secrets.overriddenBy', { scope: secretScopeLabel(secret.overriddenBy.scopeType, t).toLowerCase() })}
      </span>
    )
  }
  return <span className="text-sm text-[color:var(--tx3)]">—</span>
}

/**
 * Metadata only: a secret value is not part of `SecretRecord`, so this table can
 * safely expose the key and opaque reference people need for later binding.
 *
 * It owns its own frame (`DataTable`) and is never wrapped in a card — the
 * design system's no-nesting rule, which this surface used to break by putting
 * the table inside an `admin-card` with its own header.
 *
 * A row pinned by a lock above is shown and dimmed rather than hidden, the same
 * bargain `ScopedSettingGate` strikes for a single control: hiding it would
 * leave somebody wondering where their credential went. Its Revoke button stays
 * live, because a secret you can no longer use is still one you may want gone.
 */
export const SecretMetadataTable = ({
  isLoading,
  onEdit,
  onRevoke,
  revokingReference,
  rows,
  tab,
}: SecretMetadataTableProps) => {
  const { t } = useTranslation('settings')

  const active = tab === 'active'
  const columns: (DataTableColumn<SecretRow> | null)[] = [
    {
      header: t('secrets.secretKey'),
      key: 'name',
      render: (secret) => <KeyCell revealable={active} secret={secret} />,
    },
    {
      header: t('secrets.reference'),
      key: 'reference',
      render: (secret) => <MetadataCell label={t('secrets.reference')} value={secret.reference} />,
      width: '13rem',
    },
    {
      header: t('secrets.scope'),
      key: 'scope',
      render: (secret) => [secretScopeLabel(secret.scopeType, t), secret.projectName].filter(Boolean).join(' · '),
      secondary: true,
      width: '7rem',
    },
    active ? {
      header: t('secrets.whereFrom'),
      key: 'precedence',
      render: (secret) => <PrecedenceCell secret={secret} />,
      secondary: true,
      width: '10rem',
    } : {
      // Revoked and expired are different facts and the tab holds both; on the
      // Active tab the tab itself is the status and a column would only repeat it.
      header: t('secrets.status'),
      key: 'status',
      render: (secret) => (
        <Pill radius="chip" size="sm" tone={statusTone[secret.status]} uppercase={false}>
          {t(`secrets.statuses.${secret.status}`)}
        </Pill>
      ),
    },
    active ? {
      align: 'right',
      header: t('secrets.actions'),
      key: 'actions',
      render: (secret) => (secret.viewerMayManage ? (
        <div className="flex flex-wrap justify-end gap-2">
          <button
            aria-label={t('secrets.editTitle', { name: secret.name })}
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => onEdit(secret)}
            type="button"
          >
            {t('secrets.edit')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={revokingReference === secret.reference}
            onClick={() => onRevoke(secret)}
            type="button"
          >
            {revokingReference === secret.reference ? t('secrets.revoking') : t('secrets.revoke')}
          </button>
        </div>
      ) : null),
      width: '9.5rem',
    } : null,
  ]

  return (
    <DataTable
      columns={columns.filter((column): column is DataTableColumn<SecretRow> => column !== null)}
      empty={<EmptyState>{t(`secrets.empty.${tab}`)}</EmptyState>}
      expandable={false}
      // Fixed widths keep Actions in view beside a settings sidebar; the key
      // takes the rest, and long names, references and details truncate.
      layout="fixed"
      label={t('secrets.table')}
      loading={isLoading}
      minWidth="52rem"
      rowClassName={(secret) => (secret.lockedBy ? 'opacity-60' : undefined)}
      rowKey={(secret) => secret.reference}
      rows={rows}
      skeletonRows={4}
    />
  )
}
