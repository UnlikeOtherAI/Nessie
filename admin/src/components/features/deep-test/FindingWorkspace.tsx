import { useTranslation } from 'react-i18next'

import { useEnsureFindingTicket, useIgnoreFindings, useReviewFinding } from '../../../facades/deeptest/review-hooks'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import { RedirectRoute } from '../../../navigation/RedirectRoute'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { architectureFindingPath, projectArchitecturePath, securityFindingPath, securityProjectPath } from './deep-test-paths'
import { FindingPage } from './FindingPage'
import { ReviewScreenLoading } from './ReviewScreenState'

/** One finding of a project's review, and what can be decided about it. */
export const FindingWorkspace = ({ findingId, projectId, security, title }: {
  findingId: string
  projectId: string
  /** Which of the two the address is for; a finding of the other kind of project opens at its own. */
  security: boolean
  /** The page's title until the finding has been read. */
  title: string
}) => {
  const { t: common } = useTranslation('common')
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  const { pushToast } = useToasts()
  const query = useReviewFinding(projectId, findingId)
  const ticket = useEnsureFindingTicket(projectId, findingId)
  const ignore = useIgnoreFindings(projectId)
  const parent = (security ? securityProjectPath : projectArchitecturePath)(projectId)

  if (query.isPending) return <ReviewScreenLoading title={title} />
  if (query.isError || !query.data) return <RedirectRoute to={parent} />
  const { canEdit, commit, finding, projectName } = query.data
  if (query.data.security !== security) {
    return <RedirectRoute to={(security ? architectureFindingPath : securityFindingPath)(projectId, findingId)} />
  }
  const onError = (error: unknown) =>
    pushToast({ body: error instanceof Error ? error.message : common('forms.actionFailed'), title: projectName })
  return (
    <FindingPage
      busy={ticket.isPending || ignore.isPending}
      commit={commit}
      finding={finding}
      onBack={() => {
        if (navigation) navigation.performBack()
        else void openRoute(parent, { replace: true })
      }}
      onIgnore={canEdit ? (ignored) => ignore.mutate({ findingIds: [findingId], ignored }, { onError }) : undefined}
      onOpenTicket={canEdit || finding.ticket ? () => ticket.mutate(undefined, {
        onError,
        onSuccess: ({ boardPath, taskId }) => void openRoute(`${boardPath}?task=${encodeURIComponent(taskId)}`),
      }) : undefined}
      projectName={projectName}
      security={security}
    />
  )
}
