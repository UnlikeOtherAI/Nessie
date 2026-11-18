import { ApiClientError } from '@nessie/client-core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAgentPackageSummary, useDownloadAgentPackage } from '../../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { Skeleton } from '../../../primitives/Skeleton'
import { Dialog } from '../../../shared/Dialog'
import { SettingsRow } from '../../../shared/SettingsRows'

/**
 * What a download of this agent would hold and what would stay behind, read
 * when the dialog opens, then the download itself. A package holds how the
 * agent and its sub-agents are set up; nothing they gathered while working.
 */
const AgentPackageDialog = ({ agentId, name, onClose }: { agentId: string; name: string; onClose: () => void }) => {
  const { t } = useTranslation('agentPage')
  const summary = useAgentPackageSummary(agentId, true)
  const download = useDownloadAgentPackage(agentId)
  const refused = summary.error instanceof ApiClientError && summary.error.code === 'AGENT_STORE_NOT_PUBLISHABLE'
  const failure = summary.error ?? download.error

  return (
    <Dialog dismissDisabled={download.isPending} onClose={onClose} open title={t('package.title', { name })}>
      <div className="grid gap-4" data-testid="agent-package-dialog">
        <p className="text-sm text-[color:var(--tx2)]">{t('package.intro')}</p>
        {summary.isPending ? <Skeleton variant="list" /> : null}
        {failure ? (
          <Notice data-testid="agent-package-error" role="alert" tone="danger">
            {refused ? t('package.refused') : formErrorMessage(failure, t('package.failed'))}
          </Notice>
        ) : null}
        {summary.data ? (
          <>
            <ul className="grid gap-2 text-sm" data-testid="agent-package-agents">
              {summary.data.agents.map((agent) => (
                <li className="grid gap-0.5" key={agent.id}>
                  <span className="flex items-center gap-2 font-medium text-[color:var(--tx)]">
                    <span>{agent.name}</span>
                    {agent.lead && summary.data.agents.length > 1
                      ? <Pill tone="muted" uppercase={false}>{t('package.lead')}</Pill> : null}
                  </span>
                  <span className="text-xs text-[color:var(--tx2)]">
                    {/* A zero is left out, never printed. */}
                    {[
                      ...(agent.documents > 0 ? [t('package.documents', { count: agent.documents })] : []),
                      ...(agent.checklists > 0 ? [t('package.checklists', { count: agent.checklists })] : []),
                      ...(agent.schedules > 0 ? [t('package.schedules', { count: agent.schedules })] : []),
                      t(agent.picture ? 'package.picture' : 'package.noPicture'),
                    ].join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
            {summary.data.skills.length > 0 ? (
              <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-package-skills">
                {t('package.skills', { names: summary.data.skills.join(', ') })}
              </p>
            ) : null}
            {summary.data.leftOut.length > 0 ? (
              <div className="grid gap-1" data-testid="agent-package-left-out">
                <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('package.leftOutTitle')}</h3>
                <ul className="grid list-disc gap-1 pl-5 text-sm text-[color:var(--tx2)]">
                  {summary.data.leftOut.map((item, index) => (
                    <li key={`${item.kind}-${index}`}>
                      {t(`package.leftOut.${item.kind === 'sub_agent' && item.name ? 'sub_agent_named' : item.kind}`,
                        { agent: item.agent ?? '', name: item.name ?? '' })}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="text-xs text-[color:var(--tx3)]">{t('package.next')}</p>
          </>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={download.isPending} onClick={onClose}
            type="button">{t('package.close')}</button>
          <button className="admin-button admin-button-primary" data-testid="agent-package-download"
            disabled={!summary.data || download.isPending}
            onClick={() => { if (summary.data) download.mutate(summary.data.fileName, { onSuccess: onClose }) }}
            type="button">
            {download.isPending ? t('package.downloading') : t('package.download')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

/** Advanced › Other settings: this agent and its sub-agents as a package file. */
export const AgentPackageDownload = ({ agent }: { agent: { id: string; name: string } }) => {
  const { t } = useTranslation('agentPage')
  const [open, setOpen] = useState(false)
  return (
    <SettingsRow description={t('package.rowBody')} layout="compact-action" title={t('package.rowTitle')}>
      <button className="admin-button admin-button-secondary" data-testid="agent-package-open"
        onClick={() => setOpen(true)} type="button">{t('package.open')}</button>
      {open ? <AgentPackageDialog agentId={agent.id} name={agent.name} onClose={() => setOpen(false)} /> : null}
    </SettingsRow>
  )
}
