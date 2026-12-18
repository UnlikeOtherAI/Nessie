import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { AskToSignDialog } from '../components/features/deep-test/AskToSignDialog'
import { DeepTestAgreementPage } from '../components/features/deep-test/DeepTestAgreementPage'
import { DeepTestHome } from '../components/features/deep-test/DeepTestHome'
import { hasDeepTestAccess } from '../components/features/deep-test/deep-test-model'
import {
  DEEP_TEST_AGREEMENT_PATH, DEEP_TEST_EXAMPLE_PATH, DEEP_TEST_PATH, deepTestExampleFindingPath, securityProjectPath,
} from '../components/features/deep-test/deep-test-paths'
import { DeepTestWelcome } from '../components/features/deep-test/DeepTestWelcome'
import { agreementDocument } from '../components/features/deep-test/example/example-agreement'
import {
  connectedRepositories, ORGANISATION, paymentsCoverage, paymentsFindings, paymentsReviews, projects as exampleProjects,
} from '../components/features/deep-test/example/example-data'
import { FindingPage } from '../components/features/deep-test/FindingPage'
import { NewSecurityProjectDialog } from '../components/features/deep-test/NewSecurityProjectDialog'
import { DeepTestPreviewNotice } from '../components/features/deep-test/preview/DeepTestPreviewNotice'
import { useDeepTestPreview } from '../components/features/deep-test/preview/useDeepTestPreview'
import { SecurityReviewPage } from '../components/features/deep-test/SecurityReviewPage'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { useOpenRoute } from '../navigation/useOpenRoute'

/** Back to the page this one was opened from; on a cold link, to the parent the registry names. */
const useBackTo = (parent: string): (() => void) => {
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  return () => { if (navigation) navigation.performBack(); else void openRoute(parent, { replace: true }) }
}

/**
 * Dev › DeepTest. Somebody who cannot use it yet gets the welcome page and its
 * three steps; once their identity is verified and the organisation's agreement
 * is signed, the same address lists the security projects.
 *
 * Everything on it is example data kept in this tab (`useDeepTestPreview`):
 * no identity is checked, no agreement is signed and no repository is read.
 */
export const DevDeepTestPage = () => {
  const preview = useDeepTestPreview()
  const openRoute = useOpenRoute()
  const [creating, setCreating] = useState(false)
  const [asking, setAsking] = useState(false)
  const banner = <DeepTestPreviewNotice onScene={preview.showScene} scene={preview.scene} />
  const openAgreement = () => { void openRoute(DEEP_TEST_AGREEMENT_PATH) }
  const openProject = (projectId: string) => { void openRoute(securityProjectPath(projectId)) }
  return (
    <>
      {hasDeepTestAccess(preview.access) ? (
        <DeepTestHome access={preview.access} banner={banner} document={agreementDocument}
          onNewProject={() => setCreating(true)} onOpenAgreement={openAgreement} onOpenProject={openProject}
          people={preview.people} projects={preview.projects} />
      ) : (
        <DeepTestWelcome access={preview.access} banner={banner} exampleHref={DEEP_TEST_EXAMPLE_PATH}
          onAskToSign={() => setAsking(true)} onNewProject={() => setCreating(true)} onOpenAgreement={openAgreement}
          onVerify={preview.verify} />
      )}
      <AskToSignDialog onAsk={(userId) => { preview.ask(userId); return Promise.resolve(true) }}
        onClose={() => setAsking(false)} open={asking} organisation={ORGANISATION} users={preview.colleagues} />
      {creating ? (
        <NewSecurityProjectDialog connected={connectedRepositories} onClose={() => setCreating(false)}
          onConnectAccount={() => { setCreating(false); void openRoute('/admin/apps') }}
          onCreate={(created) => Promise.resolve({ ok: true as const, projectId: preview.createProject(created) })}
          onOpenProject={(projectId) => { setCreating(false); openProject(projectId) }}
          open organisation={ORGANISATION} users={preview.colleagues} />
      ) : null}
    </>
  )
}

/** The organisation's agreement, to read and — for somebody whose identity is verified — to sign. */
export const DevDeepTestAgreementPage = () => {
  const preview = useDeepTestPreview()
  const back = useBackTo(DEEP_TEST_PATH)
  return (
    <DeepTestAgreementPage access={preview.access} banner={<DeepTestPreviewNotice />} document={agreementDocument}
      onBack={back} onSign={(signature) => { preview.sign(signature); back(); return Promise.resolve(true) }}
      onVerifyFirst={back} />
  )
}

const EXAMPLE_PROJECT = exampleProjects[0]!
const nothing = (): void => undefined

/** The example report: a finished review of made-up software, for somebody deciding whether to use DeepTest. */
export const DevDeepTestExamplePage = () => {
  const { t } = useTranslation('deepTest')
  const openRoute = useOpenRoute()
  const back = useBackTo(DEEP_TEST_PATH)
  return (
    <SecurityReviewPage backLabel={t('title')} coverage={paymentsCoverage} example findings={paymentsFindings}
      memberCount={4} onBack={back} onFixAccess={nothing}
      onOpenFinding={(findingId) => { void openRoute(deepTestExampleFindingPath(findingId)) }} onOpenMembers={nothing}
      onStartReview={nothing} project={EXAMPLE_PROJECT} reviews={paymentsReviews} />
  )
}

/** One finding of the example report. */
export const DevDeepTestExampleFindingPage = () => {
  const { findingId } = useParams()
  const back = useBackTo(DEEP_TEST_EXAMPLE_PATH)
  const finding = paymentsFindings.find((item) => item.id === findingId)
  if (!finding) return <RedirectRoute to={DEEP_TEST_EXAMPLE_PATH} />
  return (
    <FindingPage commit={EXAMPLE_PROJECT.review?.commit ?? ''} example finding={finding} onBack={back}
      onOpenTicket={nothing} projectName={EXAMPLE_PROJECT.name} />
  )
}
