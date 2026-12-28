import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { projectBoardName } from '../../../facades/boards/board-name-presentation'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useAddSecurityProjectMember, useRemoveSecurityProjectMember } from '../../../facades/deeptest/hooks'
import {
  downloadReviewReport, fetchReviewReport, useControlReview, useIgnoreFindings, useImportFindings,
  useRequestReviewReport, useReviewDetail, useReviewInference, useSetReviewRepository, useStartReview,
  type ReviewDetailPayload,
} from '../../../facades/deeptest/review-hooks'
import { useDeepTestLive } from '../../../facades/deeptest/useDeepTestLive'
import { useUsers } from '../../../facades/users/hooks'
import type { FindingSummary } from '../../../lib/deep-test-model'
import { RedirectRoute } from '../../../navigation/RedirectRoute'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useToasts } from '../../../providers/ToastProvider'
import {
  architectureFindingPath, DEEP_TEST_PATH, projectArchitecturePath, securityFindingPath, securityProjectPath,
} from './deep-test-paths'
import { useDeepTestWords } from './deep-test-words'
import { ImportFindingsDialog } from './ImportFindingsDialog'
import { DEFAULT_INFERENCE } from './InferenceChoice'
import { RepositoryDialog } from './RepositoryDialog'
import { REVIEW_TABS, ReviewPage } from './ReviewPage'
import { ReviewScreenError, ReviewScreenLoading } from './ReviewScreenState'
import { SecurityProjectMembersDialog } from './SecurityProjectMembersDialog'
import { StartReviewDialog } from './StartReviewDialog'
import { FINDINGS_PARAMS } from './useFindingsView'

type ReviewWorkspaceProps = {
  projectId: string
  /** Which of the two the address is for; a project of the other kind opens at its own. */
  security: boolean
  /** The page's title until the project has been read. */
  title: string
}

/**
 * A project's reviews, read from Nessie and kept up to date while one runs. A security project and the
 * Architecture section of any other project are both this: whoever draws it has settled who may look.
 */
export const ReviewWorkspace = (props: ReviewWorkspaceProps) => {
  const { t } = useTranslation('deepTest')
  const [params] = useSearchParams()
  const [, , , updateSearch] = useTabParam('tab', REVIEW_TABS, 'findings')
  const reviewId = params.get('review')
  const query = useReviewDetail(props.projectId, reviewId)
  /** Shows another review from the start: its lists and filters are not the ones on screen. */
  const showReview = (next: string | null) => updateSearch((search) => {
    for (const name of ['tab', ...FINDINGS_PARAMS]) search.delete(name)
    if (next) search.set('review', next)
    else search.delete('review')
  })

  if (query.isPending) return <ReviewScreenLoading title={props.title} />
  if (query.isError || !query.data) {
    return (
      <ReviewScreenError error={query.error} title={props.title}
        // A review that cannot be read, from an old link say, still leaves the project's latest one.
        action={reviewId ? { label: t('reviews.showLatest'), onSelect: () => showReview(null) }
          : { onSelect: () => void query.refetch() }} />
    )
  }
  if (query.data.project.security !== props.security) {
    return <RedirectRoute to={(props.security ? projectArchitecturePath : securityProjectPath)(props.projectId)} />
  }
  return <LoadedWorkspace detail={query.data} onShowReview={showReview} />
}

const LoadedWorkspace = ({ detail, onShowReview }: {
  detail: ReviewDetailPayload
  onShowReview: (reviewId: string | null) => void
}) => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const { t: projects } = useTranslation('projects')
  const words = useDeepTestWords()
  const openRoute = useOpenRoute()
  const { pushToast } = useToasts()
  const { token } = useAuthSession()
  const [dialog, setDialog] = useState<'members' | 'repository' | 'start' | null>(null)
  const [importing, setImporting] = useState<readonly FindingSummary[] | null>(null)
  const close = () => setDialog(null)

  const { canEdit, id: projectId, name, security } = detail.project
  const latest = detail.project.review
  const older = detail.reviewId && detail.reviewId !== latest?.id
    ? detail.reviews.find((review) => review.id === detail.reviewId) : undefined

  const boards = useProjectBoards(importing ? projectId : undefined)
  const inference = useReviewInference(dialog === 'start')
  const users = useUsers(dialog === 'members')
  const start = useStartReview(projectId)
  const control = useControlReview(projectId)
  const repository = useSetReviewRepository(projectId)
  const importFindings = useImportFindings(projectId)
  const ignore = useIgnoreFindings(projectId)
  const report = useRequestReviewReport(projectId, older?.id ?? null)
  const addMember = useAddSecurityProjectMember(projectId)
  const removeMember = useRemoveSecurityProjectMember(projectId)

  const openFinding = (findingId: string) =>
    void openRoute((security ? securityFindingPath : architectureFindingPath)(projectId, findingId))
  const failed = (error: unknown) =>
    pushToast({ body: error instanceof Error ? error.message : common('forms.actionFailed'), title: name })

  const live = useDeepTestLive({
    // The stream is the latest review's; an older one no longer changes.
    enabled: Boolean(latest) && !older,
    onFindingAnnouncement: (finding) => {
      // A long review finds hundreds. Only what cannot wait interrupts; the page itself lists them all.
      if (finding.severity !== 'critical' && finding.severity !== 'high') return
      pushToast({
        body: `${words.severity(finding.severity).label} · ${finding.title}`,
        onOpen: () => openFinding(finding.findingId),
        title: t('live.findingToastTitle'),
      })
    },
    projectId,
    reviewId: latest?.id,
    token,
  })
  const project = useMemo(() => {
    if (!latest) return detail.project
    // Right after "Review again" the stream may still hold the review before it.
    const base = live.liveReview?.id === latest.id ? live.liveReview : latest
    const parts = base.parts.map((part) => live.trackParts[part.kind] ?? part)
    return { ...detail.project, review: { ...base, parts } }
  }, [detail.project, latest, live.liveReview, live.trackParts])

  const setIgnored = (findings: readonly FindingSummary[], ignored: boolean, undoable = true) => {
    ignore.mutate({ findingIds: findings.map(({ id }) => id), ignored }, {
      onError: failed,
      onSuccess: ({ changed }) => pushToast({
        body: name,
        title: t(ignored ? 'triage.ignored' : 'triage.restored', { count: changed }),
        ...(undoable ? { actionLabel: t('triage.undo'), onOpen: () => setIgnored(findings, !ignored, false) } : {}),
      }),
    })
  }

  return (
    <>
      <ReviewPage
        announcements={live.announcements}
        controlBusy={control.isPending}
        coverage={detail.coverage}
        decisions={canEdit
          ? { busy: ignore.isPending, onCreateTickets: setImporting, onIgnore: setIgnored } : undefined}
        findings={detail.findings}
        memberCount={detail.memberCount}
        onClearAnnouncements={live.clearAnnouncements}
        onControlReview={canEdit ? (input) => control.mutate(input, { onError: failed }) : undefined}
        onDownloadReport={(reportId) =>
          downloadReviewReport({ projectId, reportId, reviewId: older?.id ?? null, token })}
        onFixAccess={canEdit ? () => setDialog('repository') : undefined}
        onLoadReportContent={(reportId) =>
          fetchReviewReport({ projectId, reportId, reviewId: older?.id ?? null, token })}
        onOpenBoard={() => void openRoute(`/projects/${projectId}/board`)}
        onOpenFinding={openFinding}
        onOpenMembers={security ? () => setDialog('members') : undefined}
        onRequestReport={async (input) => { await report.mutateAsync(input) }}
        onShowReview={onShowReview}
        onStartReview={canEdit ? () => setDialog('start') : undefined}
        project={project}
        reports={detail.reports}
        review={older}
        reviews={detail.reviews}
      />
      {dialog === 'start' ? (
        <StartReviewDialog
          inference={inference.data?.options ?? DEFAULT_INFERENCE}
          onClose={close}
          onKeepPrivate={() => {
            close()
            void openRoute(DEEP_TEST_PATH)
          }}
          onStart={async (config) => {
            await start.mutateAsync(config)
            onShowReview(null)
          }}
          project={detail.project}
        />
      ) : null}
      {dialog === 'repository' ? (
        <RepositoryDialog onClose={close} onSave={async (input) => { await repository.mutateAsync(input) }}
          project={detail.project} />
      ) : null}
      {importing ? (
        <ImportFindingsDialog
          boards={boards.data?.filter((board) => !board.managedSourceId && !board.archivedAt).map((board) =>
            ({ id: board.id, isDefault: board.isDefault, name: projectBoardName(board, projects) })) ?? null}
          findings={importing}
          onClose={() => setImporting(null)}
          onImport={(request, onProgress) => importFindings.mutateAsync({ ...request, onProgress })}
          onOpenBoard={(path) => {
            setImporting(null)
            void openRoute(path)
          }}
        />
      ) : null}
      {security ? (
        <SecurityProjectMembersDialog
          members={detail.members}
          onAdd={async (userId) => { await addMember.mutateAsync({ userId }) }}
          onClose={close}
          onRemove={async (userId) => { await removeMember.mutateAsync({ userId }) }}
          open={dialog === 'members'}
          users={users.data ?? []}
        />
      ) : null}
    </>
  )
}
