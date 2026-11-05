import { useTranslation } from 'react-i18next'

import { Input, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { SmsSegmentEstimate } from '../SmsSegmentEstimate'
import { messageEdited, type OutboxItem, type OutboxMessage } from './outbox-model'

/**
 * The message itself, as it will leave: an email's subject and body, or a
 * text's words with how many characters they take. While the item waits it
 * is edited in place — no separate edit mode, because a reviewer fixing a
 * pub's name should not press anything first — and a changed message says so
 * and offers the agent's version back. Once answered it is read-only.
 */
export const OutboxMessageEditor = ({ editable, item, onChange, disabled }: {
  editable: boolean
  item: OutboxItem
  onChange: (message: OutboxMessage) => void
  disabled?: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const email = item.channel === 'email'
  const edited = editable && messageEdited(item)
  const characters = item.message.body.length
  return (
    <section aria-label={t('message.label')} className="px-[var(--page-gutter)] py-3">
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <SectionLabel as="h2" className="flex-1" size="xs">{t('message.title')}</SectionLabel>
        {edited ? (
          <>
            <span className="text-xs text-[color:var(--tx3)]">{t('message.edited')}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={disabled}
              onClick={() => onChange(item.agentMessage)}
              type="button"
            >
              {t('message.restore')}
            </button>
          </>
        ) : null}
      </div>
      {editable ? (
        <div className="mt-2 flex flex-col gap-2">
          {email ? (
            <FormField label={t('message.subject')}>
              <Input
                disabled={disabled}
                onChange={(event) => onChange({ ...item.message, subject: event.target.value })}
                value={item.message.subject ?? ''}
              />
            </FormField>
          ) : null}
          <FormField label={t('message.body')}>
            <Textarea
              disabled={disabled}
              className="leading-6"
              onChange={(event) => onChange({ ...item.message, body: event.target.value })}
              rows={email ? 12 : 5}
              value={item.message.body}
            />
          </FormField>
          {!email ? (
            <div className="text-right text-xs tabular-nums text-[color:var(--tx3)]">
              <span>{t('message.length', { count: characters })}</span>
              {item.channel === 'sms' ? <SmsSegmentEstimate body={item.message.body} compact /> : null}
            </div>
          ) : null}
        </div>
      ) : (
        // An answered message is a record of what went, or would have: text, not a field that looks changeable.
        <div className="mt-2 flex flex-col gap-2 text-sm leading-6 text-[color:var(--tx)]">
          {email && item.message.subject ? <div className="font-semibold">{item.message.subject}</div> : null}
          <p className="whitespace-pre-wrap">{item.message.body}</p>
        </div>
      )}
    </section>
  )
}
