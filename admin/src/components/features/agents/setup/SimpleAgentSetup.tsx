import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { BillingRecoveryNotice } from '../../billing/BillingRecoveryNotice'
import { Notice } from '../../../primitives/Notice'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PageBody, Section } from '../../../shared/PageBody'
import { STREAMING_HIGHLIGHT_CLASS } from '../designer/streaming-highlight'
import { AgentNameRoleFields, AgentVisibilityField } from '../page/AgentConfigFields'
import type { AgentConfigForm } from '../page/useAgentConfigForm'
import { CapabilitySection } from './CapabilitySection'
import type { QuickSetup } from './useQuickSetup'
import { WebAccessSwitch } from './WebAccessSwitch'
import { webAccessState, webAccessTools, withWebAccess } from './web-access'

type SimpleAgentSetupProps = {
  form: AgentConfigForm
  onOpenAdvanced: () => void
  quickSetup: QuickSetup
}

/**
 * New agent, Simple: what it is for, how capable it must be, whether it needs
 * the web, and who may use it — and nothing else
 * (docs/plans/2026-10-05-agent-setup-modes.md → "New agent").
 *
 * It is the same form Advanced edits, so the description here *is* the
 * instructions field and every answer is there, unchanged, on the other tab.
 * "Suggest a setup" has the Design Assistant answer the rest from the
 * description; each answer stays a control the person can change.
 */
export const SimpleAgentSetup = ({ form, onOpenAdvanced, quickSetup }: SimpleAgentSetupProps) => {
  const { t } = useTranslation('agentSetup')
  const { t: agentsT } = useTranslation('agents')
  const webTools = useMemo(() => webAccessTools(form.toolCatalog.groups), [form.toolCatalog.groups])
  const { dispatch } = form.actions

  return (
    <PageBody>
      <Section title={t('simple.what.title')}>
        <div className="grid gap-3">
          <FormField help={t('simple.what.help')} id="agent-system-prompt" label={t('simple.what.label')}>
            <Textarea
              autoComplete="off"
              className={form.state.streamingField === 'systemPrompt' ? STREAMING_HIGHLIGHT_CLASS : ''}
              onChange={(event) => form.actions.setSystemPrompt(event.target.value)}
              placeholder={t('simple.what.placeholder')}
              // The assistant is writing here; what is typed meanwhile would be lost to it.
              readOnly={quickSetup.running}
              rows={5}
              value={form.state.systemPrompt}
            />
          </FormField>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {quickSetup.running ? (
              <>
                <span className="text-sm text-[color:var(--tx2)]" role="status">{t('simple.suggest.running')}</span>
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  onClick={quickSetup.stop}
                  type="button"
                >
                  {t('simple.suggest.stop')}
                </button>
              </>
            ) : (
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                data-testid="agent-suggest-setup"
                disabled={!quickSetup.canSuggest}
                onClick={quickSetup.suggest}
                type="button"
              >
                {t('simple.suggest.action')}
              </button>
            )}
            <span className="text-xs leading-5 text-[color:var(--tx3)]">{t('simple.suggest.help')}</span>
          </div>
          {quickSetup.error?.code === 'CREDITS_EXHAUSTED' ? <BillingRecoveryNotice /> : quickSetup.error ? (
            <Notice role="alert" size="sm" tone="danger">
              {quickSetup.error.code === 'BUDGET_EXCEEDED'
                ? agentsT('designer.errors.budgetExceeded')
                : agentsT('designer.chatFailed')}
            </Notice>
          ) : null}
          {quickSetup.note ? (
            <Notice data-testid="agent-suggest-note" role="status" size="sm" tone="info">{quickSetup.note}</Notice>
          ) : null}
        </div>
      </Section>

      <Section title={t('simple.name.title')}>
        <AgentNameRoleFields form={form} readOnly={false} sideBySide />
      </Section>

      <Section description={t('capability.description')} title={t('capability.title')}>
        <CapabilitySection form={form} onOpenAdvanced={onOpenAdvanced} suggested={quickSetup.suggested} />
      </Section>

      {webTools.length > 0 ? (
        <Section title={t('web.title')}>
          <WebAccessSwitch
            onChange={(enabled) => dispatch({
              toolState: withWebAccess(webTools, form.state.tools, enabled),
              type: 'set_tool_selection',
            })}
            value={webAccessState(webTools, form.state.tools)}
          />
        </Section>
      ) : null}

      <Section title={t('simple.audience.title')}>
        <AgentVisibilityField form={form} readOnly={false} />
      </Section>

      <p className="text-sm leading-6 text-[color:var(--tx2)]">
        {t('simple.more')}{' '}
        <button
          className="text-[color:var(--lnk)] hover:underline"
          data-testid="agent-open-advanced"
          onClick={onOpenAdvanced}
          type="button"
        >
          {t('simple.openAdvanced')}
        </button>
      </p>
    </PageBody>
  )
}
