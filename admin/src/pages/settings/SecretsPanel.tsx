import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  CreateSecretDialog,
  secretCreationScopes,
} from '../../components/features/settings/CreateSecretDialog'
import {
  resolveSecretRows,
  secretMatchesTab,
  SecretMetadataTable,
  type SecretPageScope,
  type SecretsTab,
} from '../../components/features/settings/SecretMetadataTable'
import { AdministratorContact } from '../../components/shared/AdministratorContact'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { TabBar, type TabBarItem } from '../../components/primitives/TabBar'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useProjects } from '../../facades/projects/hooks'
import {
  useCreateSecret,
  useRevokeSecret,
  useSecrets,
} from '../../facades/secrets/hooks'
import { useAdministratorContacts } from '../../facades/users/administrator-contacts'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTabParam } from '../../navigation/useTabParam'
import { FeedbackBanner, type SettingsFeedback } from './FeedbackBanner'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'

const SECRETS_TABS = ['active', 'revoked'] as const

type SecretsPanelProps = {
  /** The screen hosting this panel, whose own strip takes the header's. */
  host?: SettingsTabHostProps
  scope: SecretPageScope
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
 * The single Secrets page, used twice: Saved keys, a person's own and what
 * reaches them, and Keys, the organisation's and the working team's together.
 * It is laid out like the Agents list, which is the admin's reference for a
 * tabbed list: one header carrying the title, the description, the action and
 * the tab strip with its counts; the bare table alone in the scroll area; and
 * the shared `PaginationFooter` pinned under it. The two differ only in which
 * rows they show and what "Add a key" may save.
 *
 * Both read the cascade through the team the person is working in. Keys never
 * names another team: an owner or admin who wants another team's keys switches
 * to that team. Somebody who may not save a shared key still reads what is in
 * force on Keys, and is told whom to ask.
 *
 * **Paging is client-side, as it is on Agents.** `GET /api/secrets` returns
 * every secret the viewer can see in one response and must: precedence is
 * resolved across the whole cascade, so a server page of rows could not say
 * which of them is the effective one. The footer still carries the shared
 * contract — Page X of Y, the result range and the 10/25/50/100 picker.
 */
export const SecretsPanel = ({ host, scope }: SecretsPanelProps) => {
  const { t } = useTranslation('settings')
  const { t: operationsT } = useTranslation('operations')
  const { data: secrets = [], isLoading } = useSecrets()
  const { data: projects = [] } = useProjects()
  const { me } = useAuthSession()
  const userId = me?.user.id ?? ''
  // Both pages resolve the cascade through the team the person is working in.
  const teamId = me?.context.teamId ?? ''
  const projectId = me?.context.projectId ?? ''
  const createSecret = useCreateSecret()
  const revokeSecret = useRevokeSecret()
  // `status`, not `tab`: the strip narrows the list rather than switching a
  // section, and a host keeps `tab` for its own strip.
  const [tab, setTab] = useTabParam('status', SECRETS_TABS, 'active')
  const [createOpen, setCreateOpen] = useState(false)
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<string | null>(null)
  // Per tab, so switching strips does not land a reader on page 4 of a list
  // that has one page, and returning to a tab keeps the page they left on.
  const [pageByTab, setPageByTab] = useState<Record<SecretsTab, number>>({ active: 0, revoked: 0 })
  const [pageSize, setPageSize] = usePageSizePreference(`access-keys:${scope}`)
  const copy = {
    cascade: t(`secrets.cascade.${scope}`),
    eyebrow: t(scope === 'personal' ? 'common.user' : 'organization.organisation'),
    intro: t(`secrets.intro.${scope}`),
    title: t('secrets.title'),
  }
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  // Nothing this viewer may write here means no "Add a key" at all: Keys is
  // then what is in force, read, with whom to ask.
  const canCreate = secretCreationScopes(scope, { viewerIsOrganizationAdmin }).length > 0
  const contacts = useAdministratorContacts(scope === 'team' && !canCreate)

  const rowsByTab = useMemo(() => {
    const resolved = resolveSecretRows(secrets, scope, { projectId, teamId, userId })
    return {
      active: resolved.filter((secret) => secretMatchesTab(secret, 'active')),
      revoked: resolved.filter((secret) => secretMatchesTab(secret, 'revoked')),
    }
  }, [projectId, scope, secrets, teamId, userId])

  const tabRows = rowsByTab[tab]
  const { end, page, pageCount, start } = secretsPageWindow(
    tabRows.length,
    pageByTab[tab],
    pageSize,
  )
  const pageRows = tabRows.slice(start, end)

  const revoke = async (reference: string) => {
    setFeedback(null)
    try {
      await revokeSecret.mutateAsync(reference)
      setFeedback({ kind: 'success', message: t('secrets.revoked') })
      setPendingRevoke(null)
    } catch (caught) {
      setFeedback({ kind: 'error', message: formErrorMessage(caught, t('secrets.revokeFailed')) })
    }
  }

  const tabItems: ReadonlyArray<TabBarItem<SecretsTab>> = SECRETS_TABS.map((value) => ({
    count: rowsByTab[value].length,
    label: t(`secrets.tabs.${value}`),
    value,
  }))
  const statusStrip = (
    <TabBar
      ariaLabel="Key status"
      idPrefix={`secrets-${scope}`}
      items={tabItems}
      onChange={setTab}
      value={tab}
    />
  )

  return (
    <SettingsPanel
      actions={canCreate ? [
        {
          id: 'new-secret',
          label: 'Add a key',
          onSelect: () => {
            setFeedback(null)
            setCreateOpen(true)
          },
          primary: true,
          priority: 100,
        } satisfies PageHeaderAction,
      ] : []}
      eyebrow={copy.eyebrow}
      host={host}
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
          <p className="text-sm text-[color:var(--tx2)]">{copy.intro}</p>
          <p className="text-sm text-[color:var(--tx3)]">{t('secrets.metadataNotice')}</p>
          <p className="text-sm text-[color:var(--tx3)]">{copy.cascade}</p>
        </div>
      }
      tabs={statusStrip}
      title={copy.title}
    >
      <div className="space-y-5">
        {/* A host's own strip takes the header's tabs slot; the status strip
            then leads the body instead of stacking a second bar up there. */}
        {host?.tabs ? statusStrip : null}
        <FeedbackBanner feedback={feedback} />
        {scope === 'team' && !canCreate ? (
          <div className="grid justify-items-start gap-3">
            <AdministratorContact names={contacts} what={operationsT('adminPages.keysRefusal')} />
            <Link className="admin-button admin-button-secondary admin-button-compact" to="/settings/security?tab=keys">
              {operationsT('adminPages.openSavedKeys')}
            </Link>
          </div>
        ) : null}
        {/* The table owns its own frame and is never wrapped in a card
            (docs/standards/design-system.md → no nesting), which is also what
            gives the empty state room to breathe rather than pinning it to a
            card's inner edge. */}
        <section
          aria-labelledby={`secrets-${scope}-tab-${tab}`}
          id={`secrets-${scope}-tabpanel-${tab}`}
          role="tabpanel"
        >
          <SecretMetadataTable
            isLoading={isLoading}
            onRevoke={(reference) => setPendingRevoke(reference)}
            pageScope={scope}
            revokingReference={revokeSecret.isPending ? revokeSecret.variables : null}
            rows={pageRows}
            tab={tab}
          />
        </section>
      </div>
      {canCreate ? (
        <CreateSecretDialog
          onClose={() => setCreateOpen(false)}
          onCreate={(input) => createSecret.mutateAsync(input)}
          onSaved={() => {
            setCreateOpen(false)
            setFeedback({ kind: 'success', message: t('secrets.saved') })
          }}
          open={createOpen}
          pageScope={scope}
          pending={createSecret.isPending}
          projects={projects}
          scopeIds={{ organization: me?.context.organizationId ?? '', team: teamId }}
          viewerIsOrganizationAdmin={viewerIsOrganizationAdmin}
        />
      ) : null}
      <ConfirmDialog
        body={t('secrets.revokeConfirmation', { name: pendingRevoke ?? '' })}
        confirmLabel={t('secrets.revokeSecret')}
        destructive
        onCancel={() => setPendingRevoke(null)}
        onConfirm={() => {
          if (pendingRevoke) void revoke(pendingRevoke)
        }}
        open={pendingRevoke != null}
        pending={revokeSecret.isPending}
        title={t('secrets.revokeKeyTitle')}
      />
    </SettingsPanel>
  )
}
