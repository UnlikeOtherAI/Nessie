import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { emptySkillForm, SkillForm, skillFormBody } from '../components/features/skills/SkillForm'
import { FormError } from '../components/shared/FormActions'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { EMPTY_FORM_ERRORS, toFormErrors, type FormErrors } from '../facades/forms/form-errors'
import { takenSlugFromError, useCreateSkill } from '../facades/skills/hooks'

/**
 * New skill: the form on a page of its own, Create in the header, landing on
 * the skill's page. Anyone in the organisation may create one.
 */
export const NewSkillPage = () => {
  const { t } = useTranslation('skills')
  const navigate = useNavigate()
  const createSkill = useCreateSkill()
  const [state, setState] = useState(emptySkillForm)
  const [errors, setErrors] = useState<FormErrors>(EMPTY_FORM_ERRORS)
  const [showSlug, setShowSlug] = useState(false)

  const submit = () => {
    setErrors(EMPTY_FORM_ERRORS)
    createSkill.mutate(skillFormBody(state), {
      onError: (error) => {
        const taken = takenSlugFromError(error)
        if (taken) {
          setShowSlug(true)
          setErrors({ fieldErrors: { slug: t('form.slugTaken', { slug: taken }) }, formError: undefined })
          return
        }
        setErrors(toFormErrors(error))
      },
      onSuccess: (skill) => void navigate(`/admin/skills/${skill.id}`, { replace: true }),
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={[{
          form: 'new-skill-form',
          id: 'create-skill',
          label: createSkill.isPending ? t('new.creating') : t('new.create'),
          onSelect: submit,
          primary: true,
          priority: 100,
          submit: true,
        }]}
        backLabel={t('detail.backToSkills')}
        eyebrow={t('list.title')}
        onBack={() => void navigate('/admin/skills')}
        title={t('new.title')}
      />
      <PageBody>
        <form
          className="grid gap-4"
          id="new-skill-form"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FormError>{errors.formError}</FormError>
          <SkillForm
            disabled={createSkill.isPending}
            errors={errors}
            onChange={setState}
            showSlug={showSlug}
            state={state}
          />
        </form>
      </PageBody>
    </div>
  )
}
