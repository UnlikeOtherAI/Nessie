import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAgentSkills, useSetAgentSkill } from '../../../../facades/skills/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { DetailsSwitchRow } from '../../../shared/DetailsSwitchRow'
import { Section } from '../../../shared/PageBody'

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/**
 * Access › Skills: every skill in the organisation's directory, one switch
 * each. A row means on. Whoever may edit the agent may flip them; the
 * Personal Assistant's take an organisation owner or admin; another
 * Nessie-managed agent's are read-only. A reader who may not is told who may.
 */
export const AgentSkillsSection = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('skills')
  const view = useAgentSkills(agent.id)
  const setSkill = useSetAgentSkill()
  const [error, setError] = useState<string | null>(null)

  const data = view.data
  const description = !data
    ? t('access.description')
    : data.viewerCanSwitch
      ? t('access.description')
      : t(`access.readOnly.${data.switchAuthority}`)

  return (
    <Section
      actions={<Link className={`${linkClass} text-sm`} to="/admin/skills">{t('access.openDirectory')}</Link>}
      description={description}
      title={t('access.title')}
    >
      <div className="grid gap-3" data-testid="agent-skills">
        {view.isError ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('access.loadFailed')}</p>
        ) : !data ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('access.loading')}</p>
        ) : data.skills.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('access.empty')}{' '}
            <Link className={linkClass} to="/admin/skills/new">{t('access.createFirst')}</Link>
          </p>
        ) : data.skills.map((skill) => (
          <div data-enabled={skill.enabled} data-testid={`agent-skill-${skill.slug}`} key={skill.skillId}>
            <DetailsSwitchRow
              checked={skill.enabled}
              description={skill.description}
              disabled={!data.viewerCanSwitch || setSkill.isPending}
              label={skill.name}
              onChange={(enabled) => {
                setError(null)
                setSkill.mutate({ agentId: agent.id, skillId: skill.skillId, enabled }, {
                  onError: (failure) => setError(formErrorMessage(failure, t('access.switchFailed'))),
                })
              }}
            />
          </div>
        ))}
        {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      </div>
    </Section>
  )
}
