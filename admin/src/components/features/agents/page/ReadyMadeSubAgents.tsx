import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { SubAgentTemplateKey } from '@nessie/schemas'
import { useAddSubAgentTemplate, useSubAgentTemplates } from '../../../../facades/specialist-teams/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { QueryState } from '../../../shared/QueryState'

/**
 * The sub-agents Nessie has ready to add: one press makes the agent and
 * connects it. A template this agent already has opens that sub-agent instead
 * of offering a second one. Shown only to somebody who may add one. The tab's
 * first-time view and the Add sub-agent dialog both draw it.
 */
export const ReadyMadeSubAgents = ({ coordinatorAgentId, onAdded }: {
  coordinatorAgentId: string
  onAdded?: () => void
}) => {
  const { t } = useTranslation('specialistTeams')
  const templates = useSubAgentTemplates(coordinatorAgentId, true)
  const add = useAddSubAgentTemplate()
  const adding = add.isPending ? add.variables?.key : undefined
  const press = (key: SubAgentTemplateKey) => add.mutate({ coordinatorAgentId, key }, { onSuccess: onAdded })
  if (templates.data && !templates.data.canAdd) return null
  return (
    <div className="grid min-w-0 gap-3" data-testid="ready-made-sub-agents">
      <SectionLabel size="sm">{t('readyMade')}</SectionLabel>
      <QueryState query={templates} loadingLabel={t('loading')} errorLabel={t('templatesUnavailable')}>
        {() => (
          <ul className="grid max-w-2xl gap-3">
            {templates.data?.templates.map((template) => (
              <li className="flex flex-wrap items-start justify-between gap-3" key={template.key}>
                <div className="grid min-w-0 flex-1 gap-1 text-sm">
                  <p className="font-medium text-[color:var(--tx)]">{t(`templates.${template.key}.name`)}</p>
                  <p className="text-[color:var(--tx2)]">{t(`templates.${template.key}.description`)}</p>
                </div>
                {template.addedAgentId ? (
                  <Link className="admin-button admin-button-secondary admin-button-compact"
                    to={`/admin/agents/${template.addedAgentId}`}>{t('openAdded')}</Link>
                ) : (
                  <button className="admin-button admin-button-primary admin-button-compact" type="button"
                    disabled={add.isPending} onClick={() => press(template.key)}>
                    {adding === template.key
                      ? t('adding') : t('addTemplate', { name: t(`templates.${template.key}.name`) })}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {add.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
        {formErrorMessage(add.error, t('templateAddFailed'))}
      </p> : null}
    </div>
  )
}
