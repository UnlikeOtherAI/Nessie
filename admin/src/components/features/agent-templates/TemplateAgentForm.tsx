import { AGENT_MODEL_TIERS, TOOL_CATEGORIES, type ToolCategoryId } from '@nessie/schemas'
import {
  AgentPackageSchema,
  type AgentPackage,
  type AgentPackageAgent,
  type AgentPackageLevel,
  type AgentTemplateDetail,
} from '@nessie/schemas/agent-packages'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Checkbox } from '../../primitives/Checkbox'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { modelTierName } from '../model-tiers/tier-copy'
import { TemplateAgentExtras } from './TemplateAgentExtras'
import { TemplateProblems } from './TemplateDialogs'
import {
  linksTo,
  packageProblems,
  possibleCoordinators,
  slugFromName,
  withPackageAgent,
  withoutPackageAgent,
} from './agent-template-view'

type HandedBy = { from: string; purpose: string }

const slugs = (value: string): string[] => value.split(/[\s,]+/u).map((slug) => slug.trim()).filter(Boolean)

/**
 * Everything about one agent of a template: who it is, who hands it work,
 * its two texts, its model level, its tools and the skill it works from. One
 * form for a new agent and an existing one; Save sends the whole package with
 * this agent written into it, so the server checks the team as a whole.
 */
export const TemplateAgentForm = ({ detail, memberId, onDone }: {
  detail: AgentTemplateDetail
  /** Absent: a new agent. */
  memberId?: string
  onDone: () => void
}) => {
  const { t } = useTranslation('agentStore')
  const { t: tiersT } = useTranslation('modelTiers')
  const pkg = detail.draft
  const existing = memberId ? pkg.agents.find((agent) => agent.id === memberId) : undefined
  const isLead = existing?.id === pkg.lead
  const save = useSaveAgentTemplate(detail.key)
  const [name, setName] = useState(existing?.name ?? '')
  const [role, setRole] = useState(existing?.role ?? '')
  const [instructions, setInstructions] = useState(existing?.instructions ?? '')
  const [personality, setPersonality] = useState(existing?.personality ?? '')
  const [level, setLevel] = useState<AgentPackageLevel | ''>(existing?.level ?? (existing ? '' : 'lowest'))
  // Tools and skills that came switched one by one are kept as they came; the simpler choices below replace neither.
  const exactTools = Boolean(existing?.tools || existing?.apps)
  const exactSkills = Boolean(existing?.skillPolicy)
  const [limitTools, setLimitTools] = useState(Boolean(existing?.toolCategories))
  const [categories, setCategories] = useState<readonly ToolCategoryId[]>(existing?.toolCategories ?? [])
  const [skill, setSkill] = useState(existing?.skill ?? '')
  const [pageSkills, setPageSkills] = useState((existing?.pageSkills ?? []).join(', '))
  const [handedBy, setHandedBy] = useState<HandedBy[]>(existing
    ? linksTo(pkg, existing.id).map((link) => ({ from: link.from, purpose: link.purpose }))
    : [{ from: pkg.lead, purpose: '' }])
  const [attempted, setAttempted] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [removing, setRemoving] = useState(false)

  const coordinators = existing ? possibleCoordinators(pkg, existing.id) : pkg.agents
  const required = (value: string) => (attempted && !value.trim() ? t('templates.required') : undefined)
  const linksComplete = isLead || (handedBy.length > 0 && handedBy.every((link) => link.from && link.purpose.trim()))
  const complete = [name, role, instructions].every((value) => value.trim()) && linksComplete

  const send = (next: AgentPackage) => {
    const found = packageProblems(next)
    const parsed = AgentPackageSchema.safeParse(next)
    if (found.length > 0 || !parsed.success) {
      setProblems(found.length > 0 ? found
        : parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`))
      return
    }
    save.mutate({ package: parsed.data, revision: detail.revision }, { onSuccess: onDone })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    setProblems([])
    if (!complete) return
    const id = existing?.id ?? slugFromName(name, new Set(pkg.agents.map((agent) => agent.id)), 30)
    const agent: AgentPackageAgent = {
      // Everything this form does not edit travels on as it came: settings, exact tools, documents, checklists.
      ...(existing ?? {}),
      id,
      instructions: instructions.trim(),
      name: name.trim(),
      personality: personality.trim(),
      role: role.trim(),
    }
    // A cleared choice is an absent field, never an empty one.
    if (level) agent.level = level
    else delete agent.level
    if (!exactSkills && skill.trim()) agent.skill = skill.trim()
    else delete agent.skill
    if (!exactSkills && skill.trim() && slugs(pageSkills).length > 0) agent.pageSkills = slugs(pageSkills)
    else delete agent.pageSkills
    if (!exactTools && limitTools) agent.toolCategories = [...categories]
    else delete agent.toolCategories
    const next = withPackageAgent(pkg, agent,
      handedBy.map((link) => ({ from: link.from, purpose: link.purpose.trim() })))
    send(next)
  }
  const setLink = (index: number, patch: Partial<HandedBy>) =>
    setHandedBy(handedBy.map((link, at) => (at === index ? { ...link, ...patch } : link)))

  return (
    <form className="grid max-w-3xl gap-5" data-testid="template-agent-form" noValidate onSubmit={submit}>
      <FormField error={required(name)} label={t('templates.agent.name')} required>
        <Input maxLength={80} onChange={(event) => setName(event.target.value)} value={name} />
      </FormField>
      <FormField error={required(role)} help={t('templates.agent.roleHelp')} label={t('templates.agent.role')} required>
        <Input maxLength={200} onChange={(event) => setRole(event.target.value)} value={role} />
      </FormField>

      {isLead ? null : (
        <fieldset className="grid gap-3" data-testid="template-agent-links">
          <legend className="text-sm font-medium text-[color:var(--tx)]">{t('templates.agent.handedBy')}</legend>
          <p className="text-xs text-[color:var(--tx2)]">{t('templates.agent.handedByHelp')}</p>
          {handedBy.map((link, index) => (
            <div className="grid gap-2 border-l-2 border-[color:var(--sep)] pl-3" key={index}>
              <FormField error={attempted && !link.from ? t('templates.required') : undefined}
                label={t('templates.agent.handedByAgent')} required>
                <Select onChange={(event) => setLink(index, { from: event.target.value })} value={link.from}>
                  <option value="">{t('templates.agent.chooseAgent')}</option>
                  {coordinators.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                </Select>
              </FormField>
              <FormField error={attempted && !link.purpose.trim() ? t('templates.required') : undefined}
                help={t('templates.agent.purposeHelp')} label={t('templates.agent.purpose')} required>
                <Textarea maxLength={1000} onChange={(event) => setLink(index, { purpose: event.target.value })}
                  rows={2} value={link.purpose} />
              </FormField>
              {handedBy.length > 1 ? (
                <div>
                  <button className="admin-button admin-button-secondary admin-button-compact"
                    onClick={() => setHandedBy(handedBy.filter((_link, at) => at !== index))} type="button">
                    {t('templates.agent.removeLink')}
                  </button>
                </div>
              ) : null}
            </div>
          ))}
          {coordinators.length > handedBy.length ? (
            <div>
              <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setHandedBy([...handedBy, { from: '', purpose: '' }])} type="button">
                {t('templates.agent.addLink')}
              </button>
            </div>
          ) : null}
        </fieldset>
      )}

      <FormField error={required(instructions)} help={t('templates.agent.instructionsHelp')}
        label={t('templates.agent.instructions')} required>
        <Textarea maxLength={20_000} mono onChange={(event) => setInstructions(event.target.value)} rows={16}
          value={instructions} />
      </FormField>
      <FormField help={t('templates.agent.personalityHelp')} label={t('templates.agent.personality')}>
        <Textarea maxLength={20_000} mono onChange={(event) => setPersonality(event.target.value)} rows={6}
          value={personality} />
      </FormField>

      <FormField help={t('templates.agent.levelHelp')} label={t('templates.agent.level')}>
        <Select onChange={(event) => setLevel(event.target.value as AgentPackageLevel | '')} value={level}>
          <option value="">{t('templates.agent.levelDefault')}</option>
          <option value="lowest">{t('templates.agent.levelLowest')}</option>
          {AGENT_MODEL_TIERS.map((tier) => <option key={tier} value={tier}>{modelTierName(tier, tiersT)}</option>)}
        </Select>
      </FormField>

      {exactTools ? null : (
      <fieldset className="grid gap-2" data-testid="template-agent-tools">
        <legend className="text-sm font-medium text-[color:var(--tx)]">{t('templates.agent.tools')}</legend>
        <p className="text-xs text-[color:var(--tx2)]">{t('templates.agent.toolsHelp')}</p>
        <Checkbox checked={limitTools} label={t('templates.agent.toolsLimit')} onChange={setLimitTools} />
        {limitTools ? (
          <div className="grid gap-2 pl-6 sm:grid-cols-2">
            {TOOL_CATEGORIES.map((category) => (
              <Checkbox checked={categories.includes(category.id)} description={category.description}
                key={category.id} label={category.label}
                onChange={(checked) => setCategories(checked
                  ? [...categories, category.id] : categories.filter((kept) => kept !== category.id))} />
            ))}
          </div>
        ) : null}
      </fieldset>
      )}

      {exactSkills ? null : (
        <FormField help={t('templates.agent.skillHelp')} label={t('templates.agent.skill')}>
          <Input mono onChange={(event) => setSkill(event.target.value)} value={skill} />
        </FormField>
      )}
      {!exactSkills && skill.trim() ? (
        <FormField help={t('templates.agent.pageSkillsHelp')} label={t('templates.agent.pageSkills')}>
          <Input mono onChange={(event) => setPageSkills(event.target.value)} value={pageSkills} />
        </FormField>
      ) : null}

      {existing ? (
        <TemplateAgentExtras agent={existing}
          portraits={detail.portraits.filter((portrait) => portrait.agentId === existing.id)} />
      ) : null}

      {problems.length > 0 ? (
        <ul className="grid list-disc gap-1 pl-5 text-sm text-[color:var(--danger-text)]"
          data-testid="template-problems" role="alert">
          {problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      ) : null}
      {save.isError ? (
        <TemplateProblems error={save.error} message={formErrorMessage(save.error, t('templates.saveFailed'))} />
      ) : null}
      {/* The form is long: Save stays in view wherever the person is in it. */}
      <div className={[
        'sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-[color:var(--sep)]',
        'bg-[color:var(--main)] py-3',
      ].join(' ')}>
        <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
          {save.isPending ? t('templates.saving') : existing ? t('templates.save') : t('templates.agent.add')}
        </button>
        <button className="admin-button admin-button-secondary" disabled={save.isPending} onClick={onDone}
          type="button">{t('templates.cancel')}</button>
        {existing && !isLead ? (
          <button className="admin-button admin-button-danger ml-auto" disabled={save.isPending}
            onClick={() => setRemoving(true)} type="button">{t('templates.agent.remove')}</button>
        ) : null}
      </div>
      <ConfirmDialog
        body={t('templates.confirm.removeAgent', { name: existing?.name ?? '' })}
        confirmLabel={t('templates.agent.remove')}
        destructive
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false)
          if (existing) send(withoutPackageAgent(pkg, existing.id))
        }}
        open={removing}
        pending={save.isPending}
        title={t('templates.agent.remove')}
      />
    </form>
  )
}
