import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { OutreachBatch } from '@nessie/schemas'

import type { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import type { useOutreachTemplates } from '../../../../facades/comms/outreach'
import { Switch } from '../../../primitives/Switch'
import { Input, Select } from '../../../shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../../shared/SettingsRows'
import { CLIENT_LANGUAGE_CHOICES, languageName } from '../LanguagePicker'
import { fromLocalInput, localTimeZone, toLocalInput } from '../newsletter/newsletter-format'
import { MessageFields } from './MessageFields'
import { BatchListChoices } from './BatchListChoices'
import { BatchMergeFields } from './BatchMergeFields'
import type { useBatchDraft } from './useBatchDraft'

const TRANSLATION_SETTINGS_PATH = '/comms/translation-settings'

/**
 * What a batch needs before it goes, each a row filled in place: where it goes
 * out from, what it is for, who gets it, what it says, in which language, and
 * when. Every row writes its change as it is made. `locked` is a batch somebody
 * already pressed Send on: what was approved does not move under them.
 */
export const BatchSetupRows = ({ attempted, batch, editor, lists, locked, now, templates }: {
  attempted: boolean
  batch: OutreachBatch
  editor: ReturnType<typeof useBatchDraft>
  lists: ReturnType<typeof useContactLists>
  locked: boolean
  now: number
  templates: ReturnType<typeof useOutreachTemplates>
}) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const locale = i18n.language
  const { change, draft } = editor
  const list = lists.data?.find((row) => row.id === draft.listId)
  const audience = batch.audience
  const named = audience.kind === 'records' ? audience.refs.length : audience.kind === 'addresses' ? audience.items.length : 0
  const languages = CLIENT_LANGUAGE_CHOICES.includes(draft.sourceLanguage as (typeof CLIENT_LANGUAGE_CHOICES)[number])
    ? CLIENT_LANGUAGE_CHOICES : [draft.sourceLanguage, ...CLIENT_LANGUAGE_CHOICES]
  const later = draft.scheduledFor !== null
  const scheduleAt = (value: string) => {
    const iso = fromLocalInput(value)
    if (iso && new Date(iso).getTime() > now) change({ scheduledFor: iso })
  }
  return (
    <SettingsGroup title={t('setup.title')}>
      <SettingsRow description={t('setup.channelHelp')} layout="stacked" title={t('setup.channel')}>
        <p className="text-sm text-[color:var(--tx)]">
          {batch.endpoint ? t('table.via', { channel: t(`channels.${batch.channel}`), label: batch.endpoint.label })
            : t('table.channelGone', { channel: t(`channels.${batch.channel}`) })}
        </p>
      </SettingsRow>
      <SettingsRow description={t(`purpose.help.${draft.purpose}`)} layout="stacked" title={t('purpose.label')}>
        <Select aria-label={t('purpose.label')} className="max-w-md" disabled={locked}
          onChange={(event) => {
            const purpose = event.target.value === 'service' ? 'service' : 'marketing'
            change({ purpose })
          }} value={draft.purpose}>
          <option value="marketing">{t('purpose.marketing')}</option>
          <option value="service">{t('purpose.service')}</option>
        </Select>
      </SettingsRow>
      <SettingsRow
        description={audience.kind === 'list'
          ? lists.isSuccess && (list ? t('setup.listCount', { count: list.count }) : t('setup.listHelp'))
          : t(audience.kind === 'records' ? 'setup.namedRecords' : 'setup.namedAddresses', { count: named })}
        layout="stacked"
        title={t('setup.recipients')}
      >
        {audience.kind === 'list' ? (
          <BatchListChoices allowEmpty={!list} query={lists}>
            {(options) => (
              <Select aria-label={t('setup.recipients')} className="max-w-md" disabled={locked}
                onChange={(event) => {
                  if (event.target.value) change({ listId: event.target.value })
                }} value={list?.id ?? ''}>{options}</Select>
            )}
          </BatchListChoices>
        ) : null}
      </SettingsRow>
      <SettingsRow description={t('setup.messageHelp')} layout="stacked" title={t('setup.message')}>
        <div className="w-full max-w-2xl" onBlur={editor.autosave.flush}>
          <MessageFields channel={batch.channel} disabled={locked} endpoint={batch.endpoint} errors={attempted}
            onChange={(message) => change({ message }, message.templateId === draft.message.templateId)}
            templates={templates} value={draft.message} />
        </div>
      </SettingsRow>
      <BatchMergeFields channel={batch.channel} disabled={locked} fields={draft.fields} message={draft.message}
        onBlur={editor.autosave.flush} onChange={(fields) => change({ fields }, true)}
        templates={templates.isSuccess ? templates.data : []} />
      <SettingsRow description={t('setup.languageHelp')} layout="stacked" title={t('setup.language')}>
        <div className="grid w-full max-w-md gap-3">
          <Select aria-label={t('setup.sourceLanguage')} disabled={locked}
            onChange={(event) => change({ sourceLanguage: event.target.value })}
            value={draft.sourceLanguage}>
            {languages.map((tag) => <option key={tag} value={tag}>{languageName(tag, locale)}</option>)}
          </Select>
          {batch.channel === 'whatsapp' ? null : (
            <label className="flex items-center justify-between gap-4 text-sm text-[color:var(--tx)]">
              <span>
                {t('setup.translate')}
                <span className="block text-xs text-[color:var(--tx3)]">
                  {t('setup.translateHelp')}{' '}
                  <Link className="text-[color:var(--lnk)] hover:underline" to={TRANSLATION_SETTINGS_PATH}>
                    {t('setup.translateLink')}
                  </Link>
                </span>
              </span>
              <Switch checked={draft.translate} disabled={locked} label={t('setup.translate')}
                onChange={(translate) => change({ translate })} />
            </label>
          )}
        </div>
      </SettingsRow>
      <SettingsRow description={t('setup.whenHelp', { zone: localTimeZone() })} layout="stacked" title={t('setup.when')}>
        <div className="grid w-full max-w-md gap-3">
          <Select aria-label={t('setup.when')} disabled={locked} onChange={(event) => {
            if (event.target.value === 'now') change({ scheduledFor: null })
            else scheduleAt(toLocalInput(new Date(now + 86_400_000).toISOString()))
          }} value={later ? 'later' : 'now'}>
            <option value="now">{t('setup.whenNow')}</option>
            <option value="later">{t('setup.whenLater')}</option>
          </Select>
          {later && draft.scheduledFor ? (
            <Input aria-label={t('setup.whenAt')} disabled={locked} onChange={(event) => scheduleAt(event.target.value)}
              type="datetime-local" value={toLocalInput(draft.scheduledFor)} />
          ) : null}
        </div>
      </SettingsRow>
    </SettingsGroup>
  )
}
