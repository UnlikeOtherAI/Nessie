import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentModelOption } from '@nessie/schemas'
import { useAgentModelFunding, useAssignAgentModelFunding } from '../../../facades/agents/model-funding'
import { Dialog } from '../../shared/Dialog'
import { ModelCombobox } from './designer/ModelCombobox'
import { modelOptionLabel } from './designer/model-options'

/** The same explicit, account-owner funding decision in agent Settings and the team page. */
export const AgentModelFunding = ({ agentId, teamId, privateHome = false }: {
  agentId: string; teamId?: string; privateHome?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  const funding = useAgentModelFunding(agentId, teamId)
  const assign = useAssignAgentModelFunding(agentId, teamId)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<AgentModelOption | null>(null)
  const [error, setError] = useState<string | null>(null)
  const save = async (revoke: boolean) => {
    if (!funding.data || (!revoke && !selected?.modelSubscriptionId)) return
    setError(null)
    try {
      await assign.mutateAsync({ expectedVersion: funding.data.version,
        selection: revoke ? null : { subscriptionId: selected!.modelSubscriptionId!,
          model: selected!.model, provider: selected!.provider } })
      setOpen(false)
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('funding.failed')) }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <p className="break-words text-sm text-[color:var(--tx2)]">
        {funding.data?.current ? modelOptionLabel(funding.data.current) : t('funding.noAssignment')}
      </p>
      {funding.isError ? <p role="alert">{t('funding.failed')}</p> : null}
      <button className="admin-button admin-button-secondary admin-button-compact w-fit"
        disabled={!funding.data} onClick={() => {
          setSelected(null); setError(null); setOpen(true)
        }} type="button">{t(funding.data?.current ? 'funding.replace' : 'funding.assign')}</button>
      {open ? (
        <Dialog onClose={() => setOpen(false)} open title={t('funding.title')}>
          <div className="grid gap-4">
            <p className="text-sm text-[color:var(--tx2)]">
              {t(privateHome ? 'funding.privateHelp' : 'funding.sharedHelp')}
            </p>
            <ModelCombobox id={`funding-${agentId}`} value={selected}
              disabled={assign.isPending} options={funding.data?.options ?? []}
              placeholder={t('funding.choose')} emptyLabel={t('funding.noModels')} onSelect={setSelected} />
            <Link className="text-[color:var(--lnk)] underline" to="/settings/accounts?tab=ai">
              {t('funding.accounts')}
            </Link>
            {error ? <p role="alert" className="text-[color:var(--danger-text)]">{error}</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              {funding.data?.canRevoke ? <button className="admin-button admin-button-secondary admin-button-compact"
                disabled={assign.isPending} onClick={() => void save(true)} type="button">{t('funding.revoke')}</button> : null}
              <button className="admin-button admin-button-primary admin-button-compact"
                disabled={!selected || assign.isPending} onClick={() => void save(false)} type="button">
                {t('funding.save')}
              </button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
