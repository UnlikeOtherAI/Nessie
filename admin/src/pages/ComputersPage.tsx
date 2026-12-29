import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ExecutorDraftsDialog, type PreparedExecutorPromotion } from '../components/features/executors/ExecutorDraftsDialog'
import { ExecutorAccessChangeDialog, ExecutorPromotionDialog } from '../components/features/executors/ExecutorReviewDialogs'
import { AddComputer } from '../components/features/executors/home/AddComputer'
import { COMPUTER_DOWNLOADS } from '../components/features/executors/home/computer-downloads'
import { ComputersHome } from '../components/features/executors/home/ComputersHome'
import { useComputersHomeData } from '../components/features/executors/home/useComputersHomeData'
import { useComputersShell } from '../components/features/executors/home/useComputersShell'
import { PageFooter } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { getBaseUrl, getExecutorApiOrigin } from '../lib/api-client'
import { activeTeam } from '../lib/teams'
import { COMPUTER_SESSIONS_PATH, computerPath } from '../navigation/computers'
import { parseHashParam, useConsumedHashIntent, useConsumedIntents } from '../navigation/intent'
import { usePrewarm } from '../navigation/prewarm'
import { useAuthSession } from '../providers/AuthSessionProvider'

// `?create=` (any audience; a project's doorway also names `scopeProjectId`,
// and Nessie Computer's "Open Nessie to finish" adds its pairing `code`) and a
// Personal Assistant review link (`#confirmationToken=`) are one-shot intents
// the registry declares for this route (docs/navigation/overview.md §8): each
// is captured once and stripped, so neither a pairing code nor a token
// survives in history or a shared address. A computer is always added as the reader's own, in the
// current team, so the audience a link names opens the same dialog; sharing
// with a project happens on the computer's page. A token this page mints
// itself lives in state only.
const CREATE_INTENTS = ['create', 'scopeProjectId', 'code'] as const
const PAIRING_CODE = /^\d{8}$/
const parseConfirmationToken = parseHashParam('confirmationToken')

/**
 * The Computers home, reached as Admin › Computers and as Your settings ›
 * Your computers: one list of every computer the reader may use, so one
 * screen. Everything that used to stack on this page — adding a computer, a
 * prepared change waiting to be confirmed, the reader's folder edits — is a
 * dialog over it, and everything about one computer is that computer's page.
 */
export const useComputersScreen = () => {
  const { t } = useTranslation('computersHome')
  const { me } = useAuthSession()
  const navigate = useOpenRoute()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const createIntent = useConsumedIntents(CREATE_INTENTS)
  const [adding, setAdding] = useState(false)
  // A code only in memory, for the one dialog it opened.
  const [linkedCode, setLinkedCode] = useState<string | null>(null)
  const [showDrafts, setShowDrafts] = useState(false)
  const linkedToken = useConsumedHashIntent('confirmationToken', parseConfirmationToken)
  const [confirmationToken, setConfirmationToken] = useState<string | null>(null)
  // A promotion prepared here, rather than linked to. Its token is never put in
  // the address; it lives only until the confirmation closes.
  const [prepared, setPrepared] = useState<PreparedExecutorPromotion | null>(null)
  const { catalogue, data, list } = useComputersHomeData()
  const shell = useComputersShell()
  const nessieAddress = getExecutorApiOrigin(getBaseUrl())
  const teamName = activeTeam(me)?.label ?? t('team.yours')

  useEffect(() => {
    if (!createIntent.values.create) return
    const code = createIntent.values.code
    setLinkedCode(code && PAIRING_CODE.test(code) ? code : null)
    setAdding(true)
  }, [createIntent.serial, createIntent.values.code, createIntent.values.create])
  useEffect(() => {
    if (linkedToken.value) setConfirmationToken(linkedToken.value)
  }, [linkedToken])

  // A linked review names its change in the query; one prepared here carries
  // its own id. Either way the token is held in memory beside it.
  const linkedAccessChangeId = searchParams.get('accessChange')
  const linkedPromotionId = searchParams.get('promotion')
  const promotionId = prepared?.promotionId ?? linkedPromotionId
  const promotionToken = prepared ? prepared.confirmationToken : confirmationToken

  const clearLinkedReview = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('accessChange')
    next.delete('promotion')
    setSearchParams(next, { replace: true, state: location.state })
    setConfirmationToken(null)
    setPrepared(null)
  }

  const close = () => { setAdding(false); setLinkedCode(null) }
  const finished = (executorId: string, destination: 'computer' | 'agents') => {
    close()
    void navigate(computerPath(executorId) + (destination === 'agents' ? '?tab=agents' : ''))
  }
  const preparedChange = (promotion: PreparedExecutorPromotion) => {
    setShowDrafts(false)
    setPrepared(promotion)
  }
  return { t, me, navigate, data, list, catalogue, nessieAddress, teamName, shell, adding, setAdding, linkedCode,
    close, finished, showDrafts, setShowDrafts, preparedChange, linkedAccessChangeId, confirmationToken,
    clearLinkedReview, promotionId, promotionToken }
}

const ComputersScreen = ({ personal }: { personal: boolean }) => {
  const prewarm = usePrewarm()
  const { t, me, navigate, data, list, catalogue, nessieAddress, teamName, shell, adding, setAdding, linkedCode,
    close, finished, showDrafts, setShowDrafts, preparedChange, linkedAccessChangeId, confirmationToken,
    clearLinkedReview, promotionId, promotionToken } = useComputersScreen()

  return (
    <>
      <ComputersHome
        data={data}
        footer={<PageFooter><PaginationFooter {...list} /></PageFooter>}
        loading={list.query.isPending}
        manifest={COMPUTER_DOWNLOADS}
        nessieAddress={nessieAddress}
        onAddComputer={() => setAdding(true)}
        {...(shell.kind === 'desktop' ? { onConnectThisComputer: () => setAdding(true) } : {})}
        onOpenComputer={(executorId) => void navigate(computerPath(executorId))}
        onPrewarmComputer={(executorId) => prewarm(computerPath(executorId))}
        onRetryList={list.query.isError ? () => void list.query.refetch({ cancelRefetch: false }) : undefined}
        onReviewDrafts={() => setShowDrafts(true)}
        scrollKey={personal ? 'executors:personal-list' : 'executors:list'}
        sessionsHref={COMPUTER_SESSIONS_PATH}
        shell={shell}
        teamName={teamName}
        teamId={me?.context.teamId}
        title={personal ? t('titlePersonal') : t('title')}
      />

      <AddComputer
        {...(linkedCode ? { initialCode: linkedCode } : {})}
        manifest={COMPUTER_DOWNLOADS}
        nessieAddress={nessieAddress}
        onClose={close}
        onFinished={finished}
        open={adding}
        shell={shell}
        teamName={teamName}
      />

      <ExecutorDraftsDialog
        executors={catalogue.data ?? []}
        onClose={() => setShowDrafts(false)}
        onPrepared={preparedChange}
        open={showDrafts}
      />

      {linkedAccessChangeId ? (
        <ExecutorAccessChangeDialog
          accessChangeId={linkedAccessChangeId}
          confirmationToken={confirmationToken}
          onClose={clearLinkedReview}
          open
        />
      ) : null}

      {promotionId ? (
        <ExecutorPromotionDialog
          confirmationToken={promotionToken}
          onClose={clearLinkedReview}
          open
          promotionId={promotionId}
        />
      ) : null}
    </>
  )
}

/** Admin › Computers: every computer this person may use. */
export const ComputersPage = () => <ComputersScreen personal={false} />

/** Your settings › Your computers: the same list, reached from the person's own settings. */
export const YourComputersPage = () => <ComputersScreen personal />
