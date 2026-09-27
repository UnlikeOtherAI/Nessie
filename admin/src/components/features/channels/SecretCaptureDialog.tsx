import { useTranslation } from 'react-i18next'
import { useRef, useState, type FormEvent } from 'react'
import { maskSecretValue } from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'

import {
  useCreateSecret,
  type SecretRecord,
  type SecretScopeType,
} from '../../../facades/secrets/hooks'
import type { SecretCapture } from './useSecretCapture'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'

export const suggestedSecretName = (type: SecretCapture['detected']['type']): string => {
  switch (type) {
    case 'stripe_api_key': return 'STRIPE_API_KEY'
    case 'github_token': return 'GITHUB_TOKEN'
    case 'openai_api_key': return 'OPENAI_API_KEY'
    case 'anthropic_api_key': return 'ANTHROPIC_API_KEY'
    case 'aws_access_key': return 'AWS_ACCESS_KEY_ID'
    case 'database_url': return 'DATABASE_URL'
    default: return 'SERVICE_SECRET'
  }
}

export const SecretCaptureDialog = ({
  capture,
  onClose,
  onSaved,
}: {
  capture: SecretCapture
  onClose: () => void
  onSaved: (secret: SecretRecord) => Promise<void>
}) => {
  const { t } = useTranslation('channels')
  const createSecret = useCreateSecret()
  const [name, setName] = useState(() => suggestedSecretName(capture.detected.type))
  // Personal, always: a project secret is listed to every member of the
  // project and, through the cascade, outranks their team's and
  // organisation's secret of the same name, so it is a choice, never the
  // default.
  const [scopeType, setScopeType] = useState<SecretScopeType>('personal')
  const [error, setError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    try {
      const secret = await createSecret.mutateAsync({
        name,
        value: capture.value,
        scopeType,
        ...(scopeType === 'project' && capture.projectId ? { scopeId: capture.projectId } : {}),
      })
      await onSaved(secret)
    } catch (caught) {
      setError(formErrorMessage(caught, t('child.saveSecretError')))
    }
  }

  return (
    <Dialog
      description={t('child.secretCaptureDescription')}
      dismissDisabled={createSecret.isPending}
      initialFocusRef={nameRef}
      onClose={onClose}
      open
      title={t('child.credentialDetected')}
    >
      <form className="grid gap-4" onSubmit={(event) => void save(event)}>
        <FormField label={t('child.secretKey')}>
          <Input
            autoComplete="off"
            onChange={(event) => setName(event.target.value.toUpperCase())}
            ref={nameRef}
            value={name}
          />
        </FormField>
        <FormField help={t('child.maskedSecretHelp')} label={t('child.value')}>
          <Input
            autoComplete="off"
            mono
            readOnly
            value={maskSecretValue(capture.value, capture.detected.type)}
          />
        </FormField>
        <FormField label={t('child.scope')}>
          <Select
            onChange={(event) => setScopeType(event.target.value as SecretScopeType)}
            value={scopeType}
          >
            <option value="personal">{t('child.personal')}</option>
            {capture.projectId ? <option value="project">{t('child.thisProject')}</option> : null}
          </Select>
        </FormField>
        <FormError>{error}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('child.discard')}</button>
          <button className="admin-button admin-button-primary" disabled={createSecret.isPending || !/^[A-Z][A-Z0-9_]*$/.test(name)} type="submit">
            {createSecret.isPending ? t('child.saving') : t('child.saveSecurely')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
