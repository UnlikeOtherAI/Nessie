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
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { EmptyState } from '../../shared/EmptyState'

/** Which of the three Secrets pages this table is rendering. */
export type SecretPageScope = 'personal' | 'team' | 'organization'

export type SecretsTab = 'active' | 'revoked'

export type SecretRow = SecretWithPrecedence<SecretRecord>

type SecretMetadataTableProps = {
  isLoading: boolean
  onRevoke: (reference: string) => void
  /** The page's own level, which decides whether a Scope column earns its place. */
  pageScope: SecretPageScope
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

const statusLabel: Record<SecretRecord['status'], string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Revoked',
}

const emptyCopy: Record<SecretPageScope, Record<SecretsTab, string>> = {
  organization: {
    active: 'No organisation keys yet. Use “Add a key” to add one everybody inherits.',
    revoked: 'No organisation key has been revoked.',
  },
  personal: {
    active: 'No keys reach you yet. Use “Add a key” to save one of your own.',
    revoked: 'Nothing here has been revoked.',
  },
  team: {
    active: 'No keys reach this team yet. Use “Add a key” to add one.',
    revoked: 'No key in this team has been revoked.',
  },
}

/**
 * The rows one page shows. Each level sees itself and everything above it,
 * because that is the whole point of the cascade: the organisation page is the
 * base and shows only its own, a team also carries what the organisation set,
 * and a person carries all three. A team a viewer does not belong to never
 * appears — `computeSecretPrecedence` would not resolve it either.
 */
export const belongsToSecretsPage = (
  secret: Pick<SecretRecord, 'scopeId' | 'scopeType'>,
  pageScope: SecretPageScope,
  context: SecretPrecedenceContext,
): boolean => {
  if (secret.scopeType === 'organization') return true
  if (pageScope === 'organization') return false
  if (secret.scopeType === 'team') return secret.scopeId === context.teamId
  if (pageScope === 'team') return false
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
  pageScope: SecretPageScope,
  context: SecretPrecedenceContext,
): SecretRow[] => computeSecretPrecedence(secrets, context)
  .filter((secret) => belongsToSecretsPage(secret, pageScope, context))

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

const MetadataCell = ({ label, value }: { label: string; value: string }) => (
  <div className="flex min-w-0 items-center gap-2">
    <code className="min-w-0 truncate font-mono text-sm text-[color:var(--tx)]" title={value}>{value}</code>
    <CopySecretMetadataButton label={label} value={value} />
  </div>
)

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
  onRevoke,
  pageScope,
  revokingReference,
  rows,
  tab,
}: SecretMetadataTableProps) => {
  const { t } = useTranslation('settings')
  const [pendingRevoke, setPendingRevoke] = useState<SecretRow | null>(null)

  const active = tab === 'active'
  const columns: (DataTableColumn<SecretRow> | null)[] = [
    {
      header: 'Key',
      key: 'name',
      render: (secret) => <MetadataCell label="Key" value={secret.name} />,
    },
    {
      header: t('secrets.reference'),
      key: 'reference',
      render: (secret) => <MetadataCell label="Reference" value={secret.reference} />,
    },
    // The organisation page is a single level, so every row would read
    // "Organisation" — the page title already says it.
    pageScope === 'organization' ? null : {
      header: t('secrets.scope'),
      key: 'scope',
      render: (secret) => secretScopeLabel(secret.scopeType, t),
      secondary: true,
    },
    active ? {
      header: 'Where it comes from',
      key: 'precedence',
      render: (secret) => <PrecedenceCell secret={secret} />,
      secondary: true,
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
      render: (secret) => (
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={revokingReference === secret.reference}
          onClick={() => setPendingRevoke(secret)}
          type="button"
        >
          {revokingReference === secret.reference ? t('secrets.revoking') : t('secrets.revoke')}
        </button>
      ),
      width: '7rem',
    } : null,
  ]

  return (
    <>
      <DataTable
        columns={columns.filter((column): column is DataTableColumn<SecretRow> => column !== null)}
        empty={<EmptyState>{t(`secrets.empty.${pageScope}.${tab}`)}</EmptyState>}
        expandable={false}
        label="Keys table"
        loading={isLoading}
        minWidth="46rem"
        rowClassName={(secret) => (secret.lockedBy ? 'opacity-60' : undefined)}
        rowKey={(secret) => secret.reference}
        rows={rows}
        skeletonRows={4}
      />

      <ConfirmDialog
        body={pendingRevoke ? t('secrets.revokeConfirmation', { name: pendingRevoke.name }) : undefined}
        confirmLabel={t('secrets.revoke')}
        destructive
        onCancel={() => setPendingRevoke(null)}
        onConfirm={() => {
          if (pendingRevoke) onRevoke(pendingRevoke.reference)
          setPendingRevoke(null)
        }}
        open={pendingRevoke !== null}
        title="Revoke this key?"
      />
    </>
  )
}
