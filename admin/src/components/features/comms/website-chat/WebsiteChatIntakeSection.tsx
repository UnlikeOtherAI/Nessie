import { useTranslation } from 'react-i18next'
import { WebsiteChatAskSchema, type WebsiteChatAsk, type WebsiteChatIntake } from '@nessie/schemas'

import { Switch } from '../../../primitives/Switch'
import { TabBar } from '../../../primitives/TabBar'
import { Card } from '../../../shared/Card'
import { SettingsRow } from '../../../shared/SettingsRows'
import { SetupStep } from '../../../shared/SetupStep'
import { TextSetting } from './TextSetting'
import { isHttpUrl } from './website-chat-snippet'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'

/**
 * Step 2 — what a visitor is asked for before their first message goes:
 * a name, an email, and whether they agree to the terms. Each is one strip
 * or one switch, and the email row says what an email becomes.
 */
export const WebsiteChatIntakeSection = ({ editor }: { editor: WebsiteChatEditor }) => {
  const { t } = useTranslation('websiteChat')
  const { t: ta } = useTranslation('agents')
  const intake = editor.draft.intake
  const set = (partial: Partial<WebsiteChatIntake>) => editor.change('intake', partial)
  const asks = WebsiteChatAskSchema.options.map((value) => ({ label: t(`intake.asks.${value}`), value }))
  const askStrip = (field: 'name' | 'email', value: WebsiteChatAsk) => (
    <TabBar
      ariaLabel={t(`intake.${field}`)}
      items={asks}
      onChange={(next) => set({ [field]: next })}
      role="radiogroup"
      size="sm"
      value={value}
    />
  )
  const consent = intake.consent
  return (
    <SetupStep number={2} testId="website-chat-intake" title={t('intake.title')}>
      <p className="text-sm text-[color:var(--tx2)]">{t('intake.lead')}</p>
      <Card as="div" className="settings-group-rows" variant="section">
        <SettingsRow title={t('intake.name')}>{askStrip('name', intake.name)}</SettingsRow>
        <SettingsRow
          description={intake.email === 'off' ? undefined : editor.draft.crmIdentity
            ? t('intake.emailHelpAs', { name: editor.draft.crmIdentity.name ?? ta('ownership.unnamedMember') })
            : t('intake.emailHelpNoIdentity')}
          title={t('intake.email')}
        >
          {askStrip('email', intake.email)}
        </SettingsRow>
        <SettingsRow description={t('intake.consentHelp')} title={t('intake.consent')}>
          <Switch
            checked={consent.required}
            label={t('intake.consent')}
            onChange={(required) => editor.changeConsent({ required })}
          />
        </SettingsRow>
        {consent.required ? (
          <>
            <SettingsRow layout="stacked" title={t('intake.consentText')}>
              <TextSetting
                label={t('intake.consentText')}
                maxLength={300}
                onCommit={(text) => editor.changeConsent({ text: text.trim() }, 'rest')}
                onFlush={editor.flush}
                rule={t('look.required')}
                validate={(value) => value.trim().length > 0}
                value={consent.text}
              />
            </SettingsRow>
            <SettingsRow description={t('intake.consentUrlHelp')} layout="stacked" title={t('intake.consentUrl')}>
              <TextSetting
                inputMode="url"
                label={t('intake.consentUrl')}
                onCommit={(value) => editor.changeConsent({ url: value.trim() || null }, 'rest')}
                onFlush={editor.flush}
                placeholder="https://"
                rule={t('intake.consentUrlInvalid')}
                type="url"
                validate={(value) => value.trim() === '' || isHttpUrl(value.trim())}
                value={consent.url ?? ''}
              />
            </SettingsRow>
          </>
        ) : null}
      </Card>
    </SetupStep>
  )
}
