import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import {
  DEEP_TEST_PATH,
  securityFindingPath,
  securityProjectPath,
} from '../components/features/deep-test/deep-test-paths'
import { FindingPage } from '../components/features/deep-test/FindingPage'
import { SecurityProjectGate } from '../components/features/deep-test/SecurityProjectGate'
import { SecurityProjectMembersDialog } from '../components/features/deep-test/SecurityProjectMembersDialog'
import { SecurityReviewPage } from '../components/features/deep-test/SecurityReviewPage'
import { Button } from '../components/primitives/Button'
import { Notice } from '../components/primitives/Notice'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  useAddSecurityProjectMember,
  useDeepTestAccess,
  useDeepTestFinding,
  useDeepTestProjectDetail,
  useEnsureSecurityFindingTicket,
  useRemoveSecurityProjectMember,
  useStartSecurityReview,
} from '../facades/deeptest/hooks'
import { useUsers } from '../facades/users/hooks'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useToasts } from '../providers/ToastProvider'

/**
 * A live security project, backed by Nessie's protected project + board and
 * DeepTest2's investigations. Any member whose UOA KYC is not verified sees the
 * gate in place of every finding and review.
 */
export const SecurityProjectPage = () => {
  const { projectId } = useParams()
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const openRoute = useOpenRoute()
  const { pushToast } = useToasts()
  const [membersOpen, setMembersOpen] = useState(false)

  const accessQuery = useDeepTestAccess(Boolean(projectId))
  const verified = accessQuery.data?.access.identity.state === 'verified'
  const detailQuery = useDeepTestProjectDetail(projectId, verified)
  const usersQuery = useUsers(membersOpen)
  const startReview = useStartSecurityReview(projectId ?? '')
  const addMember = useAddSecurityProjectMember(projectId ?? '')
  const removeMember = useRemoveSecurityProjectMember(projectId ?? '')

  if (!projectId) return <RedirectRoute to={DEEP_TEST_PATH} />

  if (accessQuery.isPending) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader title={t('title')} />
        <PageBody>
          <p className="text-sm text-[color:var(--tx2)]">{common('loading')}</p>
        </PageBody>
      </div>
    )
  }

  if (accessQuery.data && accessQuery.data.access.identity.state !== 'verified') {
    const waiting = accessQuery.data.access.waiting.find((item) => item.id === projectId)
    return (
      <SecurityProjectGate
        addedBy={{ at: waiting?.addedAt ?? new Date().toISOString(), name: waiting?.addedBy ?? '' }}
        identity={accessQuery.data.access.identity}
        projectName={waiting?.name ?? t('title')}
      />
    )
  }

  if (detailQuery.isPending) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader title={t('title')} />
        <PageBody>
          <p className="text-sm text-[color:var(--tx2)]">{common('loading')}</p>
        </PageBody>
      </div>
    )
  }

  if (detailQuery.isError || !detailQuery.data) {
    const message =
      detailQuery.error instanceof Error ? detailQuery.error.message : common('forms.actionFailed')
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader title={t('title')} />
        <PageBody>
          <div className="grid max-w-2xl gap-4">
            <Notice role="alert" tone="danger">{message}</Notice>
            <div>
              <Button onClick={() => void detailQuery.refetch()}>{common('retry')}</Button>
            </div>
          </div>
        </PageBody>
      </div>
    )
  }

  const detail = detailQuery.data
  return (
    <>
      <SecurityReviewPage
        coverage={detail.coverage}
        findings={detail.findings}
        memberCount={detail.memberCount}
        onFixAccess={() => {
          void openRoute(DEEP_TEST_PATH)
        }}
        onOpenFinding={(findingId) => {
          void openRoute(securityFindingPath(detail.project.id, findingId))
        }}
        onOpenMembers={() => setMembersOpen(true)}
        onStartReview={() => {
          startReview.mutate(undefined, {
            onError: (err) => {
              pushToast({
                body: err instanceof Error ? err.message : common('forms.actionFailed'),
                title: detail.project.name,
              })
            },
          })
        }}
        project={detail.project}
        reviews={detail.reviews}
      />
      <SecurityProjectMembersDialog
        members={detail.members}
        onAdd={async (userId) => {
          await addMember.mutateAsync({ userId })
        }}
        onClose={() => setMembersOpen(false)}
        onRemove={async (userId) => {
          await removeMember.mutateAsync({ userId })
        }}
        open={membersOpen}
        users={usersQuery.data ?? []}
      />
    </>
  )
}

/** One finding of a live security project. Opening its ticket creates or jumps to the real Board ticket. */
export const SecurityProjectFindingPage = () => {
  const { findingId, projectId } = useParams()
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  const { pushToast } = useToasts()

  const accessQuery = useDeepTestAccess(Boolean(projectId))
  const verified = accessQuery.data?.access.identity.state === 'verified'
  const findingQuery = useDeepTestFinding(projectId, findingId, verified)
  const ensureTicket = useEnsureSecurityFindingTicket(projectId ?? '', findingId ?? '')

  if (!projectId || !findingId) return <RedirectRoute to={DEEP_TEST_PATH} />
  const parent = securityProjectPath(projectId)

  if (accessQuery.data && !verified) return <RedirectRoute to={parent} />

  if (accessQuery.isPending || findingQuery.isPending) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader title={t('title')} />
        <PageBody>
          <p className="text-sm text-[color:var(--tx2)]">{common('loading')}</p>
        </PageBody>
      </div>
    )
  }

  if (findingQuery.isError || !findingQuery.data) {
    return <RedirectRoute to={parent} />
  }

  const { commit, finding, projectName } = findingQuery.data
  return (
    <FindingPage
      commit={commit}
      finding={finding}
      onBack={() => {
        if (navigation) navigation.performBack()
        else void openRoute(parent, { replace: true })
      }}
      onOpenTicket={() => {
        ensureTicket.mutate(undefined, {
          onSuccess: (ticket) => {
            void openRoute(`${ticket.boardPath}?task=${encodeURIComponent(ticket.taskId)}`)
          },
          onError: (err) => {
            pushToast({
              body: err instanceof Error ? err.message : common('forms.actionFailed'),
              title: projectName,
            })
          },
        })
      }}
      projectName={projectName}
    />
  )
}
