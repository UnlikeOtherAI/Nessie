import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { SkillSummary } from '@nessie/schemas'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { TabBar } from '../../components/primitives/TabBar'
import { PageBody, Section } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { createSkillApi, fetchSkills, importSkillApi } from '../../lib/skills-api'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const SOURCE_TABS = ['all', 'curated', 'custom'] as const
type SourceTab = (typeof SOURCE_TABS)[number]

export const SkillsPage = () => {
  const { t } = useTranslation('skills')
  const { token } = useAuthSession()
  const [source, setSource] = useTabParam('source', SOURCE_TABS, 'all')
  const [skills, setSkills] = useState<SkillSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'none' | 'create' | 'import'>('none')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [importMarkdown, setImportMarkdown] = useState('')
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setSkills(await fetchSkills(token, source))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [source, t, token])

  useEffect(() => {
    void load()
  }, [load])

  const handleCreate = async () => {
    setSaving(true)
    setError(null)
    try {
      await createSkillApi(token, { description, instructions, name })
      setName('')
      setDescription('')
      setInstructions('')
      setMode('none')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleImport = async () => {
    setSaving(true)
    setError(null)
    setImportNotice(null)
    try {
      const result = await importSkillApi(token, { markdown: importMarkdown })
      const notices: string[] = []
      if (result.droppedToolIds.length > 0) {
        notices.push(t('import.droppedTools', { tools: result.droppedToolIds.join(', ') }))
      }
      if (result.skippedFiles.length > 0) {
        notices.push(
          t('import.skippedFiles', {
            files: result.skippedFiles.map((file) => file.name).join(', '),
          }),
        )
      }
      if (notices.length > 0) setImportNotice(notices.join(' '))
      setImportMarkdown('')
      setMode('none')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.importFailed'))
    } finally {
      setSaving(false)
    }
  }

  const tabs: ReadonlyArray<{ label: string; value: SourceTab }> = [
    { label: t('tabs.all'), value: 'all' },
    { label: t('tabs.curated'), value: 'curated' },
    { label: t('tabs.custom'), value: 'custom' },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader
        actions={[
          {
            id: 'import-skill',
            label: t('actions.import'),
            onSelect: () => setMode(mode === 'import' ? 'none' : 'import'),
            priority: 2,
          },
          {
            id: 'create-skill',
            label: t('actions.newSkill'),
            onSelect: () => setMode(mode === 'create' ? 'none' : 'create'),
            primary: true,
            priority: 1,
          },
        ]}
        eyebrow={t('eyebrow')}
        tabs={(
          <TabBar
            ariaLabel={t('tabs.ariaLabel')}
            items={tabs}
            onChange={setSource}
            value={source}
          />
        )}
        title={t('title')}
      />

      <PageBody>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {importNotice ? <Notice tone="info">{importNotice}</Notice> : null}

        {mode === 'create' ? (
          <Section title={t('create.title')}>
            <div className="space-y-3" data-testid="skill-create-form">
              <div>
                <label className="mb-1 block text-xs font-medium text-[color:var(--tx2)]">
                  {t('fields.name')}
                </label>
                <input
                  className="admin-input w-full"
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('create.namePlaceholder')}
                  value={name}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[color:var(--tx2)]">
                  {t('fields.description')}
                </label>
                <input
                  className="admin-input w-full"
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t('create.descriptionPlaceholder')}
                  value={description}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[color:var(--tx2)]">
                  {t('fields.instructions')}
                </label>
                <textarea
                  className="admin-input min-h-[160px] w-full font-mono text-xs"
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder={t('create.instructionsPlaceholder')}
                  value={instructions}
                />
              </div>
              <div className="flex gap-2">
                <button
                  className="admin-button admin-button-primary"
                  disabled={saving || !name.trim() || !description.trim() || !instructions.trim()}
                  onClick={() => void handleCreate()}
                  type="button"
                >
                  {saving ? t('actions.saving') : t('actions.create')}
                </button>
                <button
                  className="admin-button admin-button-secondary"
                  onClick={() => setMode('none')}
                  type="button"
                >
                  {t('actions.cancel')}
                </button>
              </div>
            </div>
          </Section>
        ) : null}

        {mode === 'import' ? (
          <Section description={t('import.hint')} title={t('import.title')}>
            <div className="space-y-3" data-testid="skill-import-form">
              <textarea
                className="admin-input min-h-[200px] w-full font-mono text-xs"
                onChange={(e) => setImportMarkdown(e.target.value)}
                placeholder={t('import.placeholder')}
                value={importMarkdown}
              />
              <div className="flex gap-2">
                <button
                  className="admin-button admin-button-primary"
                  disabled={saving || !importMarkdown.trim()}
                  onClick={() => void handleImport()}
                  type="button"
                >
                  {saving ? t('actions.importing') : t('actions.importSubmit')}
                </button>
                <button
                  className="admin-button admin-button-secondary"
                  onClick={() => setMode('none')}
                  type="button"
                >
                  {t('actions.cancel')}
                </button>
              </div>
            </div>
          </Section>
        ) : null}

        <Section description={t('list.description')} title={t('list.title')}>
          {loading ? (
            <p className="text-sm text-[color:var(--tx3)]">{t('loading')}</p>
          ) : skills.length === 0 ? (
            <p className="text-sm text-[color:var(--tx3)]">{t('list.empty')}</p>
          ) : (
            <div
              className="divide-y divide-[color:var(--border)] rounded-lg border border-[color:var(--border)] bg-[color:var(--surface)]"
              data-testid="skills-directory-list"
            >
              {skills.map((skill) => (
                <Link
                  className="flex flex-col gap-1.5 px-4 py-3.5 transition-colors hover:bg-[color:var(--surface-hover)] sm:flex-row sm:items-center sm:justify-between"
                  data-testid={`skill-row-${skill.slug}`}
                  key={skill.id}
                  to={`/admin/skills/${encodeURIComponent(skill.id)}`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[color:var(--tx1)]">
                        {skill.name}
                      </span>
                      <Pill tone={skill.kind === 'curated' ? 'info' : 'muted'}>
                        {skill.kind === 'curated' ? t('kind.curated') : t('kind.custom')}
                      </Pill>
                      {skill.referenceCount > 0 ? (
                        <Pill tone="muted">
                          {t('list.referencesCount', { count: skill.referenceCount })}
                        </Pill>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-[color:var(--tx2)]">{skill.description}</p>
                  </div>
                  <div className="shrink-0 text-xs text-[color:var(--tx3)]">
                    {t('list.agentsCount', { count: skill.agentCount })}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Section>
      </PageBody>
    </div>
  )
}
