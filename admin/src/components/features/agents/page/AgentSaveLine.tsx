import { useTranslation } from 'react-i18next'
import { SaveStatus } from '../../../shared/SaveStatus'
import type { AgentConfigForm } from './useAgentConfigForm'

/**
 * What an existing agent's Instructions and Settings say about saving: the
 * one save line, and above it — while there is one — the Design Assistant's
 * change, which is drawn on the fields and waits for Apply, as its tool
 * switches do on Access. The line sits in the space above the first group,
 * so it never moves the fields.
 */
export const AgentSaveLine = ({ form }: { form: AgentConfigForm }) => {
  const { i18n, t } = useTranslation('agentPage')
  const { apply, discard, fields } = form.proposal
  const status = form.saveStatus
  // "the instructions and the model", in the reader's language.
  const changed = new Intl.ListFormat(i18n.resolvedLanguage ?? i18n.language, { type: 'conjunction' })
    .format(fields.map((field) => t(`proposal.fields.${field}`)))
  return (
    <>
      {fields.length > 0 ? (
        <div
          className={[
            'flex flex-wrap items-center justify-between gap-3 rounded-lg border',
            'border-[color:var(--sep)] px-3 py-2',
          ].join(' ')}
          data-testid="agent-assistant-proposal"
        >
          <p className="text-sm text-[color:var(--tx2)]">
            {t('proposal.body', { fields: changed })}
          </p>
          <span className="flex items-center gap-2">
            <button className="admin-button admin-button-secondary admin-button-compact" onClick={discard}
              type="button">
              {t('proposal.discard')}
            </button>
            <button className="admin-button admin-button-primary admin-button-compact" onClick={apply}
              type="button">
              {t('proposal.apply')}
            </button>
          </span>
        </div>
      ) : null}
      <div className="-mb-6 flex min-h-5 justify-end" data-testid="agent-save-status">
        <SaveStatus error={status.error} onRetry={status.onRetry} state={status.state} />
      </div>
    </>
  )
}
