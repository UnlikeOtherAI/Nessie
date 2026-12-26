import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import {
  DEEP_TEST_PATH,
  securityFindingPath,
  securityProjectPath,
} from '../components/features/deep-test/deep-test-paths'
import { useDeepTestWords } from '../components/features/deep-test/deep-test-words'
import { FindingPage } from '../components/features/deep-test/FindingPage'
import { SecurityProjectGate } from '../components/features/deep-test/SecurityProjectGate'
import { SecurityProjectMembersDialog } from '../components/features/deep-test/SecurityProjectMembersDialog'
import { SecurityReviewPage } from '../components/features/deep-test/SecurityReviewPage'
import { StartReviewDialog } from '../components/features/deep-test/StartReviewDialog'
import { Button } from '../components/primitives/Button'
import { Notice } from '../components/primitives/Notice'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  downloadSecurityReport,
  fetchSecurityReportContent,
  useAddSecurityProjectMember,
  useControlSecurityReview,
  useDeepTestAccess,
  useDeepTestFinding,
  useDeepTestProjectDetail,
  useEnsureSecurityFindingTicket,
  useRemoveSecurityProjectMember,
  useRequestSecurityReport,
  useStartSecurityReview,
} from '../facades/deeptest/hooks'
import { useDeepTestLive } from '../facades/deeptest/useDeepTestLive'
import { useUsers } from '../facades/users/hooks'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useToasts } from '../providers/ToastProvider'

/**
 * A live security project, backed by Nessie's protected project + board and
 * DeepTest2's parallel multi-track review jobs, WebSocket live updates, and DB reports.
 */
export const SecurityProjectPage = () => {
  const { projectId } = useParams()
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const words = useDeepTestWords()
  const openRoute = useOpenRoute()
  const { pushToast } = useToasts()
  const { token } = useAuthSession()
  const [membersOpen, setMembersOpen] = useState(false)
  const [startReviewOpen, setStartReviewOpen] = useState(false)

  const accessQuery = useDeepTestAccess(Boolean(projectId))
  const verified = accessQuery.data?.access.identity.state === 'verified'
  const detailQuery = useDeepTestProjectDetail(projectId, verified)
  const usersQuery = useUsers(membersOpen)
  const startReview = useStartSecurityReview(projectId ?? '')
  const controlReview = useControlSecurityReview(projectId ?? '')
  const requestReport = useRequestSecurityReport(projectId ?? '')
  const addMember = useAddSecurityProjectMember(projectId ?? '')
  const removeMember = useRemoveSecurityProjectMember(projectId ?? '')

  const reviewId = detailQuery.data?.project.review?.id
  const live = useDeepTestLive({
    enabled: Boolean(projectId && verified && reviewId),
    onFindingAnnouncement: (finding) => {
      pushToast({
        body: `${words.severity(finding.severity).label} · ${finding.title}`,
        title: t('live.findingToastTitle'),
      })
    },
    projectId,
    reviewId,
    token,
  })

  const mergedProject = useMemo(() => {
    const detail = detailQuery.data
    if (!detail) return null
    const saved = detail.project.review
    if (!saved) return detail.project
    // Right after "Review again" the stream may still hold the review before it.
    const baseReview = live.liveReview?.id === saved.id ? live.liveReview : saved
    const parts = baseReview.parts.map((part) => live.trackParts[part.kind] ?? part)
    return {
      ...detail.project,
      review: { ...baseReview, parts },
    }
  }, [detailQuery.data, live.liveReview, live.trackParts])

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

  if (detailQuery.isError || !detailQuery.data || !mergedProject) {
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
        announcements={live.announcements}
        controlBusy={controlReview.isPending}
        coverage={detail.coverage}
        findings={detail.findings}
        liveConnected={live.connected}
        memberCount={detail.memberCount}
        onClearAnnouncements={live.clearAnnouncements}
        onControlReview={(input) => {
          controlReview.mutate(input, {
            onError: (err) => {
              pushToast({
                body: err instanceof Error ? err.message : common('forms.actionFailed'),
                title: detail.project.name,
              })
            },
          })
        }}
        onDownloadReport={(reportId) => downloadSecurityReport(detail.project.id, reportId, token)}
        onFixAccess={() => {
          void openRoute(DEEP_TEST_PATH)
        }}
        onLoadReportContent={(reportId) => fetchSecurityReportContent(detail.project.id, reportId, token)}
        onOpenFinding={(findingId) => {
          void openRoute(securityFindingPath(detail.project.id, findingId))
        }}
        onOpenMembers={() => setMembersOpen(true)}
        onRequestReport={async (input) => {
          await requestReport.mutateAsync(input)
        }}
        onStartReview={() => setStartReviewOpen(true)}
        project={mergedProject}
        reports={detail.reports}
        reviews={detail.reviews}
      />
      <StartReviewDialog
        defaultDecepticonTarget={detail.project.decepticonTarget}
        defaultTracks={detail.project.defaultTracks}
        onClose={() => setStartReviewOpen(false)}
        onStart={async (config) => {
          await startReview.mutateAsync(config)
        }}
        open={startReviewOpen}
        projectName={detail.project.name}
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
