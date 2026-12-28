import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'

import { AskToSignDialog } from '../../src/components/features/deep-test/AskToSignDialog'
import { DeepTestAgreementPage } from '../../src/components/features/deep-test/DeepTestAgreementPage'
import { DeepTestHome } from '../../src/components/features/deep-test/DeepTestHome'
import { DeepTestWelcome } from '../../src/components/features/deep-test/DeepTestWelcome'
import {
  hasDeepTestAccess, type Agreement, type DeepTestAccess, type IdentityCheck, type IdentityRefusal, type Review,
  type SecurityProject,
} from '../../src/lib/deep-test-model'
import { FindingPage } from '../../src/components/features/deep-test/FindingPage'
import {
  NEW_PROJECT_STEPS, NewSecurityProjectDialog,
} from '../../src/components/features/deep-test/NewSecurityProjectDialog'
import { SecurityProjectGate } from '../../src/components/features/deep-test/SecurityProjectGate'
import { ReviewPage } from '../../src/components/features/deep-test/ReviewPage'
import { EmptyState } from '../../src/components/shared/EmptyState'
import { PageBody } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { initializeLocalization } from '../../src/i18n/i18n'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/styles.css'
import { DEEP_TEST_PATH } from '../../src/components/features/deep-test/deep-test-paths'
import { agreementDocument } from '../../src/components/features/deep-test/example/example-agreement'
import {
  accessPeople, checkoutFindings, exampleReviewProject, ORGANISATION, paymentsCoverage, paymentsFindings,
  paymentsReports, paymentsReviews, projects as seededProjects, runningReview, SIGNER, startedReview, USERS, VIEWER,
  VIEWER_VERIFIED_AT, waitingProjects,
} from '../../src/components/features/deep-test/example/example-data'
import { ArchitectureRoute } from './architecture'
import { DevMenu, ProjectsMenu, securityPath } from './menus'

/**
 * The DeepTest screens over the example data the product's own pages use
 * (`src/components/features/deep-test/example`), with every state reachable
 * by address: the review states, the dialog steps and the Projects menu as it
 * reads once a security project is a project like any other. The page is a
 * clickable preview — pressing a button moves to the state it leads to. Switches, all in the query string:
 *   path=<route>        where the preview stands; `/dev/deeptest` when absent
 *     /dev/deeptest                              welcome, or the projects once access is complete
 *     /dev/deeptest/agreement                    the agreement, to read and sign
 *     /dev/deeptest/example[/findings/<id>]      the example report
 *     /projects/<id>/security[/findings/<id>]    a security project: payments (finished), checkout
 *                                                (being reviewed), gateway (made minutes ago)
 *     /projects/website/architecture[/findings/<id>]  an ordinary project's Architecture section
 *     /projects                                  the Projects menu, on a phone
 *   identity=none|checking|refused|verified      the reader's identity check; none when absent
 *   reason=unreadable|mismatch|expired|cancelled why Stripe refused
 *   agreement=unsigned|asked|signed              the organisation's agreement; unsigned when absent
 *   review=none|running|paused|stuck|clean       the opened project's latest review, instead of its own
 *   edit=0                                       a reader who may only look, in the Architecture section
 *   start=1, import=1                            its start and import dialogs
 *   projects=none                                no security project exists yet
 *   new=1&step=repository|permission|people|ready&host=github|gitlab|git&start=failed
 *   ask=1                                        the "ask someone to sign" dialog
 *   help=0|1                                     help rail closed or open
 *   shot=1                                       the page grows to its full height, for a picture of all of it
 *   theme=<id>                                   a built-in theme; the product default when absent
 * A route's own query (`tab=access`, `tab=checked`) rides along inside `path`.
 */
const params = new URLSearchParams(window.location.search)
const one = <T extends string>(name: string, values: readonly T[], fallback: T): T =>
  values.find((value) => value === params.get(name)) ?? fallback

const identityFrom = (): IdentityCheck => {
  const state = one('identity', ['none', 'checking', 'refused', 'verified'] as const, 'none')
  if (state === 'verified') return { at: VIEWER_VERIFIED_AT, name: VIEWER.displayName ?? '', state }
  if (state === 'refused') {
    return { reason: one<IdentityRefusal>('reason', ['unreadable', 'mismatch', 'expired', 'cancelled'], 'unreadable'), state }
  }
  return { state }
}
const agreementFrom = (): Agreement => {
  const state = one('agreement', ['unsigned', 'asked', 'signed'] as const, 'unsigned')
  if (state === 'signed') return { ...SIGNER, state }
  if (state === 'asked') return { askedAt: '2026-12-17T16:10:00.000Z', askedName: SIGNER.by, state }
  return { state }
}

/** The opened project with the review state a picture asks for. */
const withReview = (project: SecurityProject): SecurityProject => {
  const state = one('review', ['own', 'none', 'running', 'paused', 'stuck', 'clean'] as const, 'own')
  const none = { critical: 0, high: 0, low: 0, medium: 0 }
  if (state === 'none') return { ...project, open: none, review: null }
  // What the two findings of a review in progress (`checkoutFindings`) leave open.
  const soFar = { ...none, high: 1, medium: 1 }
  if (state === 'running') return { ...project, open: soFar, review: { ...runningReview, branch: project.repository.branch } }
  if (state === 'clean' && project.review) return { ...project, open: none, review: { ...project.review, findings: 0 } }
  if (state === 'paused') {
    const parts = runningReview.parts.map((part) => ({ ...part, paused: true, state: 'stopped' as const }))
    return { ...project, open: soFar, review: { ...runningReview, jobId: 'job-checkout', parts, paused: true, state: 'stopped' } }
  }
  if (state === 'stuck') {
    const stuck: Review = { ...runningReview, finishedAt: '2026-12-18T08:55:00.000Z', state: 'stuck', stuck: 'access' }
    return { ...project, open: soFar, review: stuck }
  }
  return project
}
const reviewOverride = params.get('review')
const findingsOf = (projectId: string) => {
  if (reviewOverride === 'none' || reviewOverride === 'clean') return []
  if (reviewOverride === 'running' || reviewOverride === 'paused' || reviewOverride === 'stuck') return checkoutFindings
  return projectId === 'payments' ? decided : projectId === 'checkout' ? checkoutFindings : []
}
/** The finished review with two findings nobody has decided about. */
const decided = paymentsFindings.map((finding) => finding.id === 'debug-mode' || finding.id === 'http-packages'
  ? { ...finding, decision: 'new' as const, ticket: null } : finding)

const TALL = params.get('shot') === '1'
const CHECKING_PICTURE = params.get('identity') === 'checking'
const helpOpen = params.get('help') === '0' ? { initialHelpOpen: false }
  : params.get('help') === '1' ? { initialHelpOpen: true } : {}

/** A place the preview does not draw: the rest of Dev, and a project's ordinary sections. */
const Elsewhere = () => {
  const { pathname } = useLocation()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={pathname} />
      <PageBody>
        <EmptyState title="Not part of this preview">
          This page already exists in Nessie and is unchanged.
          In a security project its board holds one ticket for each finding.
        </EmptyState>
      </PageBody>
    </div>
  )
}

/** A security project's Security section, or the gate that stands in for the whole project. */
const ProjectRoute = ({ finding = false, identity, projects, setProjects }: {
  finding?: boolean
  identity: IdentityCheck
  projects: SecurityProject[]
  setProjects: Dispatch<SetStateAction<SecurityProject[]>>
}) => {
  const navigate = useNavigate()
  const { findingId, projectId } = useParams()
  const found = projects.find((project) => project.id === projectId)
  if (!found) return <Elsewhere />
  if (identity.state !== 'verified') {
    const invited = waitingProjects[0]!
    return <SecurityProjectGate addedBy={{ at: invited.addedAt, name: invited.addedBy }} identity={identity}
      projectName={found.name} />
  }
  const project = withReview(found)
  const findings = findingsOf(found.id)
  const detail = findings.find((item) => item.id === findingId)
  if (finding && detail) {
    return <FindingPage commit={project.review?.commit ?? ''} finding={detail} {...helpOpen}
      onBack={() => navigate(securityPath(found.id))} onIgnore={() => undefined}
      onOpenTicket={() => navigate(`/projects/${found.id}/board`)} projectName={found.name} security />
  }
  return (
    <ReviewPage
      coverage={project.review && project.review.state !== 'stuck' && found.id === 'payments' ? paymentsCoverage : null}
      decisions={{ busy: false, onCreateTickets: () => undefined, onIgnore: () => undefined }}
      findings={findings} {...helpOpen} memberCount={found.id === 'payments' ? 4 : 3}
      onControlReview={() => undefined}
      onFixAccess={() => undefined}
      onOpenFinding={(id) => navigate(`${securityPath(found.id)}/findings/${id}`)}
      onDownloadReport={async () => undefined} onRequestReport={async () => undefined}
      reports={found.id === 'payments' && !reviewOverride ? paymentsReports : []}
      onOpenMembers={() => navigate(`/projects/${found.id}/settings?section=people`)}
      onStartReview={() => setProjects((all) => all.map((item) => item.id === found.id
        ? { ...item, review: startedReview(item, new Date().toISOString()) } : item))}
      project={exampleReviewProject(project, true)} reviews={project.review && found.id === 'payments' && !reviewOverride ? paymentsReviews
        : project.review ? [project.review] : []} />
  )
}

/** The example report: the finished review of Payments service, marked as made up. */
const ExampleRoute = ({ finding = false }: { finding?: boolean }) => {
  const navigate = useNavigate()
  const { findingId } = useParams()
  const project = seededProjects[0]!
  const detail = paymentsFindings.find((item) => item.id === findingId)
  if (finding && detail) {
    return <FindingPage commit={project.review?.commit ?? ''} example finding={detail} {...helpOpen}
      onBack={() => navigate(`${DEEP_TEST_PATH}/example`)} projectName={project.name} security />
  }
  return <ReviewPage backLabel="DeepTest" coverage={paymentsCoverage} example findings={paymentsFindings}
    {...helpOpen} memberCount={4} onBack={() => navigate(DEEP_TEST_PATH)}
    onOpenFinding={(id) => navigate(`${DEEP_TEST_PATH}/example/findings/${id}`)}
    project={exampleReviewProject(project)} reviews={paymentsReviews} />
}

const Fixture = () => {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const [identity, setIdentity] = useState(identityFrom)
  const [agreement, setAgreement] = useState(agreementFrom)
  const [projects, setProjects] = useState<SecurityProject[]>(params.get('projects') === 'none' ? [] : seededProjects)
  const [creating, setCreating] = useState(params.get('new') === '1')
  const [asking, setAsking] = useState(params.get('ask') === '1')
  const access: DeepTestAccess = {
    agreement, identity, organisation: ORGANISATION, viewerName: VIEWER.displayName ?? '',
    // A colleague arriving after the agreement is signed was added to a project by somebody;
    // a first-time reader was not.
    waiting: agreement.state === 'signed' && projects.length > 0 ? waitingProjects : [],
  }
  const allowed = hasDeepTestAccess(access)

  // The address always says where the preview stands, so a reload or a shared link lands on the same screen.
  useEffect(() => {
    const next = new URLSearchParams(window.location.search)
    next.set('path', pathname + search)
    // A check started by a press is over when the page is: a reload goes back to the step, not to waiting for ever.
    next.set('identity', identity.state === 'checking' && !CHECKING_PICTURE ? 'none' : identity.state)
    next.set('agreement', agreement.state)
    window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}`)
  }, [agreement.state, identity.state, pathname, search])

  // Stripe's answer arrives a moment after the person comes back from it.
  const verify = () => {
    setIdentity({ state: 'checking' })
    window.setTimeout(() => setIdentity({ at: new Date().toISOString(), name: VIEWER.displayName ?? '', state: 'verified' }), 2500)
  }
  const steps = { onAskToSign: () => setAsking(true), onNewProject: () => setCreating(true),
    onOpenAgreement: () => navigate(`${DEEP_TEST_PATH}/agreement`), onVerify: verify }

  const project = { identity, projects, setProjects }

  // A phone shows the menu or the page, as the shell does: the menu is a section's root there.
  const menuOnly = pathname === '/dev' || pathname === '/projects'
  return (
    <div className={`flex ${TALL ? 'min-h-screen' : 'h-screen'} flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row`}>
      <div className={`${menuOnly ? 'block' : 'hidden md:block'} w-full shrink-0 md:w-72 md:self-stretch`}>
        {pathname.startsWith('/projects')
          ? <ProjectsMenu locked={identity.state !== 'verified'} pathname={pathname}
            // The open project's count follows the review state a picture asks for, as its page does.
            projects={projects.map((item) => pathname.startsWith(`/projects/${item.id}/`) ? withReview(item) : item)} />
          : <DevMenu pathname={pathname} />}
      </div>
      <main className={`${menuOnly ? 'hidden md:flex' : 'flex'} ${TALL ? 'min-h-screen' : 'min-h-0'} min-w-0 flex-1 flex-col`}
        data-fixture-path={pathname} data-fixture-search={search}>
        <Routes>
          <Route element={allowed
            ? <DeepTestHome access={access} document={agreementDocument} {...helpOpen}
              onNewProject={() => setCreating(true)}
              onOpenAgreement={steps.onOpenAgreement} onOpenProject={(id) => navigate(securityPath(id))}
              people={accessPeople} projects={projects} />
            : <DeepTestWelcome access={access} exampleHref={`${DEEP_TEST_PATH}/example`} {...helpOpen} {...steps} />}
            path={DEEP_TEST_PATH} />
          <Route element={<DeepTestAgreementPage access={access} document={agreementDocument}
            onBack={() => navigate(DEEP_TEST_PATH)}
            onSign={async ({ role }) => {
              setAgreement({ at: new Date().toISOString(), by: VIEWER.displayName ?? '', role, state: 'signed' })
              navigate(DEEP_TEST_PATH)
              return true
            }}
            onVerifyFirst={() => navigate(DEEP_TEST_PATH)} />} path={`${DEEP_TEST_PATH}/agreement`} />
          <Route element={<ExampleRoute />} path={`${DEEP_TEST_PATH}/example`} />
          <Route element={<ExampleRoute finding />} path={`${DEEP_TEST_PATH}/example/findings/:findingId`} />
          <Route element={<ProjectRoute {...project} />} path="/projects/:projectId/security" />
          <Route element={<ProjectRoute finding {...project} />} path="/projects/:projectId/security/findings/:findingId" />
          <Route element={<ArchitectureRoute {...helpOpen} />} path="/projects/website/architecture" />
          <Route element={<ArchitectureRoute finding {...helpOpen} />} path="/projects/website/architecture/findings/:findingId" />
          <Route element={<ProjectRoute {...project} />} path="/projects/:projectId/*" />
          <Route element={<Elsewhere />} path="*" />
        </Routes>
        <AskToSignDialog onAsk={async (userId) => {
          const asked = USERS.find((user) => user.id === userId)
          setAgreement({ askedAt: new Date().toISOString(), askedName: asked?.displayName ?? '', state: 'asked' })
          return true
        }} onClose={() => setAsking(false)} open={asking} organisation={ORGANISATION}
          users={USERS.filter((user) => user.id !== VIEWER.id)} />
        {creating ? (
          <NewSecurityProjectDialog
            initialHost={one('host', ['github', 'gitlab', 'git'] as const, 'github')}
            initialStep={one('step', NEW_PROJECT_STEPS, 'repository')}
            onClose={() => setCreating(false)}
            onCreate={async (created) => {
              const id = `new-${projects.length + 1}`
              // `start=failed` shows the project whose review was never created.
              const reviewStarted = params.get('start') !== 'failed'
              setProjects((all) => [...all, {
                id, name: created.name, open: { critical: 0, high: 0, low: 0, medium: 0 },
                repository: { branch: created.branch, host: created.host, label: created.repository },
                review: reviewStarted ? { ...runningReview, branch: created.branch, findings: 0, id: `review-${id}`,
                  parts: runningReview.parts.map((part) => ({ ...part, done: 0 })),
                  startedAt: new Date().toISOString() } : null,
              }])
              return { ok: true, projectId: id, reviewStarted, investigationId: reviewStarted ? `review-${id}` : null }
            }}
            onOpenProject={(id) => { setCreating(false); navigate(securityPath(projects.some((p) => p.id === id) ? id : 'payments')) }}
            open
            organisation={ORGANISATION}
            users={USERS.filter((user) => user.id !== VIEWER.id)}
          />
        ) : null}
      </main>
    </div>
  )
}

const noAction = () => undefined
const entry = new URL(params.get('path') ?? DEEP_TEST_PATH, window.location.origin)
const client = createApiClient({ baseUrl: '', token: 'deep-test-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('DeepTest fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[{ pathname: entry.pathname, search: entry.search }]}>
          <LocalBackProvider><ShellStateProvider value={{
            openDrawer: noAction, onLogout: noAction, onCreateAgent: noAction,
            onCreateChannel: noAction, onSelectAgent: noAction,
            shellItems: { items: [], handlers: {} }, rootItemsEnabled: false,
            teamLabel: ORGANISATION, controls: { team: null, account: null },
          }}><PhoneNavigationProvider>
            <ToastProvider><Fixture /></ToastProvider>
          </PhoneNavigationProvider></ShellStateProvider></LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
