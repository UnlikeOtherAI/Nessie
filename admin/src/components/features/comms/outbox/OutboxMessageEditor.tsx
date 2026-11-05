import { useTranslation } from 'react-i18next'

import { Input, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { messageEdited, SMS_SEGMENT, type OutboxItem, type OutboxMessage } from './outbox-model'

/**
 * The message itself, as it will leave: an email's subject and body, or a
 * text's words with how many characters they take. While the item waits it
 * is edited in place — no separate edit mode, because a reviewer fixing a
 * pub's name should not press anything first — and a changed message says so
 * and offers the agent's version back. Once answered it is read-only.
 */
export const OutboxMessageEditor = ({ editable, item, onChange }: {
  editable: boolean
  item: OutboxItem
  onChange: (message: OutboxMessage) => void
}) => {
  const { t } = useTranslation('commsOutbox')
  const email = item.channel === 'email'
  const edited = editable && messageEdited(item)
  const characters = item.message.body.length
  return (
    <section aria-label={t('message.label')} className="px-[var(--page-gutter)] py-3">
      <div className="flex min-h-8 items-center gap-2">
        <SectionLabel as="h2" className="flex-1" size="xs">{t('message.title')}</SectionLabel>
        {edited ? (
          <>
            <span className="text-xs text-[color:var(--tx3)]">{t('message.edited')}</span>
            <button className="comms-compact-button" onClick={() => onChange(item.agentMessage)} type="button">
              {t('message.restore')}
            </button>
          </>
        ) : null}
      </div>
      <div className="mt-2 flex flex-col gap-2">
        {email ? (
          <FormField label={t('message.subject')}>
            <Input
              onChange={(event) => onChange({ ...item.message, subject: event.target.value })}
              readOnly={!editable}
              value={item.message.subject ?? ''}
            />
          </FormField>
        ) : null}
        <FormField label={t('message.body')}>
          <Textarea
            className="leading-6"
            onChange={(event) => onChange({ ...item.message, body: event.target.value })}
            readOnly={!editable}
            rows={email ? 12 : 5}
            value={item.message.body}
          />
        </FormField>
        {!email ? (
          <span className="text-right text-xs tabular-nums text-[color:var(--tx3)]">
            {item.channel === 'sms'
              ? t('message.smsLength', { count: characters, parts: Math.max(1, Math.ceil(characters / SMS_SEGMENT)) })
              : t('message.length', { count: characters })}
          </span>
        ) : null}
      </div>
    </section>
  )
}
