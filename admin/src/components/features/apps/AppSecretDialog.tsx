import { useRef, useState, type FormEvent } from 'react'
import { OdooConnectionConfigSchema } from '@nessie/schemas'

import { useSetAppConnectionSecret } from '../../../facades/apps/connect-hooks'
import { toFormErrors, type FormErrors } from '../../../facades/forms/form-errors'
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { FormActions, FormError } from '../../shared/FormActions'
import { AppConnectionGuide } from './AppConnectionGuide'
import { appText } from '../../../i18n/apps'

type AppSecretDialogProps = {
  appSlug?: string | null
  canShare: boolean
  connectionId: string | null
  onClose: () => void
  onSaved: () => void
}

const EMPTY_ERRORS: FormErrors = { fieldErrors: {}, formError: undefined }

/** Collects a pending app connection's key without exposing it after submit. */
export const AppSecretDialog = ({ appSlug, canShare, connectionId, onClose, onSaved }: AppSecretDialogProps) => {
  const setSecret = useSetAppConnectionSecret()
  const odoo = appSlug === 'odoo'
  const [baseUrl, setBaseUrl] = useState('')
  const [database, setDatabase] = useState('')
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
    setBaseUrl('')
    setDatabase('')
    setCredentialScope('personal')
    onClose()
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = secret.trim()
    if (!connectionId || !value) {
      setErrors({ fieldErrors: { secret: appText('secret.enterKey') }, formError: undefined })
      return
    }

    const configuration = odoo ? OdooConnectionConfigSchema.safeParse({
      baseUrl: baseUrl.trim(), ...(database.trim() ? { database: database.trim() } : {}),
    }) : null
    if (configuration && !configuration.success) {
      const databaseError = configuration.error.issues.some((issue) => issue.path[0] === 'database')
      setErrors({ fieldErrors: databaseError
        ? { database: appText('odoo.invalidDatabase') }
        : { baseUrl: appText('odoo.invalidUrl') }, formError: undefined })
      return
    }

    // Clear the only plaintext copy before the request can resolve or fail.
    setErrors(EMPTY_ERRORS)
    setSecretValue('')
    try {
      await setSecret.mutateAsync({
        connectionId,
        secret: value,
        shared: credentialScope === 'shared',
        ...(configuration?.success ? { odoo: configuration.data } : {}),
      })
      onSaved()
      close()
    } catch (caught) {
      const mapped = toFormErrors(caught)
      setErrors({
        fieldErrors: mapped.fieldErrors,
        formError: mapped.formError ?? appText('secret.saveError'),
      })
    }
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
        {odoo ? (
          <>
            <AppConnectionGuide appSlug={appSlug} />
            <FormField error={errors.fieldErrors.baseUrl} label={appText('odoo.urlLabel')}>
              <Input autoComplete="url"
                onChange={(event) => { setBaseUrl(event.target.value); clearFieldError('baseUrl') }}
                placeholder="https://example.odoo.com" required type="url" value={baseUrl} ref={initialFieldRef} />
            </FormField>
            <FormField error={errors.fieldErrors.database} label={appText('odoo.databaseLabel')}>
              <Input autoComplete="off" maxLength={200}
                onChange={(event) => { setDatabase(event.target.value); clearFieldError('database') }}
                value={database} />
            </FormField>
          </>
        ) : null}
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
            ref={odoo ? undefined : initialFieldRef}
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
