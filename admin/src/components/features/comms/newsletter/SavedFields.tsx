import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

import {
  SavedSelect as SharedSavedSelect,
  SavedTextField as SharedSavedTextField,
} from '../../../shared/SavedFields'
import { useNewsletterRefusal } from './newsletter-errors'

export const SavedTextField = (props: Omit<ComponentProps<typeof SharedSavedTextField>, 'formatError'>) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  return <SharedSavedTextField {...props} formatError={(cause) => refusal(cause, t('errors.notSaved'))} />
}

export const SavedSelect = (props: Omit<ComponentProps<typeof SharedSavedSelect>, 'formatError'>) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  return <SharedSavedSelect {...props} formatError={(cause) => refusal(cause, t('errors.notSaved'))} />
}
