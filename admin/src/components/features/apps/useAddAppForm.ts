import { useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { appText } from '../../../i18n/apps'
import type { AppDetailRecord } from '@nessie/schemas'

import { useAddCustomApp } from '../../../facades/apps/connect-hooks'
import { EMPTY_FORM_ERRORS, toFormErrors } from '../../../facades/forms/form-errors'

export function useAddAppForm(onAdded: (app: AppDetailRecord) => void, onClose: () => void) {
  const addCustomApp = useAddCustomApp()
  const [errors, setErrors] = useState(EMPTY_FORM_ERRORS)

  const edit = (field: 'url' | 'name') => {
    if (!errors.fieldErrors[field] && !errors.formError) return
    const fieldErrors = { ...errors.fieldErrors }
    delete fieldErrors[field]
    setErrors({ fieldErrors, formError: undefined })
  }

  const close = () => {
    if (addCustomApp.isPending) return
    setErrors(EMPTY_FORM_ERRORS)
    onClose()
  }

  const submit = async (address: string, name: string) => {
    if (addCustomApp.isPending) return
    const url = address.trim()
    if (!url) {
      setErrors({ fieldErrors: { url: appText('custom.enterAddress') }, formError: undefined })
      return
    }

    setErrors(EMPTY_FORM_ERRORS)
    try {
      const result = await addCustomApp.mutateAsync({
        name: name.trim() || undefined,
        url,
      })
      close()
      onAdded(result.app)
    } catch (caught) {
      const { fieldErrors, formError } = toFormErrors(caught)
      // A malformed URL fails payload validation. A rejected endpoint fails discovery.
      if (fieldErrors.url || (caught instanceof ApiClientError && caught.code === 'SERVER_INVALID')) {
        fieldErrors.url = appText('custom.invalidAddress')
      }
      setErrors({
        fieldErrors,
        formError: fieldErrors.url || fieldErrors.name ? undefined : formError ?? appText('custom.addError'),
      })
    }
  }

  return { addCustomApp, close, edit, submit, errors }
}
