import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { DEEP_TEST_PATH, securityFindingPath, securityProjectPath } from '../components/features/deep-test/deep-test-paths'
import {
  exampleFindings, paymentsCoverage, paymentsReviews, waitingProjects,
} from '../components/features/deep-test/example/example-data'
import { FindingPage } from '../components/features/deep-test/FindingPage'
import { DeepTestPreviewNotice } from '../components/features/deep-test/preview/DeepTestPreviewNotice'
import { useDeepTestPreview } from '../components/features/deep-test/preview/useDeepTestPreview'
import { SecurityProjectGate } from '../components/features/deep-test/SecurityProjectGate'
import { SecurityReviewPage } from '../components/features/deep-test/SecurityReviewPage'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useToasts } from '../providers/ToastProvider'

/** Where the preview ends: the things a security project shares with every project, which the example ones do not have. */
const useNotInPreview = (): (() => void) => {
  const { t } = useTranslation('deepTest')
  const { pushToast } = useToasts()
  return () => pushToast({ body: t('preview.stops.text'), title: t('preview.stops.title') })
}

/**
 * A security project, among the other projects. Somebody whose identity is not
 * verified gets the gate in place of everything the project holds; everybody
 * else its reviews and findings.
 *
 * The projects are the example ones kept in this tab (`useDeepTestPreview`).
 * A real one is a project like any other with this page as its Security section.
 */
export const SecurityProjectPage = () => {
  const { projectId } = useParams()
  const preview = useDeepTestPreview()
  const openRoute = useOpenRoute()
  const notInPreview = useNotInPreview()
  const project = preview.projects.find((item) => item.id === projectId)
  if (!project) return <RedirectRoute to={DEEP_TEST_PATH} />
  const { identity } = preview.access
  if (identity.state !== 'verified') {
    const invited = waitingProjects[0]!
    return <SecurityProjectGate addedBy={{ at: invited.addedAt, name: invited.addedBy }} identity={identity}
      projectName={project.name} />
  }
  const finished = project.id === 'payments' && project.review?.state === 'finished'
  return (
    <SecurityReviewPage banner={<DeepTestPreviewNotice />} coverage={finished ? paymentsCoverage : null}
      findings={exampleFindings(project)} memberCount={finished ? 4 : 3} onFixAccess={notInPreview}
      onOpenFinding={(findingId) => { void openRoute(securityFindingPath(project.id, findingId)) }}
      onOpenMembers={notInPreview} onStartReview={() => preview.startReview(project.id)} project={project}
      reviews={finished ? paymentsReviews : project.review ? [project.review] : []} />
  )
}

/** One finding of a security project. Its ticket is where the fix is tracked. */
export const SecurityProjectFindingPage = () => {
  const { findingId, projectId } = useParams()
  const preview = useDeepTestPreview()
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  const notInPreview = useNotInPreview()
  const project = preview.projects.find((item) => item.id === projectId)
  if (!project) return <RedirectRoute to={DEEP_TEST_PATH} />
  const parent = securityProjectPath(project.id)
  const finding = exampleFindings(project).find((item) => item.id === findingId)
  // The gate stands on the project's own address, so nothing of a finding is drawn for somebody not verified.
  if (!finding || preview.access.identity.state !== 'verified') return <RedirectRoute to={parent} />
  return (
    <FindingPage banner={<DeepTestPreviewNotice />} commit={project.review?.commit ?? ''} finding={finding}
      onBack={() => { if (navigation) navigation.performBack(); else void openRoute(parent, { replace: true }) }}
      onOpenTicket={notInPreview} projectName={project.name} />
  )
}
