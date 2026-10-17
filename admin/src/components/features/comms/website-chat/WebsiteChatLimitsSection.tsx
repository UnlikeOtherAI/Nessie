import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CLIENTS_AGENT_REPLY_CAPS, WEBSITE_CHAT_FIXED_LIMITS, type WebsiteChatLimits } from '@nessie/schemas'

import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { Switch } from '../../../primitives/Switch'
import { Card } from '../../../shared/Card'
import { Disclosure } from '../../../shared/Disclosure'
import { Input } from '../../../shared/FormControls'
import { renderFieldError } from '../../../shared/FormFieldError'
import { SettingsRow } from '../../../shared/SettingsRows'
import { SetupStep } from '../../../shared/SetupStep'
import { TextSetting } from './TextSetting'
import { describeMomentAgo, hostnameOfOrigin, normaliseWebsiteChatDomain } from './website-chat-snippet'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'

/** The hostnames the bubble may load on, as chips, with the one way to add another. */
const AllowedWebsites = ({ domains, onChange }: {
  domains: readonly string[]
  onChange: (domains: string[]) => void
}) => {
  const { t } = useTranslation('websiteChat')
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const add = () => {
    const domain = normaliseWebsiteChatDomain(draft)
    if (!domain) {
      setError(t('limits.domainInvalid'))
      return
    }
    if (domains.includes(domain)) {
      setError(t('limits.domainDuplicate'))
      return
    }
    onChange([...domains, domain])
    setDraft('')
    setError(null)
  }
  return (
    <div className="grid w-full gap-2">
      {domains.length > 0 ? (
        <ul className="flex flex-wrap gap-2" data-testid="website-chat-domains">
          {domains.map((domain) => (
            <li key={domain}>
              <Pill radius="chip" size="md" tone="outline" uppercase={false}>
                <span className="font-mono">{domain}</span>
                <button
                  aria-label={t('limits.removeDomain', { domain })}
                  className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded hover:bg-[color:var(--overlay)]"
                  onClick={() => onChange(domains.filter((item) => item !== domain))}
                  type="button"
                >
                  <Icon name="x" size="xs" />
                </button>
              </Pill>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[color:var(--warning-text)]">{t('limits.domainsEmpty')}</p>
      )}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 sm:max-w-xs">
          <Input
            aria-describedby={error ? `${inputId}-error` : undefined}
            aria-invalid={error ? true : undefined}
            aria-label={t('limits.domains')}
            id={inputId}
            inputMode="url"
            mono
            onChange={(event) => { setDraft(event.target.value); setError(null) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                add()
              }
            }}
            placeholder={t('limits.domainPlaceholder')}
            size="compact"
            spellCheck={false}
            value={draft}
          />
        </div>
        <button className="admin-button admin-button-secondary admin-button-compact" disabled={!draft.trim()} onClick={add}
          type="button">
          {t('limits.addDomain')}
        </button>
      </div>
      {renderFieldError(inputId, error ?? undefined)}
    </div>
  )
}

/**
 * Step 4 — where the bubble may load and how much an agent may answer on
 * its own. The settings a person needs are here; the bounds that are not
 * settings are named under a fold so nobody hunts for a control.
 */
export const WebsiteChatLimitsSection = ({ editor }: { editor: WebsiteChatEditor }) => {
  const { i18n, t } = useTranslation('websiteChat')
  const { draft } = editor
  const limits = draft.limits
  const set = (partial: Partial<WebsiteChatLimits>, timing: 'now' | 'rest' = 'now') =>
    editor.change('limits', partial, timing)
  const refused = draft.seen.refused
  const refusedHost = refused ? hostnameOfOrigin(refused.origin) : null
  const showRefused = refused && refusedHost && !limits.allowedDomains.includes(refusedHost)
  return (
    <SetupStep number={4} testId="website-chat-limits" title={t('limits.title')}>
      {showRefused ? (
        <Notice role="status" tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1">
              {t('limits.refused', { origin: refusedHost, when: describeMomentAgo(refused.at, i18n.language) })}
            </span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => set({ allowedDomains: [...limits.allowedDomains, refusedHost] })}
              type="button"
            >
              {t('limits.addRefused', { domain: refusedHost })}
            </button>
          </div>
        </Notice>
      ) : null}
      <Card as="div" className="settings-group-rows" variant="section">
        <SettingsRow description={t('limits.domainsHelp')} layout="stacked" title={t('limits.domains')}>
          <AllowedWebsites domains={limits.allowedDomains} onChange={(allowedDomains) => set({ allowedDomains })} />
        </SettingsRow>
        <SettingsRow description={t('limits.autoRepliesHelp')} title={t('limits.autoRepliesPerDay')}>
          <div className="flex items-center gap-3">
            <div className="w-24">
              <TextSetting
                inputMode="numeric"
                label={t('limits.autoRepliesPerDay')}
                onCommit={(value) => set({ autoRepliesPerDay: Number(value) }, 'rest')}
                onFlush={editor.flush}
                rule={t('limits.autoRepliesRule')}
                type="number"
                validate={(value) => /^\d+$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= 10000}
                value={String(limits.autoRepliesPerDay)}
              />
            </div>
            <span className="whitespace-nowrap text-xs text-[color:var(--tx3)]">
              {t('limits.autoRepliesUsed', { limit: limits.autoRepliesPerDay, used: draft.autoRepliesToday })}
            </span>
          </div>
        </SettingsRow>
        <SettingsRow description={t('limits.pauseHelp')} title={t('limits.pause')}>
          <Switch
            checked={limits.autoRepliesPaused}
            label={t('limits.pause')}
            onChange={(autoRepliesPaused) => set({ autoRepliesPaused })}
          />
        </SettingsRow>
      </Card>
      <Disclosure data-testid="website-chat-fixed-limits" label={t('limits.fixed')}>
        <ul className="list-disc pl-5 text-sm text-[color:var(--tx2)]">
          <li>{t('limits.fixedList.messages', { count: WEBSITE_CHAT_FIXED_LIMITS.visitorMessagesPerMinute })}</li>
          <li>{t('limits.fixedList.addressMessages', { count: WEBSITE_CHAT_FIXED_LIMITS.messagesPerAddressPerMinute })}</li>
          <li>{t('limits.fixedList.length', { count: WEBSITE_CHAT_FIXED_LIMITS.messageMaxChars })}</li>
          <li>{t('limits.fixedList.conversations', { count: WEBSITE_CHAT_FIXED_LIMITS.conversationsPerAddressPerHour })}</li>
          <li>{t('limits.fixedList.open', { count: WEBSITE_CHAT_FIXED_LIMITS.openConversationsPerVisitor })}</li>
          <li>
            {t('limits.fixedList.perConversation', {
              day: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
              hour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
            })}
          </li>
        </ul>
      </Disclosure>
    </SetupStep>
  )
}
