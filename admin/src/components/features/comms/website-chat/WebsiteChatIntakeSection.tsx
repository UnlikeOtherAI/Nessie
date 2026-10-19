import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WebsiteChatAskSchema,
  type WebsiteChatAsk,
  type WebsiteChatIntake,
  type WebsiteChatWidget,
} from '@nessie/schemas'

import { useTakeOverWebsiteChatCrmIdentity } from '../../../../facades/comms/website-chat'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { TabBar } from '../../../primitives/TabBar'
import { Card } from '../../../shared/Card'
import { SettingsRow } from '../../../shared/SettingsRows'
import { SetupStep } from '../../../shared/SetupStep'
import { TextSetting } from './TextSetting'
import { isHttpUrl } from './website-chat-snippet'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'

/**
 * Visitors who give an email are added to Records as one person. When that
 * person can no longer act for the team the capture stops, and this says so
 * with the one way out: the manager reading it becomes that person
 * (docs/standards/capability-health-alerts.md). It reads the server's record,
 * not the draft, because the problem is the server's to raise.
 */
const CrmIdentityNotice = ({ endpointId, intake, widget }: {
  endpointId: string
  intake: WebsiteChatIntake
  widget: WebsiteChatWidget
}) => {
  const { i18n, t } = useTranslation('websiteChat')
  const takeOver = useTakeOverWebsiteChatCrmIdentity(endpointId)
  const [failed, setFailed] = useState(false)
  const { crmIdentity, crmIdentityProblem } = widget
  const message = crmIdentityProblem && crmIdentity
    ? t(`intake.crmProblem.${crmIdentityProblem.reason}`, {
      date: new Date(crmIdentityProblem.since).toLocaleDateString(i18n.language, { dateStyle: 'medium' }),
      name: crmIdentity.name,
    })
    : crmIdentityProblem || (!crmIdentity && intake.email !== 'off') ? t('intake.crmProblem.nobody') : null
  if (!message) return null
  const press = async () => {
    setFailed(false)
    try {
      await takeOver.mutateAsync()
    } catch {
      setFailed(true)
    }
  }
  return (
    <Notice data-testid="website-chat-crm-problem" role="status" tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 flex-1">{message}</span>
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={takeOver.isPending}
          onClick={() => void press()}
          type="button"
        >
          {takeOver.isPending ? t('intake.takingOverCrm') : t('intake.takeOverCrm')}
        </button>
      </div>
      {failed ? (
        <p className="mt-2 text-sm text-[color:var(--danger-text)]" role="alert">{t('intake.takeOverCrmError')}</p>
      ) : null}
    </Notice>
  )
}

/**
 * Step 2 — what a visitor is asked for before their first message goes:
 * a name, an email, and whether they agree to the terms. Each is one strip
 * or one switch, and the email row says what an email becomes.
 */
export const WebsiteChatIntakeSection = ({ editor, widget }: {
  editor: WebsiteChatEditor
  /** The server's record: who visitors are added to Records as, and whether that stopped. */
  widget: WebsiteChatWidget
}) => {
  const { t } = useTranslation('websiteChat')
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
      <CrmIdentityNotice endpointId={widget.endpointId} intake={intake} widget={widget} />
      <Card as="div" className="settings-group-rows" variant="section">
        <SettingsRow title={t('intake.name')}>{askStrip('name', intake.name)}</SettingsRow>
        <SettingsRow
          description={intake.email === 'off' ? undefined : widget.crmIdentity && !widget.crmIdentityProblem
            ? t('intake.emailHelpAs', { name: widget.crmIdentity.name })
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
