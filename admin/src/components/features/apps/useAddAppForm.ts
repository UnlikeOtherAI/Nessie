import { useState } from 'react'
import { appText } from '../../../i18n/apps'
import type { AppDetailRecord } from '@nessie/schemas'

import { useAddCustomApp } from '../../../facades/apps/connect-hooks'
import { toFormErrors, type FormErrors } from '../../../facades/forms/form-errors'
const EMPTY_ERRORS: FormErrors = { fieldErrors: {}, formError: undefined }

export function useAddAppForm(onAdded: (app: AppDetailRecord) => void, onClose: () => void) {
  const addCustomApp = useAddCustomApp()
  const [errors, setErrors] = useState<FormErrors>(EMPTY_ERRORS)

  const close = () => {
    if (addCustomApp.isPending) return
    setErrors(EMPTY_ERRORS)
    onClose()
  }

  const submit = async (address: string, name: string) => {
    if (addCustomApp.isPending) return
    const url = address.trim()
    if (!url) {
      setErrors({ fieldErrors: { url: appText('custom.enterAddress') }, formError: undefined })
      return
    }

    setErrors(EMPTY_ERRORS)
    try {
      const result = await addCustomApp.mutateAsync({
        name: name.trim() || undefined,
        url,
      })
      close()
      onAdded(result.app)
    } catch (caught) {
      const mapped = toFormErrors(caught)
      setErrors({
        fieldErrors: mapped.fieldErrors,
        formError: mapped.formError ?? appText('custom.addError'),
      })
    }
  }

  return { addCustomApp, close, submit, errors }
}
