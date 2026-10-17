import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterSignup, NewsletterSignupForm } from '@nessie/schemas'

import { useDeleteSignup, useDeleteSignupForm } from '../../../../../facades/comms-newsletter/signup-hooks'
import { ConfirmDialog } from '../../../../shared/ConfirmDialog'
import { Notice } from '../../../../primitives/Notice'
import { useNewsletterRefusal } from '../newsletter-errors'

/** Delete a form: the snippet on the site and the shared link stop working; people already on the list stay. */
export const DeleteSignupFormDialog = ({ form, onClose, onDeleted }: {
  form: Pick<NewsletterSignupForm, 'id' | 'name'> | null
  onClose: () => void
  onDeleted: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const remove = useDeleteSignupForm()
  const [error, setError] = useState('')
  return (
    <ConfirmDialog
      body={(
        <>
          <p>{t('forms.delete.body')}</p>
          {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
        </>
      )}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      destructive
      onCancel={() => { setError(''); onClose() }}
      onConfirm={() => {
        if (!form) return
        setError('')
        remove.mutateAsync(form.id).then(onDeleted)
          .catch((failure: unknown) => setError(refusal(failure, t('forms.delete.failed'))))
      }}
      open={form !== null}
      pending={remove.isPending}
      title={t('forms.delete.title', { name: form?.name ?? '' })}
    />
  )
}

/** Remove one signup: the row goes; a person already on the list stays on it. */
export const RemoveSignupDialog = ({ formId, onClose, signup }: {
  formId: string
  onClose: () => void
  signup: Pick<NewsletterSignup, 'email' | 'id' | 'state'> | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const remove = useDeleteSignup()
  const [error, setError] = useState('')
  return (
    <ConfirmDialog
      body={(
        <>
          <p>{t(signup?.state === 'added' ? 'forms.remove.bodyAdded' : 'forms.remove.body')}</p>
          {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
        </>
      )}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('forms.remove.confirm')}
      destructive
      onCancel={() => { setError(''); onClose() }}
      onConfirm={() => {
        if (!signup) return
        setError('')
        remove.mutateAsync({ formId, signupId: signup.id }).then(onClose)
          .catch((failure: unknown) => setError(refusal(failure, t('forms.remove.failed'))))
      }}
      open={signup !== null}
      pending={remove.isPending}
      title={t('forms.remove.title', { email: signup?.email ?? '' })}
    />
  )
}
