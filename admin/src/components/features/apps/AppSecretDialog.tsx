import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ConnectionField } from '@nessie/schemas'

import { useSetAppConnectionSecret } from '../../../facades/apps/connect-hooks'
import { toFormErrors, type FormErrors } from '../../../facades/forms/form-errors'
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { FormActions, FormError } from '../../shared/FormActions'
import { AppConnectionGuide } from './AppConnectionGuide'
import { ConnectionFieldInputs } from './ConnectionFieldInputs'
import { checkConnectionFields, connectionFieldErrorsFrom } from './connection-field-copy'
import { appText } from '../../../i18n/apps'

type AppSecretDialogProps = {
  /** The app being connected: its name for the field words, and the fields it declares. */
  app: { slug?: string | null; displayName: string; connectionFields?: readonly ConnectionField[] }
  canShare: boolean
  connectionId: string | null
  /** Values the person already typed for these fields, shown filled when the dialog opens. */
  initialFieldValues?: Readonly<Record<string, string>>
  onClose: () => void
  onSaved: (connectionId: string) => void
}

const EMPTY_ERRORS: FormErrors = { fieldErrors: {}, formError: undefined }

/**
 * Collects a pending app connection's key without exposing it after submit,
 * with the app's connection fields above it when it declares any.
 */
export const useAppSecret = ({
  app, canShare, connectionId, initialFieldValues, onClose, onSaved,
}: AppSecretDialogProps) => {
  const setSecret = useSetAppConnectionSecret()
  const fields = app.connectionFields ?? []
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  useEffect(() => {
    if (connectionId && initialFieldValues) setFieldValues({ ...initialFieldValues })
  }, [connectionId, initialFieldValues])
  const [secret, setSecretValue] = useState('')
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): this strip is a field of a form inside a modal, not a section of
  // a screen. Its value is answered once and submitted, so putting it in the
  // URL would outlive the dialog, survive its cancellation and collide with
  // the tab of whatever page the dialog was opened from.
  const [credentialScope, setCredentialScope] = useState<'personal' | 'shared'>('personal')
  const [errors, setErrors] = useState<FormErrors>(EMPTY_ERRORS)

  const clearFieldError = (field: string) => setErrors((current) => ({
    ...current,
    fieldErrors: Object.fromEntries(Object.entries(current.fieldErrors).filter(([name]) => name !== field)),
  }))

  const close = () => {
    if (setSecret.isPending) return
    setErrors(EMPTY_ERRORS)
    setSecretValue('')
    setFieldValues({})
    setCredentialScope('personal')
    onClose()
  }

  const save = async (entry: string, values = fieldValues) => {
    const value = entry.trim()
    const checked = checkConnectionFields(fields, values, app.displayName)
    if (!connectionId || !value || Object.keys(checked.errors).length) {
      setErrors({ fieldErrors: {
        ...checked.errors, ...(!value ? { secret: appText('secret.enterKey') } : {}),
      }, formError: undefined })
      return
    }

    // Clear the only plaintext copy before the request can resolve or fail.
    setErrors(EMPTY_ERRORS)
    setSecretValue('')
    try {
      await setSecret.mutateAsync({
        connectionId,
        secret: value,
        shared: canShare && credentialScope === 'shared',
        ...(fields.length ? { connectionFields: { ...checked.values } } : {}),
      })
      onSaved(connectionId)
      close()
    } catch (caught) {
      const fieldErrors = connectionFieldErrorsFrom(caught, fields, app.displayName)
      const mapped = toFormErrors(caught)
      setErrors(fieldErrors
        ? { fieldErrors, formError: undefined }
        : { fieldErrors: mapped.fieldErrors, formError: mapped.formError ?? appText('secret.saveError') })
    }
  }

  return { setSecret, fields, fieldValues, setFieldValues, secret, setSecretValue, credentialScope, setCredentialScope,
    errors, clearFieldError, close, save }
}

export const AppSecretDialog = (props: AppSecretDialogProps) => {
  const { app, canShare, connectionId } = props
  const { setSecret, fields, fieldValues, setFieldValues, secret, setSecretValue, credentialScope, setCredentialScope,
    errors, clearFieldError, close, save } = useAppSecret(props)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void save(secret)
  }
  /**
   * Opens on the first field rather than on the shell's close cross, which
   * precedes the form in the DOM. Each of these dialogs pinned focus before
   * its form moved to `FormField`; the ref was dropped because the field no
   * longer had a fixed id to target, so the dialog began opening on Close and
   * a person had to tab out of it to start typing.
   */
  const initialFieldRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog
      initialFocusRef={initialFieldRef}
      description={appText('secret.description')}
      dismissDisabled={setSecret.isPending}
      onClose={close}
      open={connectionId !== null}
      title={appText('secret.title')}
    >
      <form className="grid gap-4" onSubmit={submit}>
        <AppConnectionGuide appSlug={app.slug} />
        <ConnectionFieldInputs
          appName={app.displayName}
          errors={errors.fieldErrors}
          fields={fields}
          firstFieldRef={initialFieldRef}
          onChange={(key, value) => {
            setFieldValues((current) => ({ ...current, [key]: value }))
            clearFieldError(key)
          }}
          values={fieldValues}
        />
        {canShare ? (
          <fieldset className="grid gap-1.5">
            <legend className="text-sm font-medium text-[color:var(--tx)]">{appText('secret.audience')}</legend>
            <TabBar
              ariaLabel={appText('secret.chooseAudience')}
              items={[
                { label: appText('secret.personal'), testId: 'app-key-personal', value: 'personal' },
                { label: appText('secret.shared'), testId: 'app-key-shared', value: 'shared' },
              ]}
              onChange={setCredentialScope}
              role="radiogroup"
              size="sm"
              value={credentialScope}
            />
            <p className="text-sm text-[color:var(--tx2)]">
              {credentialScope === 'shared'
                ? appText('secret.sharedHelp')
                : appText('secret.personalHelp')}
            </p>
          </fieldset>
        ) : (
          <p className="text-sm text-[color:var(--tx2)]">
            {appText('secret.personalOnly')}
          </p>
        )}
        <FormField error={errors.fieldErrors.secret} label={appText('secret.keyLabel')}>
          <Input
            autoComplete="new-password"
            onChange={(event) => setSecretValue(event.target.value)}
            type="password"
            value={secret}
            ref={fields.length ? undefined : initialFieldRef}
          />
        </FormField>
        <FormError>{errors.formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={setSecret.isPending} onClick={close} type="button">
            {appText('connect.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={setSecret.isPending} type="submit">
            {setSecret.isPending ? appText('secret.saving') : appText('secret.save')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
