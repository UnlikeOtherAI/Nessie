import { NativeKelpieBridge } from '../bridges/NativeKelpieBridge';
import { lazy, Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { ExternalAuthRouterBridge } from '../bridges/ExternalAuthRouterBridge';
import { DirectDesktopUpdatePrompt } from '../bridges/DirectDesktopUpdatePrompt';
import { NativeAdminUpdatePrompt } from '../components/shared/NativeAdminUpdatePrompt';
import { IncomingCallProvider } from '../providers/IncomingCallProvider';
import { LeaveGuardProvider } from '../providers/LeaveGuardProvider';
import { ShakeFeedbackProvider } from '../providers/ShakeFeedbackContext';
import { TenantReturnHandoff } from './tenant/TenantReturnHandoff';
import { MixpanelAnalyticsProvider } from '../providers/MixpanelAnalyticsProvider';
import { ProductUsageProvider } from '../providers/ProductUsageProvider';

import { browserProgramEntry } from '../lib/program-approval-team'
import { EntryHold } from '../providers/EntryStageProvider'

const ProgramBrowserEntry = lazy(() => import('./tenant/ProgramBrowserEntry')
  .then(module => ({ default: module.ProgramBrowserEntry })))

// Wraps every route (including /login and /bootstrap) so the native shell bridge
// reports the route on all screens — the native tab bar needs to know when the
// app is on the auth gate to hide itself.
export const RootLayout = () => {
  const program = browserProgramEntry(useLocation())
  // A pending browser connection has its own surface. The workspace's call
  // subscriptions, navigation and content must not start on the old bearer.
  if (program) {
    return (
      <LeaveGuardProvider>
        <ExternalAuthRouterBridge />
        <TenantReturnHandoff>
          {program.requestId ? <Suspense fallback={<EntryHold />}>
            <ProgramBrowserEntry requestId={program.requestId} />
          </Suspense> : <Outlet />}
        </TenantReturnHandoff>
      </LeaveGuardProvider>
    )
  }
  return (
    <LeaveGuardProvider>
      <MixpanelAnalyticsProvider>
        <ProductUsageProvider>
          <ShakeFeedbackProvider>
            <IncomingCallProvider>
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
      </MixpanelAnalyticsProvider>
    </LeaveGuardProvider>
  )
}
