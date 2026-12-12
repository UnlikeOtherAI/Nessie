import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { CrmObjectDefinitionSchema, type CrmCatalog } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { crmObjectsPath, crmProfilesBase } from '../../../../facades/comms-crm/profiles'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { Notice } from '../../../primitives/Notice'
import { CrmMutationFeedback } from './CrmMutationFeedback'

export const CrmObjectDefinitionDialog = ({
  catalog,
  onClose,
}: {
  catalog: CrmCatalog
  onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const navigate = useOpenRoute()
  const [definition, setDefinition] = useState({
    key: '',
    singular: '',
    plural: '',
    description: '',
  })
  const [invalid, setInvalid] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'key' | 'singular' | 'plural' | 'description', string>>>({})
  const action = useCrmAction(
    { ...catalog, kind: 'objects' },
    (outcome) => {
      onClose()
      if (outcome.objectId) void navigate(crmObjectsPath(catalog, outcome.objectId))
    },
    { basePath: crmProfilesBase(catalog), continuationPath: '/objects/continue' },
  )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const errors: Partial<Record<'key' | 'singular' | 'plural' | 'description', string>> = {}
    for (const control of Array.from(event.currentTarget.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[name]'))) {
      if (!control.validity.valid) errors[control.name as keyof typeof definition] = control.validity.valueMissing
        ? commonT('required') : t('fields.invalid')
    }
    setFieldErrors(errors)
    if (Object.keys(errors).length) { setInvalid(false); return }
    setInvalid(false)
    const parsed = CrmObjectDefinitionSchema.safeParse(definition)
    if (!parsed.success) {
      setInvalid(true)
      return
    }
    void action.run({
      method: 'post',
      path: '/objects',
      body: {
        definition: parsed.data,
        confirmed: true,
        authorityVersion: catalog.authorityVersion,
        schemaVersion: catalog.schemaVersion,
      },
    })
  }
  return (
    <Dialog dismissDisabled={action.pending} onClose={onClose} open title={t('profiles.newObject')}>
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <CrmMutationFeedback action={action} />
        {invalid ? (
          <Notice tone="danger" role="alert">
            {t('fields.invalid')}
          </Notice>
        ) : null}
        {(['singular', 'plural', 'key', 'description'] as const).map((member) => (
          <FormField error={fieldErrors[member]} key={member} label={t(`profiles.objectDefinition.${member}`)} required>
            {member === 'description' ? (
              <Textarea
                disabled={action.pending || action.result?.state === 'confirmation'}
                maxLength={500}
                name={member}
                required
                value={definition[member]}
                onChange={(event) => {
                  setFieldErrors((current) => ({ ...current, [member]: undefined }))
                  setDefinition({ ...definition, [member]: event.target.value })
                }}
              />
            ) : (
              <Input
                disabled={action.pending || action.result?.state === 'confirmation'}
                maxLength={member === 'key' ? 63 : 80}
                name={member}
                required
                value={definition[member]}
                onChange={(event) => {
                  setFieldErrors((current) => ({ ...current, [member]: undefined }))
                  setDefinition({ ...definition, [member]: event.target.value })
                }}
                pattern={member === 'key' ? '[a-z][a-z0-9_]+' : undefined}
              />
            )}
          </FormField>
        ))}
        <button
          className="admin-button admin-button-primary justify-self-end"
          disabled={action.pending || action.result?.state === 'confirmation'}
          type="submit"
        >
          {t('profiles.newObject')}
        </button>
      </form>
    </Dialog>
  )
}
