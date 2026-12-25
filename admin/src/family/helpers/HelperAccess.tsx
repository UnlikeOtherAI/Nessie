import { useTranslation } from 'react-i18next'

import { Switch } from '../../components/primitives/Switch'
import { useNessieRecruitSetup, useSetNessieRecruitAccess } from '../../facades/recruits/hooks'
import { helperAccessLabel } from './helper-access'

/**
 * What a helper has been allowed to do, on its card: the access its job needs,
 * read from its setup list (`GET /api/v1/agents/recruits/agents/:id/setup`), the same
 * list the work interface's Getting started shows. Someone who may give or
 * take an access has its switch, which says it and saves when pressed; anyone else sees
 * whether it is allowed and that a parent can change it. Nothing shows for a
 * helper whose job needs nothing more.
 */
export const HelperAccess = ({ agentId, name }: { agentId: string; name: string }) => {
  const { t } = useTranslation('family-helpers')
  const setup = useNessieRecruitSetup(agentId)
  const update = useSetNessieRecruitAccess(agentId)
  const rows = (setup.data?.items ?? []).flatMap((item) => (item.kind === 'access' ? [item] : []))
  if (setup.isError) return <p className="family-helper-note" role="status">{t('access.error')}</p>
  if (rows.length === 0) return null
  return (
    <div className="family-helper-access" data-testid={`family-helper-access-${agentId}`}>
      <p className="family-helper-access-heading">{t('access.cardHeading', { name })}</p>
      <ul className="family-helper-access-list">
        {rows.map((row) => {
          const label = helperAccessLabel(row.access, t)
          return (
            <li className="family-helper-access-row" data-access={row.access} data-allowed={String(row.done)}
              key={row.access}>
              <span className="family-helper-access-words">
                <span>{label}</span>
                {row.canAct ? null : (
                  <span className="family-helper-access-state">
                    {row.done ? t('access.allowed') : t('access.askParent')}
                  </span>
                )}
              </span>
              {row.canAct ? (
                <Switch
                  checked={row.done}
                  disabled={update.isPending}
                  label={label}
                  onChange={(enabled) => update.mutate({ access: row.access, enabled })}
                />
              ) : null}
            </li>
          )
        })}
      </ul>
      {update.isError ? <p className="family-helpers-error" role="alert">{t('access.failed')}</p> : null}
    </div>
  )
}
