import './site-agent-product.css'
import type { SiteAgentFrameTransport } from '@nessie/site-agent-browser'
import { MessageMarkdown } from './MessageMarkdown'
import { SiteAgentHostResourceCard } from './SiteAgentHostResourceCard'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../primitives/icons'
import { useSiteAgentHostHistory } from '../../providers/SiteAgentHostChatController'
import { useSiteAgent } from '../../providers/site-agent-context'

const renderMessageText = (text: string) => text

/** One transcript and composer for the protected embed and Nessie's own drawer. */
export const SiteAgentChat = ({ creditRecovery, onReconnect, assistantName, presentation, hostTransport }: {
  hostTransport?: SiteAgentFrameTransport; presentation?: 'product'; assistantName?: string; creditRecovery?: ReactNode; onReconnect?: () => void
}) => {
  const { t } = useTranslation('common')
  const agent = useSiteAgent()
  const history = useSiteAgentHostHistory()
  const messageId = useId()
  const transcript = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const following = useRef(true)
  const [draft, setDraft] = useState('')
  const [hasNewMessages, setHasNewMessages] = useState(false)
  useLayoutEffect(() => { setDraft('') }, [history?.conversationId])
  const messages = agent?.messages
  const busy = agent?.busy
  const candidate = agent?.procedureCandidate
  const saving = agent?.saving
  const saved = agent?.saved
  const screenshot = agent?.screenshot
  const failure = agent?.error
  useLayoutEffect(() => {
    if (!failure) return
    const message = messages && [...messages].reverse().find((value) => value.role === 'user')
    if (message) setDraft(message.content)
  }, [failure, messages])

  const readLatest=history?.readLatest
  const latest = useCallback(() => {
    const node = transcript.current
    if (node) node.scrollTop = node.scrollHeight
    following.current = true
    setHasNewMessages(false)
    readLatest?.()
  },[readLatest])
  useEffect(()=>{
    const visible=()=>{
      if(following.current && document.visibilityState==='visible') requestAnimationFrame(latest)
    }
    const unsubscribe=hostTransport?.subscribeVisibility(visible)
    document.addEventListener('visibilitychange',visible)
    return()=>{unsubscribe?.();document.removeEventListener('visibilitychange',visible)}
  },[hostTransport,latest])
  useLayoutEffect(() => {
    if (following.current) latest()
    else setHasNewMessages(true)
  }, [messages, busy, candidate, saving, saved, screenshot, latest])
  useLayoutEffect(() => {
    const field = composer.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = `${Math.min(field.scrollHeight, 144)}px`
  }, [draft])

  if (!agent?.enabled) return null
  const send = () => {
    if (!draft.trim() || agent.busy || agent.canSend === false) return
    following.current = true
    setDraft('')
    composer.current?.focus()
    void agent.send(draft)
  }
  const submit = (event: FormEvent) => { event.preventDefault(); send() }
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    send()
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-3" data-nessie-site-agent-chat data-presentation={presentation} data-nessie-site-agent-ignore>
    {agent.canTeach ? <p className="shrink-0 border-b border-[var(--sep)] px-3 pb-3 text-xs leading-relaxed text-[color:var(--tx2)]"
      data-testid="site-agent-teaching">{t('siteAgent.teaching')}</p> : null}
    <div aria-live="polite" aria-relevant="additions text"
      className={`flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain ${presentation === 'product' ? 'pr-1' : 'px-3'}`}
      onScroll={() => {
        const node = transcript.current
        if (!node) return
        following.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 48
        if (following.current) { setHasNewMessages(false); history?.readLatest() }
      }} ref={transcript} role="log" tabIndex={-1}>
      {presentation === 'product' && agent.messages.length === 0 ? <div data-site-agent-hero><p>{t('siteAgent.intro')}</p></div> : null}
      {presentation !== 'product' && agent.messages.length === 0 ? <article aria-label={assistantName ?? t('siteAgent.agent')}
        className="flex max-w-[92%] shrink-0 flex-col items-start gap-1 self-start" data-site-agent-message="assistant">
        <span className="px-1 text-[11px] font-medium text-[color:var(--tx2)]">{assistantName ?? t('siteAgent.agent')}</span>
        <div data-site-agent-message-body
          className="rounded-2xl rounded-bl-sm bg-[var(--panel-soft)] px-3 py-2.5 text-sm leading-relaxed text-[color:var(--tx)]">
          {t('siteAgent.intro')}
        </div>
      </article> : null}
      {history?.hasEarlier ? <button className="admin-button admin-button-secondary min-h-11 shrink-0 self-center"
        disabled={history.loading || agent.busy} type="button" onClick={() => {
          following.current = false
          const previous = transcript.current?.scrollHeight ?? 0
          const top = transcript.current?.scrollTop ?? 0
          void history.loadEarlier().then(() => requestAnimationFrame(() => {
            if (transcript.current) transcript.current.scrollTop = top + transcript.current.scrollHeight - previous
          }))
        }}>{t('siteAgent.earlierMessages')}</button> : null}
      {agent.messages.map((message, index) => {
        const label = message.source === 'finance-help' ? t('siteAgent.financeHelpSource')
          : message.role === 'user' ? t('siteAgent.you') : assistantName ?? t('siteAgent.agent')
        return <article aria-label={label}
        className={`flex max-w-[92%] shrink-0 flex-col gap-1 ${message.role === 'user' ? 'self-end items-end' : 'self-start items-start'}`}
        data-site-agent-message={message.role} data-site-agent-message-source={message.source} key={index}>
        <span className="px-1 text-[11px] font-medium text-[color:var(--tx2)]">
          {label}
        </span>
        {message.content ? <div data-site-agent-message-body className={`min-w-0 max-w-full break-words rounded-2xl px-3 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere] ${message.role === 'user'
          ? 'rounded-br-sm bg-[var(--accent)] text-[color:var(--on-accent)]'
          : 'rounded-bl-sm bg-[var(--panel-soft)] text-[color:var(--tx)]'}`}><MessageMarkdown renderInlineText={renderMessageText}
            renderDiagrams={false} resolveAttachmentImages={false}>{message.content}</MessageMarkdown></div> : null}
        {message.cards?.map((reference)=> <SiteAgentHostResourceCard reference={reference} transport={hostTransport}
          key={reference.resource.type+':'+reference.resource.id} />)}
      </article>})}
      {screenshot ? <figure className="w-full max-w-[92%] shrink-0 self-start" data-testid="site-agent-screenshot">
        <img alt={t('siteAgent.screenshot')} className="max-h-56 w-full rounded-lg border border-[var(--sep)] object-contain"
          height={screenshot.height} src={screenshot.dataUrl} width={screenshot.width} />
        <figcaption className="px-1 pt-1 text-[11px] text-[color:var(--tx2)]">
          {t('siteAgent.screenshot')} · {screenshot.width} × {screenshot.height}
        </figcaption>
      </figure> : null}
      {agent.busy ? <p className="flex w-fit shrink-0 items-center gap-2 rounded-2xl rounded-bl-sm bg-[var(--panel-soft)] px-3 py-2.5 text-sm text-[color:var(--tx2)]"
        role="status"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current motion-safe:animate-pulse" />
        {t('siteAgent.working')}</p> : null}
      {agent.canTeach && agent.procedureCandidate ? <section aria-label={t('siteAgent.saveProcedure')}
        className="grid shrink-0 gap-3 border-t border-[var(--sep)] pt-3" data-testid="site-agent-procedure">
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[color:var(--tx2)] [overflow-wrap:anywhere]">
          {agent.procedureCandidate}
        </p>
        <button className="admin-button admin-button-secondary min-h-11"
          disabled={agent.saving || agent.busy || agent.saved === 'saved'}
          onClick={() => { void agent.saveProcedure(agent.procedureCandidate ?? '') }} type="button">
          {t(agent.saving ? 'siteAgent.reviewing' : 'siteAgent.saveProcedure')}
        </button>
      </section> : null}
      {agent.saved ? <p className="shrink-0 text-sm leading-relaxed text-[color:var(--tx2)]" role="status">
        {t(agent.saved === 'saved' ? 'siteAgent.saved' : 'siteAgent.refused')}
      </p> : null}
    </div>
    {hasNewMessages ? <button className="admin-button admin-button-secondary min-h-11 shrink-0 self-center"
      onClick={() => { latest(); transcript.current?.focus({ preventScroll: true }) }} type="button">
      {t('siteAgent.latestMessages')}
    </button> : null}
    {agent.error === 'credits' && creditRecovery ? <div className="max-h-[45%] shrink-0 overflow-y-auto">
      {creditRecovery}
    </div> : agent.error ? <p className="shrink-0 text-sm text-[color:var(--danger)]" role="alert">
      {t(agent.error === 'credits' ? 'siteAgent.error' : `siteAgent.failure.${agent.error}`)}
    </p> : null}
    {agent.error === 'access' && onReconnect ? <button className="admin-button admin-button-secondary min-h-11"
      onClick={onReconnect} type="button">{t('siteAgent.retry')}</button> : null}
    {history?.runningElsewhere ? <p role="status" className="text-sm text-[color:var(--tx2)]">
      {t('siteAgent.runningElsewhere')}</p> : null}
    <form className="grid shrink-0 gap-2 border-t border-[var(--sep)] p-3" onSubmit={submit}>
      <label className="sr-only" htmlFor={messageId}>{t('siteAgent.message')}</label>
      <textarea className="admin-input min-h-11 max-h-36 w-full resize-none text-sm leading-relaxed" id={messageId}
        maxLength={4000} onChange={(event) => setDraft(event.target.value)} onKeyDown={keyDown}
        placeholder={t('siteAgent.placeholder')} ref={composer} rows={2} value={draft} />
      <div className="flex justify-end">
        {agent.busy ? <button className="admin-button admin-button-secondary min-h-11 min-w-20" onClick={agent.stop} type="button">
          {t('siteAgent.stop')}
        </button> : <button className="admin-button admin-button-primary min-h-11 min-w-20" disabled={!draft.trim() || agent.canSend === false} type="submit">
          {presentation === 'product' ? <><span className="sr-only">{t('siteAgent.send')}</span>
            <Icon name="arrowUp" size="lg" /></> : t('siteAgent.send')}
        </button>}
      </div>
    </form>
  </div>
}
