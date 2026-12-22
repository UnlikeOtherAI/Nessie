import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CreateSecretDialog } from '../../components/features/settings/CreateSecretDialog'
import { EditSecretDialog } from '../../components/features/settings/EditSecretDialog'
import {
  teamSecretRows,
  secretMatchesTab,
  SecretMetadataTable,
  type SecretRow,
  type SecretsTab,
} from '../../components/features/settings/SecretMetadataTable'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { InlineSwitch } from '../../components/shared/InlineSwitch'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useProjects } from '../../facades/projects/hooks'
import {
  useCreateSecret,
  useRevokeSecret,
  useSecrets,
} from '../../facades/secrets/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTabParam } from '../../navigation/useTabParam'
import { FeedbackBanner, type SettingsFeedback } from './FeedbackBanner'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'

const SECRETS_TABS = ['active', 'revoked'] as const

type SecretsPanelProps = {
  /** The screen hosting this panel, whose own strip takes the header's. */
  host?: SettingsTabHostProps
}

export type SecretsPageWindow = {
  /** The page actually shown, which is not always the page that was stored. */
  page: number
  pageCount: number
  /** "1–25 of 40", or "No secrets" when the tab holds none. */
  label: string
  /** The slice bounds for `Array.prototype.slice`. */
  start: number
  end: number
}

/**
 * Which rows one page of a tab shows, and what its footer says.
 *
 * The stored page is clamped on read rather than written back clamped:
 * revoking the last secret on the final page moves it to the other tab, and a
 * stored page past the end would draw an empty table under a live Previous
 * button with nothing behind it. Reading it this way also means returning to a
 * tab lands on the page the reader left, whenever that page still exists.
 */
export const secretsPageWindow = (
  total: number,
  storedPage: number,
  pageSize: number,
): SecretsPageWindow => {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(storedPage, 0), pageCount - 1)
  const start = page * pageSize
  const end = Math.min(start + pageSize, total)
  return {
    end,
    label: total === 0 ? 'No keys' : `${start + 1}–${end} of ${total}`,
    page,
    pageCount,
    start,
  }
}

/**
 * The one Secrets page, Security › Access keys: every key that reaches the
 * person — the organisation's, the team's they are working in, their
 * project's and their own — in one list that says whose each is. It is laid
 * out like the Agents list, which is the admin's reference for a tabbed list:
 * one header carrying the title, the description, the action and the tab
 * strip with its counts; the bare table alone in the scroll area; and the
 * shared `PaginationFooter` pinned under it.
 *
 * There is no organisation's copy of the page and no choice of whose keys to
 * show. "Add a key" asks who the key is for and offers what the viewer's role
 * may save: their own for anybody, and a project's, the team's or the whole
 * organisation's for an organisation owner or admin. Another team's keys are
 * reached by switching team.
 *
 * **Paging is client-side, as it is on Agents.** `GET /api/v1/workflows/secrets` returns
 * every secret the viewer can see in one response and must: precedence is
 * resolved across the whole cascade, so a server page of rows could not say
 * which of them is the effective one. The footer still carries the shared
 * contract — Page X of Y, the result range and the 10/25/50/100 picker.
 */
export function useSecretsPanel() {
  const { t } = useTranslation('settings')
  const query = useSecrets()
  const { data: secrets = [], isLoading } = query
  const { data: projects = [] } = useProjects()
  const { me } = useAuthSession()
  const userId = me?.user.id ?? ''
  // The cascade is resolved through the team the person is working in.
  const teamId = me?.context.teamId ?? ''
  const projectId = me?.context.projectId ?? ''
  const createSecret = useCreateSecret()
  const revokeSecret = useRevokeSecret()
  // `status`, not `tab`: "Show revoked" narrows the list rather than switching
  // a section, and a host keeps `tab` for its own strip.
  const [tab, setTab] = useTabParam('status', SECRETS_TABS, 'active')
  const [createOpen, setCreateOpen] = useState(false)
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<SecretRow | null>(null)
  const [editing, setEditing] = useState<SecretRow | null>(null)
  // Per tab, so switching strips does not land a reader on page 4 of a list
  // that has one page, and returning to a tab keeps the page they left on.
  const [pageByTab, setPageByTab] = useState<Record<SecretsTab, number>>({ active: 0, revoked: 0 })
  const [pageSize, setPageSize] = usePageSizePreference('access-keys')
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()

  const rowsByTab = useMemo(() => {
    const resolved = teamSecretRows(secrets, { projectId, teamId, userId }, projects)
    return {
      active: resolved.filter((secret) => secretMatchesTab(secret, 'active')),
      revoked: resolved.filter((secret) => secretMatchesTab(secret, 'revoked')),
    }
  }, [projectId, projects, secrets, teamId, userId])

  const tabRows = rowsByTab[tab]
  const { end, page, pageCount, start } = secretsPageWindow(
    tabRows.length,
    pageByTab[tab],
    pageSize,
  )
  const pageRows = tabRows.slice(start, end)

  return { query, t, me, teamId, projects, createSecret, revokeSecret, tab, setTab, createOpen, setCreateOpen, feedback,
    setFeedback, pendingRevoke, setPendingRevoke, editing, setEditing, setPageByTab, pageSize, setPageSize,
    viewerIsOrganizationAdmin, tabRows, end, page, pageCount, start, pageRows, isLoading }
}

export const SecretsPanel = ({ host }: SecretsPanelProps) => {
  const { t, me, teamId, projects, createSecret, revokeSecret, tab, setTab, createOpen, setCreateOpen, feedback,
    setFeedback, pendingRevoke, setPendingRevoke, editing, setEditing, setPageByTab, pageSize, setPageSize,
    viewerIsOrganizationAdmin, tabRows, end, page, pageCount, start, pageRows, isLoading } = useSecretsPanel()
  // Revoked keys are rarely looked at: one switch at the end of the tab row, not a tab of their own.
  const tabsRow = (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      {host?.tabs ?? <span />}
      <InlineSwitch
        checked={tab === 'revoked'}
        label={t('secrets.showRevoked')}
        onChange={(checked) => setTab(checked ? 'revoked' : 'active')}
      />
    </div>
  )

  return (
    <SettingsPanel
      actions={[
        {
          id: 'new-secret',
          label: t('secrets.addKey'),
          onSelect: () => {
            setFeedback(null)
            setCreateOpen(true)
          },
          primary: true,
          priority: 100,
        } satisfies PageHeaderAction,
      ]}
      eyebrow={t('common.user')}
      host={{ ...host, tabs: tabsRow, title: host?.title ?? t('secrets.title') }}
      footer={
        // Always visible, as on Agents: an empty or single-page tab keeps its
        // size control, and the table above it does not jump as pages change.
        <PaginationFooter
          canNext={page < pageCount - 1}
          canPrevious={page > 0}
          label={tabRows.length === 0 ? t('secrets.noSecrets') : t('secrets.pageRange', { start: start + 1, end, count: tabRows.length })}
          onPageChange={(next) => setPageByTab((previous) => ({ ...previous, [tab]: next }))}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPageByTab({ active: 0, revoked: 0 })
          }}
          page={page}
          pageCount={pageCount}
          pageSize={pageSize}
        />
      }
      subtitle={
        <div className="grid gap-1">
          <p className="text-sm text-[color:var(--tx2)]">{t('secrets.intro')}</p>
          <p className="text-sm text-[color:var(--tx3)]">{t('secrets.metadataNotice')}</p>
          <p className="text-sm text-[color:var(--tx3)]">{t('secrets.cascade')}</p>
        </div>
      }
      tabs={tabsRow}
      title={t('secrets.title')}
    >
      <div className="space-y-5">
        <FeedbackBanner feedback={feedback} />
        {/* The table owns its own frame and is never wrapped in a card
            (docs/standards/design-system.md → no nesting), which is also what
            gives the empty state room to breathe rather than pinning it to a
            card's inner edge. */}
        <section>
          <SecretMetadataTable
            isLoading={isLoading}
            onEdit={(secret) => {
              setFeedback(null)
              setEditing(secret)
            }}
            onRevoke={(secret) => setPendingRevoke(secret)}
            revokingReference={revokeSecret.isPending ? revokeSecret.variables : null}
            rows={pageRows}
            tab={tab}
          />
        </section>
      </div>
      <CreateSecretDialog
        onClose={() => setCreateOpen(false)}
        onCreate={(input) => createSecret.mutateAsync(input)}
        onSaved={() => {
          setCreateOpen(false)
          setFeedback({ kind: 'success', message: t('secrets.saved') })
        }}
        open={createOpen}
        pending={createSecret.isPending}
        projects={projects}
        scopeIds={{ organization: me?.context.organizationId ?? '', team: teamId }}
        viewerIsOrganizationAdmin={viewerIsOrganizationAdmin}
      />
      {editing ? (
        <EditSecretDialog
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setFeedback({ kind: 'success', message: t('secrets.updated') })
          }}
          secret={editing}
        />
      ) : null}
      <ConfirmMutationDialog
        body={t('secrets.revokeConfirmation', { name: pendingRevoke?.name ?? '' })}
        confirmLabel={t('secrets.revokeSecret')}
        errorFallback={t('secrets.revokeFailed')}
        mutation={revokeSecret}
        onClose={() => setPendingRevoke(null)}
        onSuccess={() => setFeedback({ kind: 'success', message: t('secrets.revoked') })}
        open={pendingRevoke !== null}
        title={t('secrets.revokeKeyTitle')}
        variables={pendingRevoke?.reference ?? null}
      />
    </SettingsPanel>
  )
}
