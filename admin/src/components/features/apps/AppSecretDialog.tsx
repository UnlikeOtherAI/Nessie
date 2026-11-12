import { AppSecretForm } from './AppSecretForm'
import { useRef, useState } from 'react'

import { useSetAppConnectionSecret } from '../../../facades/apps/connect-hooks'
import { toFormErrors, type FormErrors } from '../../../facades/forms/form-errors'
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { appText } from '../../../i18n/apps'

type AppSecretDialogProps = {
  canShare: boolean
  connectionId: string | null
  onClose: () => void
  onSaved: () => void
}

const EMPTY_ERRORS: FormErrors = { fieldErrors: {}, formError: undefined }

/** Collects a pending app connection's key without exposing it after submit. */
export const AppSecretDialog = ({ canShare, connectionId, onClose, onSaved }: AppSecretDialogProps) => {
  const setSecret = useSetAppConnectionSecret()
  const initialFieldRef = useRef<HTMLInputElement>(null)
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): this strip is a field of a form inside a modal, not a section of
  // a screen. Its value is answered once and submitted, so putting it in the
  // URL would outlive the dialog, survive its cancellation and collide with
  // the tab of whatever page the dialog was opened from.
  const [credentialScope, setCredentialScope] = useState<'personal' | 'shared'>('personal')
  const [errors, setErrors] = useState<FormErrors>(EMPTY_ERRORS)

  const close = () => {
    if (setSecret.isPending) return
    setErrors(EMPTY_ERRORS)
    setCredentialScope('personal')
    onClose()
  }

  const submit = async (value: string) => {
    if (!connectionId || !value) {
      setErrors({ fieldErrors: { secret: appText('secret.enterKey') }, formError: undefined })
      return
    }

    // Clear the only plaintext copy before the request can resolve or fail.
    setErrors(EMPTY_ERRORS)
    try {
      await setSecret.mutateAsync({
        connectionId,
        secret: value,
        shared: credentialScope === 'shared',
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

  return (
    <Dialog
      initialFocusRef={initialFieldRef}
      description={appText('secret.description')}
      dismissDisabled={setSecret.isPending}
      onClose={close}
      open={connectionId !== null}
      title={appText('secret.title')}
    >
      <AppSecretForm inputRef={initialFieldRef} serverError={errors.fieldErrors.secret}
        key={connectionId} pending={setSecret.isPending} onSubmit={submit} onCancel={close}>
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
        <FormError>{errors.formError}</FormError>
      </AppSecretForm>
    </Dialog>
  )
}
