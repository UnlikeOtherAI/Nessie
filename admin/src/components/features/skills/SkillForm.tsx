import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_NAME_MAX_LENGTH,
  SKILL_TOOL_IDS_MAX,
  slugifySkillName,
  type CreateSkillBody,
  type SkillRecord,
} from '@nessie/schemas'

import { useTools } from '../../../facades/tools/hooks'
import type { FormErrors } from '../../../facades/forms/form-errors'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { TokenInput } from '../../shared/TokenInput'
import { parseRulesText, skillToolLabel, skillToolOptions } from './skill-presentation'

/**
 * What the author writes, on New skill and on a custom skill's Edit: the
 * name and the description the picker reads, the Markdown instructions the
 * agent follows, the tools it wants ready, and the rules it can be checked
 * against — one per line. The slug is asked for only when the name's own is
 * taken.
 */

export type SkillFormState = {
  name: string
  description: string
  instructions: string
  toolIds: string[]
  rulesText: string
  slug: string
}

export const emptySkillForm = (): SkillFormState =>
  ({ name: '', description: '', instructions: '', toolIds: [], rulesText: '', slug: '' })

export const skillFormFromRecord = (skill: SkillRecord): SkillFormState => ({
  name: skill.name,
  description: skill.description,
  instructions: skill.instructions,
  toolIds: [...skill.toolIds],
  rulesText: skill.rules.join('\n'),
  slug: skill.slug,
})

export const skillFormBody = (state: SkillFormState): CreateSkillBody => ({
  name: state.name.trim(),
  description: state.description.trim(),
  instructions: state.instructions,
  toolIds: state.toolIds,
  rules: parseRulesText(state.rulesText),
  ...(state.slug.trim() ? { slug: state.slug.trim() } : {}),
})

type SkillFormProps = {
  disabled?: boolean
  errors: FormErrors
  onChange: (next: SkillFormState) => void
  /** Shown once a slug was refused, so the person can choose another. */
  showSlug: boolean
  state: SkillFormState
}

export const SkillForm = ({ disabled = false, errors, onChange, showSlug, state }: SkillFormProps) => {
  const { t } = useTranslation('skills')
  const tools = useTools()
  const toolOptions = useMemo(() => skillToolOptions(tools.data ?? [], t), [t, tools.data])
  const set = <K extends keyof SkillFormState>(key: K, value: SkillFormState[K]) => onChange({ ...state, [key]: value })

  return (
    <fieldset className="grid gap-5 border-0 p-0" data-testid="skill-form" disabled={disabled}>
      <FormField error={errors.fieldErrors.name} help={t('form.nameHelp')} id="skill-name" label={t('form.name')}>
        <Input
          autoComplete="off"
          maxLength={SKILL_NAME_MAX_LENGTH}
          onChange={(event) => set('name', event.target.value)}
          value={state.name}
        />
      </FormField>
      {showSlug ? (
        <FormField
          error={errors.fieldErrors.slug}
          help={t('form.slugHelp', { slug: slugifySkillName(state.name) || 'my-skill' })}
          id="skill-slug"
          label={t('form.slug')}
        >
          <Input autoComplete="off" mono onChange={(event) => set('slug', event.target.value)} value={state.slug} />
        </FormField>
      ) : null}
      <FormField
        error={errors.fieldErrors.description}
        help={t('form.descriptionHelp')}
        id="skill-description"
        label={t('form.description')}
      >
        <Textarea
          maxLength={SKILL_DESCRIPTION_MAX_LENGTH}
          onChange={(event) => set('description', event.target.value)}
          rows={2}
          value={state.description}
        />
      </FormField>
      <FormField
        error={errors.fieldErrors.instructions}
        help={t('form.instructionsHelp')}
        id="skill-instructions"
        label={t('form.instructions')}
      >
        <Textarea
          className="resize-y"
          mono
          onChange={(event) => set('instructions', event.target.value)}
          placeholder={t('form.instructionsPlaceholder')}
          rows={14}
          size="compact"
          value={state.instructions}
        />
      </FormField>
      <FormField error={errors.fieldErrors.toolIds} help={t('form.toolsHelp')} id="skill-tools" label={t('form.tools')}>
        <TokenInput
          ariaLabel={t('form.tools')}
          disabled={disabled || state.toolIds.length >= SKILL_TOOL_IDS_MAX}
          id="skill-tools"
          onAdd={(id) => set('toolIds', state.toolIds.includes(id) ? state.toolIds : [...state.toolIds, id])}
          onRemove={(id) => set('toolIds', state.toolIds.filter((toolId) => toolId !== id))}
          options={toolOptions}
          placeholder={t('form.toolsPlaceholder')}
          tokens={state.toolIds.map((id) => ({ id, label: skillToolLabel(id, tools.data ?? [], t) }))}
        />
      </FormField>
      <FormField error={errors.fieldErrors.rules} help={t('form.rulesHelp')} id="skill-rules" label={t('form.rules')}>
        <Textarea
          onChange={(event) => set('rulesText', event.target.value)}
          placeholder={t('form.rulesPlaceholder')}
          rows={4}
          value={state.rulesText}
        />
      </FormField>
    </fieldset>
  )
}
