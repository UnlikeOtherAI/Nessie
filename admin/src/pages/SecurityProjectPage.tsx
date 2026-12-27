import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { DEEP_TEST_PATH, securityProjectPath } from '../components/features/deep-test/deep-test-paths'
import { FindingWorkspace } from '../components/features/deep-test/FindingWorkspace'
import { ReviewScreenError, ReviewScreenLoading } from '../components/features/deep-test/ReviewScreenState'
import { ReviewWorkspace } from '../components/features/deep-test/ReviewWorkspace'
import { SecurityProjectGate } from '../components/features/deep-test/SecurityProjectGate'
import { useDeepTestAccess } from '../facades/deeptest/hooks'
import type { IdentityCheck } from '../lib/deep-test-model'
import { RedirectRoute } from '../navigation/RedirectRoute'

type DeepTestAccess = NonNullable<ReturnType<typeof useDeepTestAccess>['data']>['access']

/**
 * Lets only a person whose identity was checked reach a security project. Nothing of the project is asked
 * for before that; `refused` is what somebody else sees in its place.
 */
const Verified = ({ children, refused }: {
  children: ReactNode
  refused: (access: DeepTestAccess, identity: Exclude<IdentityCheck, { state: 'verified' }>) => ReactNode
}) => {
  const { t } = useTranslation('deepTest')
  const query = useDeepTestAccess()
  if (query.isPending) return <ReviewScreenLoading title={t('title')} />
  if (query.isError || !query.data) {
    return <ReviewScreenError action={{ onSelect: () => void query.refetch() }} error={query.error} title={t('title')} />
  }
  const { access } = query.data
  return access.identity.state === 'verified' ? children : refused(access, access.identity)
}

/** A security project: a protected project with its own people, whose reviews are its only page. */
export const SecurityProjectPage = () => {
  const { projectId } = useParams()
  const { t } = useTranslation('deepTest')
  if (!projectId) return <RedirectRoute to={DEEP_TEST_PATH} />
  return (
    <Verified refused={(access, identity) => {
      const waiting = access.waiting?.find((item) => item.id === projectId)
      return (
        <SecurityProjectGate
          addedBy={{ at: waiting?.addedAt ?? new Date().toISOString(), name: waiting?.addedBy ?? '' }}
          identity={identity}
          projectName={waiting?.name ?? t('title')}
        />
      )
    }}>
      <ReviewWorkspace key={projectId} projectId={projectId} security title={t('title')} />
    </Verified>
  )
}

/** One finding of a security project. */
export const SecurityProjectFindingPage = () => {
  const { findingId, projectId } = useParams()
  const { t } = useTranslation('deepTest')
  if (!projectId || !findingId) return <RedirectRoute to={DEEP_TEST_PATH} />
  return (
    <Verified refused={() => <RedirectRoute to={securityProjectPath(projectId)} />}>
      <FindingWorkspace findingId={findingId} key={findingId} projectId={projectId} security title={t('title')} />
    </Verified>
  )
}
