import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../shared/FormControls'
import { Row, RowList } from '../../shared/RowList'

/**
 * One of an agent mailbox's two sender lists — the senders it accepts besides
 * its team, or those it never accepts. A rule is an exact address or a whole
 * `@domain`; the server normalizes and refuses anything else.
 */
export const MailboxSenderList = ({ description, label, onAdd, onRemove, pending, rules, testId }: {
  description: string
  label: string
  onAdd: (rule: string, done: () => void) => void
  onRemove: (rule: string) => void
  pending: boolean
  rules: readonly string[]
  testId: string
}) => {
  const { t } = useTranslation('agents')
  const [draft, setDraft] = useState('')
  const add = () => {
    const rule = draft.trim()
    if (rule) onAdd(rule, () => setDraft(''))
  }
  return (
    <div className="grid min-w-0 gap-2" data-testid={testId}>
      <div>
        <p className="text-sm font-medium text-[color:var(--tx)]">{label}</p>
        <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{description}</p>
      </div>
      {rules.length ? (
        <RowList label={label}>
          {rules.map((rule) => (
            <Row key={rule} title={<span className="break-all">{rule}</span>} trailing={(
              <button className="admin-button admin-button-secondary" disabled={pending}
                onClick={() => onRemove(rule)} type="button" aria-label={t('email.senders.removeRule', { rule })}>
                {t('email.senders.remove')}
              </button>
            )} />
          ))}
        </RowList>
      ) : null}
      <form className="flex min-w-0 max-w-md gap-2" onSubmit={(event) => { event.preventDefault(); add() }}>
        <Input aria-label={t('email.senders.addLabel', { list: label })} autoComplete="off" className="min-w-0 flex-1"
          maxLength={320} onChange={(event) => setDraft(event.target.value)}
          placeholder={t('email.senders.placeholder')} value={draft} />
        <button className="admin-button admin-button-secondary" disabled={pending || !draft.trim()} type="submit">
          {t('email.senders.add')}
        </button>
      </form>
    </div>
  )
}
