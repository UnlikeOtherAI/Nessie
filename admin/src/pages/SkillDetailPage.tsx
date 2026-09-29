import { faDownload, faTrash } from '@fortawesome/free-solid-svg-icons'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import type { AgentVisibility, SkillRecord } from '@nessie/schemas'

import { skillFormFromRecord, SkillForm, skillFormBody, type SkillFormState } from '../components/features/skills/SkillForm'
import { skillToolLabel } from '../components/features/skills/skill-presentation'
import { SkillReferencesSection } from '../components/features/skills/SkillReferencesSection'
import { Notice } from '../components/primitives/Notice'
import { Pill } from '../components/primitives/Pill'
import { AgentVisibilityPill } from '../components/shared/AgentVisibilityPill'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { FormError } from '../components/shared/FormActions'
import { PageBody, Section } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { RowList, Row } from '../components/shared/RowList'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { EMPTY_FORM_ERRORS, formErrorMessage, toFormErrors, type FormErrors } from '../facades/forms/form-errors'
import { skillExportPath, useArchiveSkill, useSkill, useUpdateSkill } from '../facades/skills/hooks'
import { useTools } from '../facades/tools/hooks'
import { downloadAuthedPath } from '../lib/uploads'
import { useAuthSession } from '../providers/AuthSessionProvider'

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/** The skill as it is: what it is, its instructions, files, tools, rules, and the agents following it. */
type FollowingAgent = { id: string; name: string; systemManaged: boolean; visibility: string; enabledAt: string }

const SkillView = ({ skill, agents }: { skill: SkillRecord; agents: FollowingAgent[] }) => {
  const { t } = useTranslation('skills')
  const tools = useTools()
  return (
    <>
      {skill.kind === 'curated' ? (
        <Notice size="sm" tone="neutral">
          <span className="font-medium text-[color:var(--tx)]">{t('detail.providedByNessie')}.</span>{' '}
          {t('detail.curatedNote')}
        </Notice>
      ) : null}
      <Section title={t('detail.about')}>
        <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]" data-testid="skill-about">
          <dt className="text-[color:var(--tx3)]">{t('detail.descriptionLabel')}</dt>
          <dd className="text-[color:var(--tx)]">{skill.description}</dd>
          <dt className="text-[color:var(--tx3)]">{t('detail.kindLabel')}</dt>
          <dd className="text-[color:var(--tx)]">{skill.kind === 'curated' ? t('kind.curated') : t('kind.custom')}</dd>
          <dt className="text-[color:var(--tx3)]">{t('detail.slugLabel')}</dt>
          <dd className="font-mono text-xs text-[color:var(--tx)]">{skill.slug}</dd>
          <dt className="text-[color:var(--tx3)]">{t('detail.revisionLabel')}</dt>
          <dd className="text-[color:var(--tx)]">{skill.revision}</dd>
          <dt className="text-[color:var(--tx3)]">{t('detail.onForLabel')}</dt>
          <dd className="text-[color:var(--tx)]">{t('table.agentCount', { count: skill.enabledAgentCount })}</dd>
        </dl>
      </Section>
      <Section description={t('detail.instructionsDescription')} title={t('detail.instructions')}>
        <pre
          className="whitespace-pre-wrap rounded-lg border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-3 font-mono text-xs text-[color:var(--tx)]"
          data-testid="skill-instructions"
        >
          {skill.instructions}
        </pre>
      </Section>
      <Section description={t('detail.toolsDescription')} title={t('detail.tools')}>
        {skill.toolIds.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('detail.noTools')}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5" data-testid="skill-tools">
            {skill.toolIds.map((toolId) => (
              <Pill key={toolId} radius="chip" size="sm" title={toolId} uppercase={false}>
                {skillToolLabel(toolId, tools.data ?? [], t)}
              </Pill>
            ))}
          </div>
        )}
      </Section>
      <Section description={t('detail.rulesDescription')} title={t('detail.rules')}>
        {skill.rules.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('detail.noRules')}</p>
        ) : (
          <ol className="grid list-decimal gap-1 pl-5 text-sm text-[color:var(--tx)]" data-testid="skill-rules">
            {skill.rules.map((rule) => <li key={rule}>{rule}</li>)}
          </ol>
        )}
      </Section>
      <SkillReferencesSection skill={skill} />
      <Section description={t('detail.agentsDescription')} title={t('detail.agents')}>
        {agents.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('detail.noAgents')}</p>
        ) : (
          <RowList label={t('detail.agents')}>
            {agents.map((agent) => (
              <Row
                href={`/admin/agents/${agent.id}?tab=access`}
                key={agent.id}
                subtitle={t('detail.onSince', { date: new Date(agent.enabledAt).toLocaleDateString() })}
                title={agent.name}
                trailing={agent.systemManaged
                  ? <span className="text-xs text-[color:var(--tx3)]">{t('detail.providedByNessie')}</span>
                  : <AgentVisibilityPill visibility={agent.visibility as AgentVisibility} />}
              />
            ))}
          </RowList>
        )}
      </Section>
    </>
  )
}

/**
 * One skill: read by anyone in the organisation, edited in place by its
 * creator or an owner or admin (a curated one by nobody), exported as a
 * folder, removed with a confirm. Loading, failure and not-found keep the
 * header so a phone still has Back.
 */
export const SkillDetailPage = () => {
  const { t } = useTranslation('skills')
  const navigate = useNavigate()
  const { skillId } = useParams<{ skillId?: string }>()
  const { token } = useAuthSession()
  const query = useSkill(skillId)
  const updateSkill = useUpdateSkill()
  const archiveSkill = useArchiveSkill()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<SkillFormState | null>(null)
  const [errors, setErrors] = useState<FormErrors>(EMPTY_FORM_ERRORS)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    setEditing(false)
    setForm(null)
    setErrors(EMPTY_FORM_ERRORS)
    setActionError(null)
  }, [skillId])

  const backToList = () => void navigate('/admin/skills')
  const skill = query.data?.skill

  const startEditing = () => {
    if (!skill) return
    setForm(skillFormFromRecord(skill))
    setErrors(EMPTY_FORM_ERRORS)
    setEditing(true)
  }
  const save = () => {
    if (!skill || !form) return
    // The slug never changes on an edit; the form keeps it only for New skill.
    const { name, description, instructions, toolIds, rules } = skillFormBody(form)
    const body = { name, description, instructions, toolIds, rules }
    setErrors(EMPTY_FORM_ERRORS)
    updateSkill.mutate({ skillId: skill.id, body }, {
      onError: (error) => setErrors(toFormErrors(error)),
      onSuccess: () => setEditing(false),
    })
  }
  const exportSkill = () => {
    if (!skill) return
    setActionError(null)
    downloadAuthedPath(skillExportPath(skill.id), `${skill.slug}.zip`, token)
      .catch(() => setActionError(t('detail.exportFailed')))
  }

  const actions: PageHeaderAction[] = !skill ? [] : editing ? [
    { id: 'cancel-edit', label: t('detail.cancel'), onSelect: () => setEditing(false), priority: 40 },
    {
      form: 'skill-edit-form',
      id: 'save-skill',
      label: updateSkill.isPending ? t('detail.saving') : t('detail.save'),
      onSelect: save,
      primary: true,
      priority: 100,
      submit: true,
    },
  ] : [
    ...(skill.viewerCanEdit ? [{
      icon: faTrash,
      id: 'remove-skill',
      label: t('detail.remove'),
      onSelect: () => setConfirmRemove(true),
      priority: 10,
    } satisfies PageHeaderAction] : []),
    { icon: faDownload, id: 'export-skill', label: t('detail.export'), onSelect: exportSkill, priority: 40 },
    ...(skill.viewerCanEdit ? [{
      id: 'edit-skill', label: t('detail.edit'), onSelect: startEditing, primary: true, priority: 100,
    } satisfies PageHeaderAction] : []),
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel={t('detail.backToSkills')}
        eyebrow={t('list.title')}
        onBack={backToList}
        title={skill?.name ?? t('detail.skill')}
      />
      <QueryState
        className="flex flex-1 items-center justify-center"
        emptyLabel={t('detail.notFound')}
        errorLabel={t('detail.loadFailed')}
        isEmpty={query.isSuccess && !query.data}
        loadingLabel={t('detail.loading')}
        query={query}
      >
        {() => skill ? (
          <PageBody>
            {actionError ? <Notice role="alert" size="sm" tone="danger">{actionError}</Notice> : null}
            {skill.archivedAt ? <Notice size="sm" tone="warning">{t('detail.removedNote')}</Notice> : null}
            {editing && form ? (
              <form
                className="grid gap-4"
                id="skill-edit-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  save()
                }}
              >
                <FormError>{errors.formError}</FormError>
                <SkillForm
                  disabled={updateSkill.isPending}
                  errors={errors}
                  onChange={setForm}
                  showSlug={false}
                  state={form}
                />
              </form>
            ) : (
              <SkillView agents={query.data?.agents ?? []} skill={skill} />
            )}
            {!editing && !skill.viewerCanEdit && skill.kind === 'custom' && !skill.archivedAt ? (
              <p className="text-sm text-[color:var(--tx3)]" data-testid="skill-read-only">
                {t('detail.readOnly')}{' '}
                <a className={linkClass} href="/admin/skills">{t('detail.backToSkills')}</a>
              </p>
            ) : null}
          </PageBody>
        ) : null}
      </QueryState>
      <ConfirmDialog
        body={<p>{t('detail.removeBody', { name: skill?.name ?? '' })}</p>}
        confirmLabel={t('detail.remove')}
        destructive
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          if (!skill) return
          archiveSkill.mutate(skill.id, {
            onError: (error) => {
              setConfirmRemove(false)
              setActionError(formErrorMessage(error, t('detail.removeFailed')))
            },
            onSuccess: backToList,
          })
        }}
        open={confirmRemove}
        pending={archiveSkill.isPending}
        title={t('detail.removeTitle', { name: skill?.name ?? '' })}
      />
    </div>
  )
}
