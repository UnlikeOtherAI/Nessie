import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { SkillDetail } from '@nessie/schemas'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { PageBody, Section } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  archiveSkillApi,
  exportSkillApi,
  fetchSkillDetail,
  updateSkillApi,
} from '../../lib/skills-api'
import { useAuthSession } from '../../providers/AuthSessionProvider'

export const SkillDetailPage = () => {
  const { skillId } = useParams<{ skillId: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation('skills')
  const { token } = useAuthSession()
  const [skill, setSkill] = useState<SkillDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [saving, setSaving] = useState(false)
  const [exportPreview, setExportPreview] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!skillId) return
    setLoading(true)
    setError(null)
    try {
      const detail = await fetchSkillDetail(token, skillId)
      setSkill(detail)
      setDescription(detail.description)
      setInstructions(detail.instructions)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [skillId, t, token])

  useEffect(() => {
    void load()
  }, [load])

  const handleSave = async () => {
    if (!skill) return
    setSaving(true)
    setError(null)
    try {
      const updated = await updateSkillApi(token, skill.id, { description, instructions })
      setSkill(updated)
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleExport = async () => {
    if (!skill) return
    setError(null)
    try {
      const exported = await exportSkillApi(token, skill.id)
      const mainFile = exported.files.find((file) => file.name === 'SKILL.md')
      setExportPreview(mainFile?.body ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.loadFailed'))
    }
  }

  const handleArchive = async () => {
    if (!skill) return
    setSaving(true)
    setError(null)
    try {
      await archiveSkillApi(token, skill.id)
      navigate('/admin/skills')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader
        actions={[
          ...(skill ? [{
            id: 'export-skill',
            label: t('actions.export'),
            onSelect: () => { void handleExport() },
            priority: 2,
          }] : []),
          ...(skill?.canEdit ? [{
            id: 'edit-skill',
            label: editing ? t('actions.cancel') : t('actions.edit'),
            onSelect: () => setEditing(!editing),
            primary: true,
            priority: 1,
          }] : []),
        ]}
        eyebrow={t('eyebrow')}
        title={skill?.name ?? t('detail.loadingTitle')}
      />

      <PageBody>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {loading && !skill ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('loading')}</p>
        ) : null}

        {skill ? (
          <>
            <Section title={t('detail.about')}>
              <div className="space-y-2" data-testid="skill-detail-about">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={skill.kind === 'curated' ? 'info' : 'muted'}>
                    {skill.kind === 'curated' ? t('kind.curated') : t('kind.custom')}
                  </Pill>
                  <span className="font-mono text-xs text-[color:var(--tx3)]">{skill.slug}</span>
                  <span className="text-xs text-[color:var(--tx3)]">
                    {t('detail.revision', { revision: skill.revision })}
                  </span>
                </div>
                {editing ? (
                  <input
                    className="admin-input w-full"
                    onChange={(e) => setDescription(e.target.value)}
                    value={description}
                  />
                ) : (
                  <p className="text-sm text-[color:var(--tx2)]">{skill.description}</p>
                )}
              </div>
            </Section>

            <Section
              description={skill.kind === 'curated' ? t('detail.curatedNote') : undefined}
              title={t('fields.instructions')}
            >
              {editing ? (
                <div className="space-y-3">
                  <textarea
                    className="admin-input min-h-[260px] w-full font-mono text-xs"
                    onChange={(e) => setInstructions(e.target.value)}
                    value={instructions}
                  />
                  <div className="flex gap-2">
                    <button
                      className="admin-button admin-button-primary"
                      disabled={saving}
                      onClick={() => void handleSave()}
                      type="button"
                    >
                      {saving ? t('actions.saving') : t('actions.save')}
                    </button>
                    <button
                      className="admin-button admin-button-secondary"
                      disabled={saving}
                      onClick={() => void handleArchive()}
                      type="button"
                    >
                      {t('actions.archive')}
                    </button>
                  </div>
                </div>
              ) : (
                <pre
                  className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-[color:var(--border)] bg-[color:var(--surface)] p-4 font-mono text-xs text-[color:var(--tx1)]"
                  data-testid="skill-detail-instructions"
                >
                  {skill.instructions}
                </pre>
              )}
            </Section>

            {skill.references.length > 0 ? (
              <Section title={t('detail.references')}>
                <div className="space-y-3">
                  {skill.references.map((ref) => (
                    <div
                      className="rounded-lg border border-[color:var(--border)] bg-[color:var(--surface)] p-3.5"
                      key={ref.id}
                    >
                      <div className="mb-2 font-mono text-xs font-medium text-[color:var(--tx1)]">
                        {ref.name}
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs text-[color:var(--tx2)]">
                        {ref.body ?? ''}
                      </pre>
                    </div>
                  ))}
                </div>
              </Section>
            ) : null}

            {skill.toolIds.length > 0 ? (
              <Section title={t('detail.tools')}>
                <div className="flex flex-wrap gap-1.5">
                  {skill.toolIds.map((toolId) => (
                    <Pill key={toolId} tone="muted">{toolId}</Pill>
                  ))}
                </div>
              </Section>
            ) : null}

            <Section title={t('detail.agentsFollowing')}>
              {skill.agents.length === 0 ? (
                <p className="text-sm text-[color:var(--tx3)]">{t('detail.noAgents')}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {skill.agents.map((agent) => (
                    <Link
                      className="rounded-full border border-[color:var(--border)] bg-[color:var(--surface)] px-3 py-1 text-xs font-medium text-[color:var(--tx1)] hover:border-[color:var(--lnk)] hover:text-[color:var(--lnk)]"
                      key={agent.id}
                      to={`/admin/agents/${encodeURIComponent(agent.id)}`}
                    >
                      {agent.name}
                    </Link>
                  ))}
                </div>
              )}
            </Section>

            {exportPreview !== null ? (
              <Section title={t('detail.exportPreview')}>
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-[color:var(--border)] bg-[color:var(--surface)] p-4 font-mono text-xs text-[color:var(--tx1)]">
                  {exportPreview}
                </pre>
              </Section>
            ) : null}
          </>
        ) : null}
      </PageBody>
    </div>
  )
}
