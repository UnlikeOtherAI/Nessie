import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { CrmObjectDefinitionSchema, type CrmCatalog } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { crmObjectsPath, crmProfilesBase } from '../../../../facades/comms-crm/profiles'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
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
    <FormDialog
      cancelLabel={commonT('cancel')}
      error={invalid ? t('fields.invalid') : null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={action.pending}
      submitDisabled={action.result?.state === 'confirmation'}
      submitLabel={t('profiles.newObject')}
      title={t('profiles.newObject')}
    >
      <CrmMutationFeedback action={action} />
      {(['singular', 'plural', 'key', 'description'] as const).map((member) => {
        const disabled = action.pending || action.result?.state === 'confirmation'
        const onChange = (value: string) => {
          setFieldErrors((current) => ({ ...current, [member]: undefined }))
          setDefinition({ ...definition, [member]: value })
        }
        return (
          <FormField error={fieldErrors[member]} key={member} label={t(`profiles.objectDefinition.${member}`)} required>
            {member === 'description' ? (
              <Textarea disabled={disabled} maxLength={500} name={member} required value={definition[member]}
                onChange={(event) => onChange(event.target.value)} />
            ) : (
              <Input disabled={disabled} maxLength={member === 'key' ? 63 : 80} name={member} required
                value={definition[member]} onChange={(event) => onChange(event.target.value)}
                pattern={member === 'key' ? '[a-z][a-z0-9_]+' : undefined} />
            )}
          </FormField>
        )
      })}
    </FormDialog>
  )
}
