import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  fetchAgentSkills,
  toggleAgentSkillApi,
  updateAgentSkillPickerApi,
  type AgentSkillsPayload,
} from '../../../lib/skills-api'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { Switch } from '../../primitives/Switch'
import { Section } from '../../shared/PageBody'

type AgentSkillsSectionProps = {
  agentId: string
  builtIn: boolean
  canEdit: boolean
}

export const AgentSkillsSection = ({ agentId, builtIn, canEdit }: AgentSkillsSectionProps) => {
  const { t } = useTranslation('skills')
  const { token } = useAuthSession()
  const [data, setData] = useState<AgentSkillsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const payload = await fetchAgentSkills(token, agentId)
      setData(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [agentId, t, token])

  useEffect(() => {
    void load()
  }, [load])

  const editable = canEdit && !builtIn

  const handlePickerToggle = async (next: boolean) => {
    if (!editable || !data) return
    setBusyKey('picker')
    setError(null)
    try {
      const updated = await updateAgentSkillPickerApi(token, agentId, next)
      setData({ ...data, skillPickerEnabled: updated.skillPickerEnabled })
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.updateFailed'))
    } finally {
      setBusyKey(null)
    }
  }

  const handleSkillToggle = async (skillId: string, next: boolean) => {
    if (!editable || !data) return
    setBusyKey(skillId)
    setError(null)
    try {
      await toggleAgentSkillApi(token, agentId, skillId, next)
      setData({
        ...data,
        skills: data.skills.map((skill) =>
          skill.id === skillId ? { ...skill, enabled: next } : skill,
        ),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.updateFailed'))
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <Section
      actions={(
        <Link
          className="text-sm text-[color:var(--lnk)] hover:underline"
          data-testid="agent-skills-directory-link"
          to="/admin/skills"
        >
          {t('access.openDirectory')}
        </Link>
      )}
      description={editable ? t('access.editDescription') : t('access.readDescription')}
      title={t('access.title')}
    >
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {loading && !data ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('loading')}</p>
      ) : null}
      {data ? (
        <div className="space-y-3" data-testid="agent-skills-section">
          <div className="flex items-start justify-between gap-4 rounded-lg border border-[color:var(--border)] bg-[color:var(--surface)] px-3.5 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-[color:var(--tx1)]">
                {t('access.pickerLabel')}
              </div>
              <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
                {t('access.pickerHint')}
              </p>
            </div>
            <Switch
              checked={data.skillPickerEnabled}
              disabled={!editable || busyKey === 'picker'}
              label={t('access.pickerLabel')}
              onChange={(checked) => void handlePickerToggle(checked)}
            />
          </div>

          <div className="divide-y divide-[color:var(--border)] rounded-lg border border-[color:var(--border)] bg-[color:var(--surface)]">
            {data.skills.map((skill) => (
              <div
                className="flex items-start justify-between gap-4 px-3.5 py-3"
                data-testid={`agent-skill-row-${skill.slug}`}
                key={skill.id}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      className="text-sm font-medium text-[color:var(--tx1)] hover:text-[color:var(--lnk)] hover:underline"
                      to={`/admin/skills/${encodeURIComponent(skill.id)}`}
                    >
                      {skill.name}
                    </Link>
                    <Pill tone={skill.kind === 'curated' ? 'info' : 'muted'}>
                      {skill.kind === 'curated' ? t('kind.curated') : t('kind.custom')}
                    </Pill>
                  </div>
                  <p className="mt-0.5 text-xs text-[color:var(--tx2)]">{skill.description}</p>
                </div>
                <Switch
                  checked={skill.enabled}
                  disabled={!editable || busyKey === skill.id}
                  label={skill.name}
                  onChange={(checked) => void handleSkillToggle(skill.id, checked)}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Section>
  )
}
