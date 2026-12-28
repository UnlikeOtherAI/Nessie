import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EXECUTOR_SESSION_START_PROMPT_MAX, type ExecutorSessionStartBody,
  type ExecutorCodingEffort, type ExecutorSessionStartStatus } from '@nessie/schemas'

import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { actionRefusal } from '../../../facades/executors/session-actions'
import {
  useExecutorSessionStart, type useExecutorSessionStartOptions, useStartExecutorSession,
} from '../../../facades/executors/session-starts'
import { COMPUTERS_PATH } from '../../../navigation/computers'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

type Choices = ReturnType<typeof useExecutorSessionStartOptions>

/** Show a failed refresh where the person is working, including in an open form. */
export const NewSessionNotice = ({ choices }: { choices: Choices }) => {
  const { t } = useTranslation('dev')
  if (choices.isError) return (
    <QueryState query={choices} className="mb-4" loadingLabel={t('machines.loading')}
      errorLabel={t('newSession.optionsFailed')}>{() => null}</QueryState>
  )
  return choices.data?.unavailable ? (
    <p className="mb-4 text-sm text-[color:var(--tx2)]" data-testid="dev-new-session-unavailable">
      {t(`newSession.unavailable.${choices.data.unavailable}`)}</p>
  ) : null
}

type NewSessionDialogProps = {
  choices: Choices
  computerLabel: string
  executorId: string
  onClose: () => void
  open: boolean
}

const PROVIDER_NAMES = { claude: 'Claude Code', codex: 'Codex' } as const
const PROVIDERS = ['codex', 'claude'] as const
type Provider = typeof PROVIDERS[number]

/** The refusals said in their own words; anything else is "Codex didn't start". */
const KNOWN_REFUSALS = new Set([
  'coding_session_folder_unreachable',
  'coding_session_path_invalid', 'coding_session_quota_exceeded', 'coding_session_root_unavailable',
  'coding_session_root_unknown', 'not_started', 'outcome_unknown',
  'coding_session_model_unavailable',
])

/**
 * Dev's New session (docs/standards/dev-section.md → "Starting a session").
 * The person names a folder and a first prompt; their Personal Assistant
 * starts Codex there, and the page follows the start until the session exists,
 * then opens it. A refusal or a pending approval is said here, with the way to
 * the conversation where the assistant explains it.
 */
export const NewSessionDialog = (
  { choices, computerLabel, executorId, onClose, open }: NewSessionDialogProps,
) => {
  const { t } = useTranslation('dev')
  const { t: tCommon } = useTranslation('common')
  const openRoute = useOpenRoute()
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const { refetch: refreshChoices } = choices
  const rootNames = choices.data?.rootNames ?? []
  const modelCatalog = choices.data?.modelCatalog
  const providers = PROVIDERS.filter(name => modelCatalog?.providers[name])
  const initialProvider = providers[0] ?? 'codex'
  const available = choices.isSuccess && choices.data?.unavailable === null
  const [root, setRoot] = useState(rootNames[0] ?? '')
  // A refreshed list must never silently move an open draft to another folder.
  const rootAvailable = rootNames.includes(root)
  if (!open && !rootAvailable && rootNames[0]) setRoot(rootNames[0])
  const [path, setPath] = useState('')
  const [prompt, setPrompt] = useState('')
  const [provider, setProvider] = useState<Provider>(initialProvider)
  // Only a new draft may default to the first provider. A poll must not
  // redirect the prompt to a different coding agent.
  if (!open && provider !== initialProvider) setProvider(initialProvider)
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<ExecutorCodingEffort | ''>('')
  const [promptError, setPromptError] = useState<string | undefined>()
  // One id per attempt: a retry after a lost answer repeats the same start.
  const [attempt, setAttempt] = useState<ExecutorSessionStartBody | null>(null)
  const start = useStartExecutorSession(executorId)
  const following = start.data && start.data.state !== 'unavailable' ? start.data.id : undefined
  const status = useExecutorSessionStart(executorId, following)
  const current: ExecutorSessionStartStatus | undefined = status.data ?? start.data
  const sessionId = current?.state === 'started' ? current.sessionId : null
  const providerMissing = providers.length > 0 && !providers.includes(provider)
  const catalog = modelCatalog?.providers[provider]
  const models = catalog?.status === 'listed' ? catalog.models : []
  const selected = models.find(row => model ? row.selectable && row.id === model : row.isDefault)
  const efforts = selected?.efforts?.filter(row => row.selectable !== false) ?? []
  const choiceInvalid = Boolean(modelCatalog || model || effort || provider !== 'codex') &&
    (!selected || Boolean(effort && !efforts.some(row => row.level === effort)))
  const modelRefused = current?.state === 'unavailable' && current.reason === 'model_unavailable'
    || current?.state === 'refused' && current.code === 'coding_session_model_unavailable'

  useEffect(() => {
    if (modelRefused) void refreshChoices()
  }, [modelRefused, refreshChoices])

  const reset = () => {
    setAttempt(null)
    start.reset()
  }
  const handleClose = () => {
    reset()
    setPath('')
    setPrompt('')
    setProvider(initialProvider)
    setModel('')
    setEffort('')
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

  const busy = start.isPending || current?.state === 'starting'
  // A refusal allows a corrected start with a new id. A lost response only
  // allows replaying the original attempt, so edits would be discarded.
  const refusedOutright = start.isError && actionRefusal(start.error) !== null
  const editable = !attempt || current?.state === 'unavailable'
    || current?.state === 'refused' && current.code !== 'outcome_unknown' || refusedOutright
  const canStart = editable && !busy && available && rootAvailable && !choiceInvalid
  const send = (body: ExecutorSessionStartBody) => {
    setAttempt(body)
    start.mutate(body)
  }
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canStart) return
    const trimmed = prompt.trim()
    if (!trimmed) {
      setPromptError(tCommon('required'))
      return
    }
    const folder = path.trim() ? `${root}/${path.trim()}` : root
    send({
      id: crypto.randomUUID(), root, ...(path.trim() ? { path: path.trim() } : {}), prompt: trimmed,
      ...(modelCatalog ? { agent: provider } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}),
      message: t('newSession.message', { agent: PROVIDER_NAMES[provider], computer: computerLabel, folder, prompt: trimmed }),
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
  const refusedFolder = attempt?.path ? `${attempt.root}/${attempt.path}` : attempt?.root ?? root

  return (
    <Dialog dismissDisabled={start.isPending} initialFocusRef={promptRef} onClose={handleClose} open={open}
      description={t('newSession.description', { computer: computerLabel })} title={t('newSession.title')}>
      <form className="grid gap-4" data-testid="dev-new-session" noValidate onSubmit={handleSubmit}>
        {modelCatalog || model || effort || provider !== 'codex' ? <>
          {providers.length > 1 || providerMissing ? <FormField id="dev-new-session-agent" label={t('newSession.codingAgent')}
            error={providerMissing && editable ? t('newSession.agentMissing', { agent: PROVIDER_NAMES[provider] }) : undefined}>
            <Select disabled={!editable} value={provider} onChange={(event) => {
              setProvider(event.target.value as Provider)
              setModel('')
              setEffort('')
            }}>
              {providerMissing ? <option disabled value={provider}>{PROVIDER_NAMES[provider]}</option> : null}
              {providers.map(name => <option key={name} value={name}>{PROVIDER_NAMES[name]}</option>)}
            </Select>
          </FormField> : null}
          <FormField id="dev-new-session-model" label={t('newSession.model')}>
            <Select disabled={!editable || catalog?.status !== 'listed'} value={model} onChange={(event) => {
              setModel(event.target.value)
              setEffort('')
            }}>
              {model && !selected ? <option value={model}>{model}</option> : null}
              <option value="">{t('newSession.providerDefault')}</option>
              {models.filter(row => row.id !== 'default' && (row.selectable || row.id !== model)).map(row => (
                <option disabled={!row.selectable} key={row.id} value={row.id}>{row.selectable
                  ? row.displayName : t('newSession.modelRestricted', { model: row.displayName })}</option>
              ))}
            </Select>
            {selected?.description ? <p className="text-xs text-[color:var(--tx3)]">{selected.description}</p> : null}
            {choiceInvalid && !providerMissing && editable ? <p className="text-xs text-[color:var(--tx3)]">
              {t(catalog?.status === 'unavailable' ? 'newSession.unavailable.model_unavailable'
                : catalog?.status === 'listed' ? 'newSession.chooseModel' : 'newSession.modelsUnknown')}
            </p> : null}
          </FormField>
          {efforts.length || effort ? <FormField id="dev-new-session-effort" label={t('newSession.effort')}>
            <Select disabled={!editable} value={effort}
              onChange={(event) => setEffort(event.target.value as typeof effort)}>
              <option value="">{t('newSession.providerDefault')}</option>
              {effort && !efforts.some(row => row.level === effort)
                ? <option disabled value={effort}>{t(`newSession.efforts.${effort}`)}</option> : null}
              {efforts.map(row => (
                <option key={row.level} value={row.level}>{t(`newSession.efforts.${row.level}`)}</option>
              ))}
            </Select>
          </FormField> : null}
        </> : null}
        {editable ? <NewSessionNotice choices={choices} /> : null}
        <FormField id="dev-new-session-root" label={t('newSession.folder')} required
          error={editable && available && !rootAvailable
            ? t('newSession.refused.coding_session_root_unknown', { folder: root }) : undefined}>
          <Select disabled={!editable} onChange={(event) => setRoot(event.target.value)} value={root}>
            {!rootAvailable ? <option disabled value={root}>{root}</option> : null}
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
              folder: current.code === 'coding_session_folder_unreachable' ? refusedFolder : attempt?.root ?? root,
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
            <button className="admin-button admin-button-primary" disabled={!canStart} type="submit">
              {t('newSession.start')}</button>
          ) : null}
        </div>
      </form>
    </Dialog>
  )
}
