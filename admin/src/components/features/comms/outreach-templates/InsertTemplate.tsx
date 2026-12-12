import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { outreachMergeKeys, type OutreachChannel } from '@nessie/schemas'

import { useOutreachTemplates } from '../../../../facades/comms-outreach-templates/hooks'
import { Popover } from '../../../overlays/Popover'
import { Icon } from '../../../primitives/icons'
import { QueryState } from '../../../shared/QueryState'
import { languageName } from '../LanguagePicker'
import { fillKnownFields, OUTREACH_TEMPLATES_PATH, variantForConversation } from './template-model'

/**
 * Insert template, in the reply composer: the team's templates that have
 * wording for this conversation's channel, each offered in the contact's
 * language when it has it. Picking one puts its words in the composer with
 * the person's name filled in; any other field stays `{{key}}` to fill before
 * Send. Nothing is sent from here.
 */
export const InsertTemplate = ({ channel, contactLanguage, contactName, disabled, onInsert }: {
  channel: OutreachChannel
  contactLanguage: string | null
  contactName: string | null
  disabled: boolean
  onInsert: (text: string, unresolvedFields: string[]) => void
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const button = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const templates = useOutreachTemplates({ channel, enabled: open })
  const offers = (templates.data ?? []).filter((template) => !template.archivedAt)
    .flatMap((template) => {
      const variant = variantForConversation(template, channel, contactLanguage)
      return variant ? [{ template, variant }] : []
    })
    .sort((left, right) => left.template.name.localeCompare(right.template.name))
  return (
    <>
      <button aria-expanded={open} aria-label={t('composer.insert')} className="comms-icon-button" disabled={disabled}
        onClick={() => setOpen((current) => !current)} ref={button} title={t('composer.insert')} type="button">
        <Icon name="fileText" />
      </button>
      <Popover anchorRef={button} className="comms-reply-picker" label={t('composer.insert')}
        onClose={() => setOpen(false)} open={open} placement="top-start">
        <QueryState errorLabel={t('composer.loadFailed')} loadingLabel={t('composer.loading')} query={templates}>
          {() => offers.length > 0 ? (
            <div className="grid py-1">
              {offers.map(({ template, variant }) => (
                <button className="comms-reply-option" key={template.id}
                  onClick={() => {
                    const text = fillKnownFields(variant.body, contactName)
                    onInsert(text, outreachMergeKeys(text)); setOpen(false)
                  }}
                  onMouseDown={(event) => event.preventDefault()} type="button">
                  <span className="block truncate font-medium">{template.name}</span>
                  <span className="comms-reply-summary block truncate">
                    {languageName(variant.language, i18n.language)} · {variant.body}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="p-3 text-sm text-[color:var(--tx2)]">
              {t('composer.empty', { channel: t(`channels.${channel}`) })}{' '}
              <Link to={OUTREACH_TEMPLATES_PATH}>{t('composer.manage')}</Link>
            </p>
          )}
        </QueryState>
      </Popover>
    </>
  )
}
