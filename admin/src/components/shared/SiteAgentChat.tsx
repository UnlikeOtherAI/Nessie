import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSiteAgent } from '../../providers/site-agent-context'

/** The first-party pilot chat shares its lifetime with the selected team, inside the page's Help rail. */
export const SiteAgentChat = () => {
  const { t } = useTranslation('common')
  const agent = useSiteAgent()
  const [draft, setDraft] = useState('')
  if (!agent?.enabled) return null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!draft.trim() || agent.busy) return
    const message = draft
    setDraft('')
    void agent.send(message)
  }
  return <div className="flex min-h-0 flex-1 flex-col gap-4" data-nessie-site-agent-ignore>
    <p className="text-sm text-[color:var(--tx2)]">{t('siteAgent.intro')}</p>
    {agent.canTeach ? <p className="text-xs text-[color:var(--tx2)]" data-testid="site-agent-teaching">
      {t('siteAgent.teaching')}
    </p> : null}
    <div aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto" role="log">
      {agent.messages.map((message, index) => <div key={index} className="grid gap-1">
        <span className="text-xs font-semibold text-[color:var(--tx2)]">
          {t(message.role === 'user' ? 'siteAgent.you' : 'siteAgent.agent')}
        </span>
        <p className="whitespace-pre-wrap break-words text-sm text-[color:var(--tx)]">{message.content}</p>
      </div>)}
      {agent.busy ? <p className="text-sm text-[color:var(--tx2)]" role="status">{t('siteAgent.working')}</p> : null}
    </div>
    {agent.error ? <p className="text-sm text-[color:var(--danger)]" role="alert">{t('siteAgent.error')}</p> : null}
    {agent.canTeach && agent.procedureCandidate ? <div className="grid gap-2" data-testid="site-agent-procedure">
      <p className="whitespace-pre-wrap break-words text-sm text-[color:var(--tx2)]">{agent.procedureCandidate}</p>
      <button className="admin-button admin-button-secondary min-h-11" disabled={agent.saving || agent.busy}
        onClick={() => { void agent.saveProcedure(agent.procedureCandidate ?? '') }} type="button">
        {t(agent.saving ? 'siteAgent.reviewing' : 'siteAgent.saveProcedure')}
      </button>
    </div> : null}
    {agent.saved ? <p className="text-sm text-[color:var(--tx2)]" role="status">
      {t(agent.saved === 'saved' ? 'siteAgent.saved' : 'siteAgent.refused')}
    </p> : null}
    <form className="grid gap-2" onSubmit={submit}>
      <label className="text-sm font-medium" htmlFor="site-agent-message">{t('siteAgent.message')}</label>
      <textarea className="admin-input min-h-24 w-full resize-y" id="site-agent-message" maxLength={4000}
        onChange={(event) => setDraft(event.target.value)} rows={3} value={draft} />
      {agent.busy ? <button className="admin-button admin-button-secondary min-h-11" onClick={agent.stop} type="button">
        {t('siteAgent.stop')}
      </button> : <button className="admin-button admin-button-primary min-h-11" disabled={!draft.trim()} type="submit">
        {t('siteAgent.send')}
      </button>}
    </form>
  </div>
}
