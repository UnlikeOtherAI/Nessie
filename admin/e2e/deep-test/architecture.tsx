import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import { FindingPage } from '../../src/components/features/deep-test/FindingPage'
import { ImportFindingsDialog } from '../../src/components/features/deep-test/ImportFindingsDialog'
import { DEFAULT_INFERENCE } from '../../src/components/features/deep-test/InferenceChoice'
import { ReviewPage } from '../../src/components/features/deep-test/ReviewPage'
import { StartReviewDialog } from '../../src/components/features/deep-test/StartReviewDialog'
import type { FindingDetail, FindingSummary, ReviewProject } from '../../src/lib/deep-test-model'
import {
  architectureCoverage, architectureFindings, architectureReviews, runningArchitectureReview, website,
} from './architecture-data'

const params = new URLSearchParams(window.location.search)
const state = params.get('review')
const PATH = '/projects/website/architecture'
const canEdit = params.get('edit') !== '0'

const seen: ReviewProject = {
  ...website, canEdit,
  ...(state === 'none' ? { repository: null, review: null } : state === 'running' ? { review: runningArchitectureReview } : {}),
}
const found = (): FindingDetail[] => state === 'none' ? []
  : state === 'running' ? architectureFindings.slice(5, 11) : architectureFindings
// Decisions outlast a page here as they do in Nessie, so a finding opened after one shows it.
let current = found()

const wait = (ms: number) => new Promise((done) => { window.setTimeout(done, ms) })

/** An ordinary project's Architecture section, with decisions that take effect. */
export const ArchitectureRoute = ({ finding = false, initialHelpOpen }: {
  finding?: boolean
  initialHelpOpen?: boolean
}) => {
  const navigate = useNavigate()
  const { findingId } = useParams()
  const [findings, setFindings] = useState(current)
  const [starting, setStarting] = useState(params.get('start') === '1')
  const [importing, setImporting] = useState<readonly FindingSummary[] | null>(() =>
    params.get('import') === '1' ? current.filter(({ decision }) => decision === 'new') : null)
  const change = (ids: readonly string[], edit: (finding: FindingDetail, index: number) => FindingDetail) => {
    current = current.map((item, index) => ids.includes(item.id) ? edit(item, index) : item)
    setFindings(current)
  }
  const ignore = (ids: readonly string[], ignored: boolean) => change(ids, (item) => ({ ...item,
    decision: ignored ? 'ignored' : 'new', ignored: ignored ? { at: new Date().toISOString(), by: 'Alex Morgan' } : null }))

  const detail = findings.find((item) => item.id === findingId)
  if (finding && detail) {
    return <FindingPage commit={seen.review?.commit ?? ''} finding={detail} initialHelpOpen={initialHelpOpen}
      onBack={() => navigate(PATH)} onIgnore={canEdit ? (ignored) => ignore([detail.id], ignored) : undefined}
      onOpenTicket={canEdit || detail.ticket ? () => navigate('/projects/website/board') : undefined}
      projectName={seen.name} security={false} />
  }
  return (
    <>
      <ReviewPage
        coverage={state ? null : architectureCoverage}
        decisions={canEdit ? { busy: false, onCreateTickets: setImporting,
          onIgnore: (rows, ignored) => ignore(rows.map(({ id }) => id), ignored) } : undefined}
        findings={findings} initialHelpOpen={initialHelpOpen}
        onControlReview={canEdit ? () => undefined : undefined}
        onOpenBoard={() => navigate('/projects/website/board')}
        onOpenFinding={(id) => navigate(`${PATH}/findings/${id}`)}
        onRequestReport={async () => undefined}
        onShowReview={() => undefined}
        onStartReview={canEdit ? () => setStarting(true) : undefined}
        project={seen} reviews={state === 'none' ? [] : state === 'running' ? [runningArchitectureReview, ...architectureReviews] : architectureReviews}
      />
      {starting ? (
        <StartReviewDialog inference={DEFAULT_INFERENCE} onClose={() => setStarting(false)}
          onKeepPrivate={() => navigate('/dev/deeptest')} onStart={async () => { await wait(300) }}
          project={seen} />
      ) : null}
      {importing ? (
        <ImportFindingsDialog
          boards={[{ id: 'board-1', isDefault: true, name: 'Web shop' }, { id: 'board-2', isDefault: false, name: 'Platform' }]}
          findings={importing}
          onClose={() => setImporting(null)}
          onImport={async ({ findingIds, groupBy }, onProgress) => {
            for (let made = 0; made < findingIds.length; made += 10) { onProgress(made); await wait(150) }
            change(findingIds, (item, index) => ({ ...item, decision: 'ticket',
              ticket: { id: `task-${index}`, key: `WEB-${60 + index}`, progress: 'todo' } }))
            return { boardPath: '/projects/website/board', epics: groupBy === 'none' ? 0 : 3, tickets: findingIds.length }
          }}
          onOpenBoard={(path) => navigate(path)}
        />
      ) : null}
    </>
  )
}
