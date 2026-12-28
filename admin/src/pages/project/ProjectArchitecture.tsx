import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { FindingWorkspace } from '../../components/features/deep-test/FindingWorkspace'
import { ReviewWorkspace } from '../../components/features/deep-test/ReviewWorkspace'
import { RedirectRoute } from '../../navigation/RedirectRoute'

/** A project's Architecture section: how its code is built, reviewed by DeepTest, and what came of it. */
export const ProjectArchitecture = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('deepTest')
  return <ReviewWorkspace key={projectId} projectId={projectId} security={false} title={t('architecture.title')} />
}

/** One finding of a project's architecture review. */
export const ProjectArchitectureFindingPage = () => {
  const { findingId, projectId } = useParams()
  const { t } = useTranslation('deepTest')
  if (!projectId || !findingId) return <RedirectRoute to="/projects" />
  return (
    <FindingWorkspace findingId={findingId} key={findingId} projectId={projectId} security={false}
      title={t('architecture.title')} />
  )
}
