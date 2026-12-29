import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { AppConnectionSummaryRecord, AppDetailRecord } from '@nessie/schemas'
import { AppConnectDialog } from '../components/features/apps/AppConnectDialog'
import { AppDetailHero } from '../components/features/apps/AppDetailHero'
import { AppDetailTabs } from '../components/features/apps/AppDetailTabs'
import { AppEditDialog } from '../components/features/apps/AppEditDialog'
import { AppIcon } from '../components/features/apps/AppIcon'
import type { AppConnectScopeChoice } from '../components/features/apps/app-connect-scope'
import { QueryState } from '../components/shared/QueryState'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { FormError } from '../components/shared/FormActions'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { appText } from '../i18n/apps'
import {
  appCanBeRemoved,
  appDetailTabIds,
  appDetailTabs,
  appNotFoundMessage,
} from '../components/features/apps/app-detail-view'
import { useRemoveAppConnections } from '../facades/apps/connection-hooks'
import { useApp } from '../facades/apps/hooks'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { formErrorMessage } from '../facades/forms/form-errors'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useConsumedIntents } from '../navigation/intent'
import { useRedirect } from '../navigation/redirect'
import { useTabParam } from '../navigation/useTabParam'

const CONNECT_INTENT = ['connect'] as const

/**
 * One app, as a full page at `/admin/apps/:slug`: About · Connect · Accounts ·
 * Agents with access, and Manage for an organisation's administrators.
 *
 * A page rather than a drawer, for the reason the agent page settled on the
 * same shape: a connected app is a durable object with durable substates
 * (accounts, agent access), so every one of them has to survive a refresh, work
 * in browser history, and be pasteable to a teammate.
 *
 * It is also where a person reviews and confirms a connection. Every Apps
 * doorway opens the one shared dialog before it can create an account, so the
 * person sees the app's stated authentication requirements and its audience
 * before the server is contacted.
 */
const useAppDetail = (app: AppDetailRecord | undefined) => {
  const administers = useIsOrganizationAdmin()
  const [connectScope, setConnectScope] = useState<AppConnectScopeChoice | null>(null)
  const [reconnecting, setReconnecting] = useState<AppConnectionSummaryRecord | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [removeTargets, setRemoveTargets] = useState<readonly string[] | null>(null)
  const removeApp = useRemoveAppConnections()
  const viewer = useMemo(() => ({ administers }), [administers])
  // Called before the loading/absent early returns, as every hook must be.
  // With no app yet the offered list is empty, so `?tab=` reads as About
  // until the record arrives and then resolves against the real tabs.
  const tabIds = useMemo(
    () => (app ? appDetailTabIds(appDetailTabs(app, viewer)) : []),
    [app, viewer],
  )
  // The tab lives in the URL so `?tab=accounts` is linkable, and it is written
  // with `replace` so flipping tabs never enters history
  // (docs/navigation/overview.md §1, "Tab hosts").
  const [activeTab, selectTab] = useTabParam('tab', tabIds, 'about')

  // A custom app's address is checked before it arrives here. Its first
  // connection still waits for this explicit review, so `?connect=true` opens
  // the dialog but never starts a connection by itself.
  // A built-in app connects on its connector's Integrations page, so a
  // connect link to one goes there instead of opening the dialog.
  const { pending: connectPending, serial: connectSerial, values: { connect } } = useConsumedIntents(CONNECT_INTENT)
  const lastConnect = useRef(0)
  const redirect = useRedirect()
  useEffect(() => {
    if (connectPending || connect !== 'true' || !app?.availableForNewConnections) return
    if (lastConnect.current === connectSerial) return
    lastConnect.current = connectSerial
    if (app.integrationPath) redirect(app.integrationPath)
    else setConnectScope('user')
  }, [app?.availableForNewConnections, app?.integrationPath, connect, connectPending, connectSerial, redirect])

  // A refresh can add an account or withdraw the right to remove one. Do
  // not let an open confirmation silently change which accounts it covers.
  const reviewMatches = Boolean(removeTargets && activeTab === 'accounts' && app && appCanBeRemoved(app)
    && app.connections.length === removeTargets.length
    && app.connections.every(({ id }) => removeTargets.includes(id)))
  const removeOpen = reviewMatches || removeApp.isPending
  useEffect(() => {
    if (!removeOpen) setRemoveTargets(null)
  }, [removeOpen])
  const reviewRemoval = () => {
    if (!app || !appCanBeRemoved(app) || removeApp.isPending) return
    removeApp.reset()
    setRemoveTargets(app.connections.map(({ id }) => id))
  }
  const closeRemove = () => { if (!removeApp.isPending) setRemoveTargets(null) }
  const remove = () => {
    if (!reviewMatches || !removeTargets || removeApp.isPending) return
    removeApp.mutate(removeTargets, { onSettled: () => setRemoveTargets(null) })
  }
  return { viewer, activeTab, selectTab, connectScope, setConnectScope, reconnecting,
    setReconnecting, editOpen, setEditOpen, removeOpen, reviewRemoval, removeApp, closeRemove, remove }
}

export const AppDetailPage = () => {
  const { slug } = useParams<{ slug?: string }>()
  const query = useApp(slug)
  const missing = query.error instanceof ApiClientError && query.error.status === 404
  // Keep a pending Connect intent through Retry for this app only. A 404
  // withdraws the cached listing and any open account actions with it.
  return <AppDetail key={`${slug}:${missing}`} missing={missing} query={query} />
}

const AppDetail = ({ missing, query }: { missing: boolean; query: ReturnType<typeof useApp> }) => {
  const { t } = useTranslation('apps')
  const navigate = useOpenRoute()
  const app = missing ? undefined : query.data
  const phoneNavigation = usePhoneNavigation()
  const {
    viewer, activeTab, selectTab, connectScope, setConnectScope, reconnecting, setReconnecting,
    editOpen, setEditOpen, removeOpen, reviewRemoval, removeApp, closeRemove, remove,
  } = useAppDetail(app)
  // Apps owns this detail's immediate parent, and every layout resolves Back
  // through the shell's one ledger-aware action (docs/navigation/overview.md
  // §4) — the labelled Apps doorway, an edge swipe and Android hardware Back
  // included. Navigating to a bare `/admin/apps` instead, as the wide layouts used
  // to, threw away the state the catalogue keeps in its URL: someone who
  // switched to All, opened a card and pressed Back landed on a `/admin/apps` with
  // no `?filter=`, which the page then answered with the remembered view. A
  // pop returns to the exact entry the person left. Outside the shell (a page
  // rendered in isolation) the declared parent is all there is.
  const backToList = () => {
    if (phoneNavigation) {
      phoneNavigation.performBack()
      return
    }
    void navigate('/admin/apps')
  }

  // One header for every state of this screen — loading, not found, and the
  // app itself — so Back never disappears with the content. On a wide layout
  // this control is the page's own, because Apps owns this detail's parent;
  // on a phone the shared doorway renders it. Both run the same resolver.
  const header = (
    <ScreenHeader
      backLabel={t('detail.back')}
      leading={app ? <AppIcon displayName={app.displayName} iconUrl={app.iconUrl} size="card" /> : undefined}
      actions={app?.canCurate ? [{ id: 'edit-app', label: appText('curation.edit'),
        onSelect: () => setEditOpen(true), icon: 'pencil', priority: 1 }] : undefined}
      onBack={backToList}
      title={app?.displayName ?? appText('detail.app')}
    />
  )

  if (!app || (query.isError && !removeApp.isIdle)) {
    return (
      <div className="flex h-full min-w-0 flex-col overflow-x-hidden">
        {header}
        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-[var(--page-gutter)] pb-8">
          <QueryState
            className="py-16"
            emptyLabel={appNotFoundMessage(false)}
            errorLabel={t('mandatory.loadError')}
            isEmpty
            loadingLabel={appNotFoundMessage(true)}
            loadingVariant="detail"
            query={{ isError: query.isError && !missing, isLoading: query.isPending, refetch: query.refetch }}
          >
            {() => null}
          </QueryState>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-w-0 flex-col overflow-x-hidden">
      {header}
      {/*
        Full-bleed to match /admin/apps and the agent page. The reading
        measure that a centred column was providing belongs on the prose
        itself — AppDetailHero caps its description — not on the whole page,
        which also has to hold a capability table and an accounts list that
        genuinely want the width.
      */}
      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="grid min-w-0 w-full gap-6 px-[var(--page-gutter)] pb-10">
          <AppDetailHero app={app} onConnect={() => setConnectScope('user')} />
          {removeApp.isError && activeTab === 'accounts' ? (
            <FormError>{formErrorMessage(removeApp.error, appText('detail.removeError'))}</FormError>
          ) : null}
          <AppDetailTabs
            activeTab={activeTab}
            app={app}
            onConnect={setConnectScope}
            onReconnect={(connection) => setReconnecting(connection)}
            onRemoveAll={reviewRemoval}
            onSelectTab={selectTab}
            removing={removeApp.isPending}
            viewer={viewer}
          />
        </div>
      </div>
      <AppConnectDialog
        app={app}
        initialScope={connectScope ?? 'user'}
        onClose={() => {
          setConnectScope(null)
          setReconnecting(null)
        }}
        open={(connectScope !== null && app.availableForNewConnections) || reconnecting !== null}
        reconnectConnection={reconnecting}
      />
      {app.canCurate ? <AppEditDialog app={app} open={editOpen} onClose={() => setEditOpen(false)} /> : null}
      <ConfirmDialog
        body={appText('detail.removeBody')}
        cancelLabel={t('connect.cancel')}
        confirmLabel={removeApp.isPending ? appText('detail.removing') : appText('detail.removeAllAccounts')}
        destructive
        onCancel={closeRemove}
        onConfirm={remove}
        open={removeOpen}
        pending={removeApp.isPending}
        title={appText('detail.removeTitle', { name: app.displayName })}
      />
    </div>
  )
}
