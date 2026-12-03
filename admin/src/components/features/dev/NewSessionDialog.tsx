import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EXECUTOR_SESSION_START_PROMPT_MAX, type ExecutorSessionStartBody,
  type ExecutorSessionStartStatus } from '@nessie/schemas'

import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { actionRefusal } from '../../../facades/executors/session-actions'
import { useExecutorSessionStart, useStartExecutorSession } from '../../../facades/executors/session-starts'
import { COMPUTERS_PATH } from '../../../navigation/computers'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

type NewSessionDialogProps = {
  computerLabel: string
  executorId: string
  onClose: () => void
  open: boolean
  rootNames: string[]
}

/** The refusals said in their own words; anything else is "Codex didn't start". */
const KNOWN_REFUSALS = new Set([
  'coding_session_folder_unreachable',
  'coding_session_path_invalid', 'coding_session_quota_exceeded', 'coding_session_root_unavailable',
  'coding_session_root_unknown', 'not_started', 'outcome_unknown',
])

/**
 * Dev's New session (docs/standards/dev-section.md → "Starting a session").
 * The person names a folder and a first prompt; their Personal Assistant
 * starts Codex there, and the page follows the start until the session exists,
 * then opens it. A refusal or a pending approval is said here, with the way to
 * the conversation where the assistant explains it.
 */
export const NewSessionDialog = ({ computerLabel, executorId, onClose, open, rootNames }: NewSessionDialogProps) => {
  const { t } = useTranslation('dev')
  const { t: tCommon } = useTranslation('common')
  const openRoute = useOpenRoute()
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const [root, setRoot] = useState(rootNames[0] ?? '')
  const [path, setPath] = useState('')
  const [prompt, setPrompt] = useState('')
  const [promptError, setPromptError] = useState<string | undefined>()
  // One id per attempt: a retry after a lost answer repeats the same start.
  const [attempt, setAttempt] = useState<ExecutorSessionStartBody | null>(null)
  const start = useStartExecutorSession(executorId)
  const following = start.data && start.data.state !== 'unavailable' ? start.data.id : undefined
  const status = useExecutorSessionStart(executorId, following)
  const current: ExecutorSessionStartStatus | undefined = status.data ?? start.data
  const sessionId = current?.state === 'started' ? current.sessionId : null

  const reset = () => {
    setAttempt(null)
    start.reset()
  }
  const handleClose = () => {
    reset()
    setPath('')
    setPrompt('')
    setPromptError(undefined)
    onClose()
  }

  useEffect(() => {
    if (!sessionId) return
    handleClose()
    void openRoute(`/dev/${executorId}/${sessionId}`)
    // Opening the session is the one thing a started start does, once.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleClose and openRoute change every render
  }, [executorId, sessionId])

  const send = (body: ExecutorSessionStartBody) => {
    setAttempt(body)
    start.mutate(body)
  }
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = prompt.trim()
    if (!trimmed) {
      setPromptError(tCommon('required'))
      return
    }
    const folder = path.trim() ? `${root}/${path.trim()}` : root
    send({
      id: crypto.randomUUID(), root, ...(path.trim() ? { path: path.trim() } : {}), prompt: trimmed,
      message: t('newSession.message', { computer: computerLabel, folder, prompt: trimmed }),
    })
  }

  const openConversation = (channelId: string) => {
    handleClose()
    void openRoute(`/channels/${channelId}`)
  }
  const conversationLink = current && 'channelId' in current ? (
    <button className="admin-button admin-button-secondary" type="button"
      onClick={() => openConversation(current.channelId)}>{t('newSession.openConversation')}</button>
  ) : null
  const busy = start.isPending || current?.state === 'starting'
  const editable = !attempt || current?.state === 'unavailable' || current?.state === 'refused' || start.isError
  // A request the server refused outright stored nothing, and the same id would be refused again:
  // the person corrects the form and starts afresh. Only a lost answer repeats its attempt.
  const refusedOutright = start.isError && actionRefusal(start.error) !== null
  const refusedFolder = attempt?.path ? `${attempt.root}/${attempt.path}` : attempt?.root ?? root

  return (
    <Dialog dismissDisabled={start.isPending} initialFocusRef={promptRef} onClose={handleClose} open={open}
      description={t('newSession.description', { computer: computerLabel })} title={t('newSession.title')}>
      <form className="grid gap-4" data-testid="dev-new-session" noValidate onSubmit={handleSubmit}>
        <FormField id="dev-new-session-root" label={t('newSession.folder')} required>
          <Select disabled={!editable} onChange={(event) => setRoot(event.target.value)} value={root}>
            {rootNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </Select>
        </FormField>
        <FormField id="dev-new-session-path" label={t('newSession.path')}>
          <Input autoComplete="off" disabled={!editable} onChange={(event) => setPath(event.target.value)}
            placeholder={t('newSession.pathPlaceholder')} value={path} />
          <p className="text-xs text-[color:var(--tx3)]">{t('newSession.pathHint', { folder: root })}</p>
        </FormField>
        <FormField error={promptError} id="dev-new-session-prompt" label={t('newSession.prompt')} required>
          <Textarea ref={promptRef} disabled={!editable} maxLength={EXECUTOR_SESSION_START_PROMPT_MAX} rows={6}
            value={prompt}
            placeholder={t('newSession.promptPlaceholder')}
            onChange={(event) => { setPrompt(event.target.value); setPromptError(undefined) }} />
        </FormField>

        {busy ? <p className="text-sm text-[color:var(--tx2)]" data-testid="dev-new-session-starting" role="status">
          {t('newSession.starting', { computer: computerLabel })}</p> : null}
        {current?.state === 'waiting_approval' ? (
          <Notice data-testid="dev-new-session-approval" role="status" tone="warning">
            {t('newSession.waitingApproval')}</Notice>
        ) : null}
        {current?.state === 'unavailable' ? (
          <Notice data-testid="dev-new-session-refused" role="alert" tone="danger">
            {t(`newSession.unavailable.${current.reason}`)}</Notice>
        ) : null}
        {current?.state === 'refused' ? (
          <Notice data-testid="dev-new-session-refused" role="alert" tone="danger">{KNOWN_REFUSALS.has(current.code)
            ? t(`newSession.refused.${current.code}`, {
              folder: current.code === 'coding_session_folder_unreachable' ? refusedFolder : root,
            }) : t('newSession.refused.other')}</Notice>
        ) : null}
        {start.isError ? <Notice role="alert" tone="danger">
          {t(refusedOutright ? 'newSession.sendRefused' : 'newSession.sendFailed')}</Notice> : null}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {current?.state === 'unavailable' && current.reason === 'assistant_no_access' ? (
            <button className="admin-button admin-button-secondary" type="button" onClick={() => {
              handleClose()
              void openRoute(`${COMPUTERS_PATH}/${executorId}?tab=agents`)
            }}>{t('newSession.openAgents')}</button>
          ) : null}
          {conversationLink}
          {start.isError && attempt && !refusedOutright ? (
            <button className="admin-button admin-button-primary" type="button" onClick={() => send(attempt)}>
              {t('newSession.retry')}</button>
          ) : editable ? (
            <button className="admin-button admin-button-primary" disabled={busy || !root} type="submit">
              {t('newSession.start')}</button>
          ) : null}
        </div>
      </form>
    </Dialog>
  )
}
