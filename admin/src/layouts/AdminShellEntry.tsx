import { lazy, Suspense, useEffect, type PropsWithChildren } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { nativeTeamInterface } from '../lib/native-shell'
import { KnowledgeProviderDoorway } from './admin-shell/ShellKnowledgeProvider';
import { useAuthSession } from '../providers/AuthSessionProvider';
import { SectionFeatureGate } from './admin-shell/SectionFeatureGate'
import { HostedBrowserEntry } from './tenant/HostedBrowserEntry'
import { EntryHold, useEntryDeparting } from '../providers/EntryStageProvider'
import { openingTeamIdentity } from '../lib/opening-team'
import { AdminContentFrameProvider } from '../components/shared/AdminContentFrame';
import { adminContentFrame } from './admin-shell/admin-content-frame';
import { TeamQueryProvider } from '../providers/TeamQueryProvider'
import { BrowserFloatProvider } from './admin-shell/BrowserFloatProvider'
import { NativeNavigationTabsBridge } from '../bridges/NativeNavigationTabsBridge'
import { useTeamInterface } from '../facades/team/interface';
import { NativeTeamEntry } from './admin-shell/NativeTeamEntry';
import { useTeamContentContext } from '../providers/useTeamContentContext';
import { LocalBackProvider } from '../navigation/LocalBackContext';
import { signInContinuationState } from '../lib/sign-in-continuation';
import { PhoneNavigationProvider } from './admin-shell/PhoneNavigationProvider';
import { DeviceTimeZoneBridge } from '../bridges/DeviceTimeZoneBridge';
import { MandatoryActionsDoorway } from './admin-shell/MandatoryActionsDoorway';
import { PageOpenBridge } from '../bridges/PageOpenBridge';
import { SiteAgentHostProvider } from '../providers/SiteAgentHostProvider';

const HelpPageTools = lazy(() => import('./admin-shell/HelpPageTools').then((m) => ({ default: m.HelpPageTools })));

export const AdminShellEntry = ({ children }: PropsWithChildren) => {
  const { me, sessionState } = useAuthSession();
  const contentContext = useTeamContentContext();
  const location = useLocation();
  const departing = useEntryDeparting();
  const family = useTeamInterface() === 'family';
  // A document opened on a Documents address needs that section's provider for
  // its first frame, so it loads beside the session rather than after it.
  const opensDocuments = location.pathname.startsWith('/knowledge-base');
  useEffect(() => {
    if (opensDocuments) KnowledgeProviderDoorway.preload();
  }, [opensDocuments]);

  // The document is leaving for a team's own address (providers/EntryStageProvider.tsx).
  // The session it leaves with is already the destination's, so mounting the
  // shell here would read a whole team's data for a page nobody will see.
  if (departing) return null;

  if (sessionState === 'bootstrap') {
    return <Navigate to="/bootstrap" replace />;
  }

  if (sessionState === 'loading' || (sessionState === 'authenticated' && !contentContext.key)) {
    return <EntryHold identity={openingTeamIdentity({ me })} />;
  }

  if (sessionState !== 'authenticated' || !me) {
    // A program's sign-in link is carried through /login and back
    // (lib/sign-in-continuation.ts); every other arrival starts over.
    return <Navigate to="/login" replace state={signInContinuationState(location)} />;
  }

  // A remembered session can arrive from the other app. Resolve the correct
  // team before mounting its navigation, team queries or content.
  const appInterface = nativeTeamInterface();
  if (appInterface && appInterface !== (family ? 'family' : 'work')) {
    return <NativeTeamEntry key={appInterface} me={me} teamInterface={appInterface} />;
  }

  return (
    <SectionFeatureGate><HostedBrowserEntry>
    <TeamQueryProvider key={contentContext.generation}>
      <NativeNavigationTabsBridge />
    {/* A popped-out browser outlives the page it came from, within the team. */}
    <BrowserFloatProvider>
    <LocalBackProvider>
      {/* One persistent provider for the whole authenticated shell: its
          route-history ledger, the shared Back doorway, the web tab bar, and
          the native phone bridge must never fork per-route state. */}
      <PhoneNavigationProvider>
        {/* The shell owns the Admin menu, so it answers the shared page
            frame's questions about it (components/shared/AdminContentFrame). */}
        <AdminContentFrameProvider value={adminContentFrame}>
          {/* The person's time zone follows this device until they choose one (person-settings.md). */}
          <DeviceTimeZoneBridge />
          {/* A family's own frame is the family layout route (family/shell), with no Help rail. */}
          {!family && <MandatoryActionsDoorway />}
          {/* Takes the person to a page they asked an agent for (help-and-navigation.md). */}
          {!family && <PageOpenBridge />}
          {family ? <Outlet /> : <SiteAgentHostProvider>
            {children}<Suspense fallback={null}><HelpPageTools /></Suspense>
          </SiteAgentHostProvider>}
        </AdminContentFrameProvider>
      </PhoneNavigationProvider>
    </LocalBackProvider>
    </BrowserFloatProvider>
    </TeamQueryProvider>
    </HostedBrowserEntry></SectionFeatureGate>
  );
};
