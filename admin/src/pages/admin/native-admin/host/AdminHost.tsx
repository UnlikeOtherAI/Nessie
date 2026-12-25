import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { nativeAdminPage, presentedAdminAddress } from '@nessie/screen-bar'
import { QueryClientProvider } from '@tanstack/react-query'
import { getBaseUrl } from '../../../../lib/api-client'
import { finishNativeConsent, requestNativeConsentRefresh } from '../../../../lib/native-consent-return'
import { AdminPresentation, type AdminPublisher } from '../../../../lib/native-admin-presentation'
import { activateTeamContent, retireTeamContent } from '../../../../lib/team-content-context'
import { isSettingsPathVisible } from '../../../../layouts/admin-shell/settings-nav-items'
import { useMyAvatarRevision } from '../../../../facades/auth/hooks'
import { useTeamAvatarRevision } from '../../../../facades/team/hooks'
import { useLocalBackRegistry } from '../../../../navigation/LocalBackContext'
import { RedirectRoute } from '../../../../navigation/RedirectRoute'
import { useRedirect } from '../../../../navigation/redirect'
import { AgentIdentityProvider } from '../../../../providers/AgentIdentityProvider'
import { ApiClientProvider } from '../../../../providers/ApiClientProvider'
import { AuthSessionContext } from '../../../../providers/auth-session-context'
import { adminQueryClient } from '../../../../providers/QueryProvider'
import { TeamQueryProvider } from '../../../../providers/TeamQueryProvider'
import { AdminContent } from '../AdminContent'
import NativeAdmin from '../NativeAdmin'
import type { AdminHostModule, AdminHostProps } from './contract'
import { addressOf } from './host-history'
import { HostBoundary } from './HostBoundary'
import { useHostLanguage } from './host-language'
import { HostPreferences } from './HostPreferences'
import { HostRouter } from './HostRouter'
import { useHostSession } from './useHostSession'
import { useLatest } from './useLatest'

/**
 * Runs the Admin controllers without a page. It renders no element: the controllers
 * publish their screens as data, and Swift and Kotlin draw them.
 */
function AdminHost(props: AdminHostProps) {
  const { session, services, language } = props
  const { fault } = services
  const reportLanguage = useCallback((error: unknown) => fault(error, 'language'), [fault])
  const worded = useHostLanguage(language, reportLanguage)
  const admitted = useTeamContent(props)
  if (!worded || admitted !== session.generation) return null
  return <SignedInHost key={session.generation} {...props} />
}

/** Opens the content boundary every private read is checked against, before a controller can read. */
function useTeamContent({ session }: AdminHostProps): string | null {
  const { generation, me } = session
  const [admitted, setAdmitted] = useState<string | null>(null)
  const userId = me.user.id
  const { organizationId, teamId } = me.context
  useLayoutEffect(() => {
    activateTeamContent({ apiOrigin: getBaseUrl(), userId, organizationId, teamId })
    setAdmitted(generation)
    return retireTeamContent
  }, [generation, organizationId, teamId, userId])
  return admitted
}

function SignedInHost(props: AdminHostProps) {
  const { entry, language, services, session } = props
  return (
    <QueryClientProvider client={adminQueryClient}>
      <AuthSessionContext.Provider value={useHostSession(session, services)}>
        <ApiClientProvider>
          <TeamQueryProvider>
            <HostPreferences language={language} services={services}>
              <AgentIdentityProvider>
                <HostRouter entry={entry} services={services}>
                  <Screen {...props} />
                </HostRouter>
              </AgentIdentityProvider>
            </HostPreferences>
          </TeamQueryProvider>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>
  )
}

function Screen({ attach, entry, publish, services, session }: AdminHostProps) {
  const { fault } = services
  const location = useLocation()
  const shown = presentedAdminAddress(addressOf(location))
  const page = nativeAdminPage(shown)
  // Native code draws a snapshot only when it names the very address its screen was opened with.
  const address = shown === presentedAdminAddress(entry.address) ? entry.address : shown
  const registry = useLocalBackRegistry()
  const redirect = useLatest(useRedirect())
  const presentation = useMemo(() => new AdminPresentation(address), [address])
  // Children publish in their own layout effects, which run first, so this sends a complete screen.
  useLayoutEffect(() => {
    const disconnect = presentation.connect(publish)
    attach({
      perform: value => presentation.perform(value),
      back: () => {
        const owner = registry?.getSnapshot().active
        owner?.onBack()
        return Boolean(owner)
      },
      consentReturned: callbackUrl => {
        const result = finishNativeConsent(callbackUrl)
        if (!result) return false
        if (result.connected) requestNativeConsentRefresh()
        const state = result.retryReturnPath ? { consentReturnPath: result.retryReturnPath } : undefined
        redirect()(result.path, { state })
        return true
      },
      refresh: async () => {
        // Every query the mounted controllers use, as the web's pull to refresh refetches the page it is on.
        await adminQueryClient.refetchQueries({ type: 'active' })
        presentation.reread()
      },
    })
    return () => { disconnect(); attach(null) }
  }, [attach, presentation, publish, redirect, registry])
  const report = useCallback((error: unknown) => fault(error, 'render'), [fault])
  useReplacedPicture('team', useTeamAvatarRevision(), services)
  useReplacedPicture('person', useMyAvatarRevision(), services)
  if (!page) return null
  // A guest has no work accounts and no computers of the team's.
  if (location.pathname.startsWith('/settings/') && !isSettingsPathVisible(location.pathname, {
    billingAvailable: true, guest: session.me.context.standing === 'guest',
  })) return <RedirectRoute to="/settings/profile" />
  // Creating a template replaces the draft address while its first test run is starting.
  // Keep that editor mounted. Every other screen starts again for another path.
  const screen = page === 'workflowDesigner' || page === 'newWorkflow' ? 'workflow' : location.pathname
  return (
    <HostBoundary key={session.generation + screen} report={report}
      fallback={retry => <Failed publish={presentation.publish} retry={retry} />}>
      <Suspense fallback={null}>
        <NativeAdmin page={page} publish={presentation.publish} />
      </Suspense>
    </HostBoundary>
  )
}

/** The app draws these pictures too, and only this says that one is another now. */
function useReplacedPicture(whose: 'person' | 'team', revision: number, services: AdminHostProps['services']) {
  const reported = useRef(revision)
  useEffect(() => {
    if (reported.current === revision) return
    reported.current = revision
    services.pictureChanged(whose)
  }, [revision, services, whose])
}

function Failed({ publish, retry }: AdminPublisher & { retry: () => void }) {
  const { t } = useTranslation('common')
  return <AdminContent title="" publish={publish} items={[
    { id: 'error', kind: 'notice', tone: 'danger', label: t('forms.actionFailed') },
    { id: 'retry', kind: 'button', label: t('retry'), run: retry },
  ]} />
}

const host: AdminHostModule = { AdminHost, forget: () => adminQueryClient.clear() }

export default host
