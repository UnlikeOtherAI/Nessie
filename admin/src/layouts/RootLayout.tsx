import { NativeKelpieBridge } from '../bridges/NativeKelpieBridge';
import { lazy, Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { ExternalAuthRouterBridge } from '../bridges/ExternalAuthRouterBridge';
import { DirectDesktopUpdatePrompt } from '../bridges/DirectDesktopUpdatePrompt';
import { NativeAdminUpdatePrompt } from '../components/shared/NativeAdminUpdatePrompt';
import { IncomingCallProvider } from '../providers/IncomingCallProvider';
import { NativeShellBridge } from '../bridges/NativeShellBridge';
import { ShakeFeedbackProvider } from '../providers/ShakeFeedbackContext';
import { TenantReturnHandoff } from './tenant/TenantReturnHandoff';
import { ProductUsageProvider } from '../providers/ProductUsageProvider';

import { isNativeShell } from '../lib/tenant-navigation'
import { parseTenantReturn, readTenantReturn } from '../lib/tenant-return'
import { hasProgramTeamBinding, programApprovalTeam } from '../lib/program-approval-team'
import { signInContinuationOf } from '../navigation/sign-in-continuation'
import { EntryHold } from '../providers/EntryStageProvider'

const ProgramBrowserEntry = lazy(() => import('./tenant/ProgramBrowserEntry')
  .then(module => ({ default: module.ProgramBrowserEntry })))

// Wraps every route (including /login and /bootstrap) so the native shell bridge
// reports the route on all screens — the native tab bar needs to know when the
// app is on the auth gate to hide itself.
export const RootLayout = () => {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const request = location.pathname === '/settings/security'
    && (hasProgramTeamBinding(params) || params.get('browser') === '1') && params.get('authorize')
  const login = location.pathname === '/login'
  const target = login && parseTenantReturn(params.get('return') ?? readTenantReturn(), window.location.origin)
  const continuation = login && signInContinuationOf(location.state)
  // A pending browser connection has its own surface. The workspace's call
  // subscriptions, navigation and content must not start on the old bearer.
  if (!isNativeShell() && (request || (target && programApprovalTeam(target))
    || (continuation && new URL(continuation, window.location.origin).searchParams.has('authorize')))) {
    return <>
      <ExternalAuthRouterBridge />
      <TenantReturnHandoff>
        {request ? <Suspense fallback={<EntryHold />}>
          <ProgramBrowserEntry requestId={request} />
        </Suspense> : <Outlet />}
      </TenantReturnHandoff>
    </>
  }
  return (
    <ProductUsageProvider>
    <ShakeFeedbackProvider>
      <IncomingCallProvider>
        <NativeShellBridge />
        <NativeKelpieBridge />
        <ExternalAuthRouterBridge />
        <TenantReturnHandoff>
          <DirectDesktopUpdatePrompt />
          <NativeAdminUpdatePrompt />
          <Outlet />
        </TenantReturnHandoff>
      </IncomingCallProvider>
    </ShakeFeedbackProvider>
    </ProductUsageProvider>
  )
}
