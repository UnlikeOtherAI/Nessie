import { useTranslation } from 'react-i18next'
import type { CommsContactList, NewsletterSignupForm } from '@nessie/schemas'

import { EmptyState } from '../../../../shared/EmptyState'
import { QueryState } from '../../../../shared/QueryState'
import { SignupFormsTable } from './SignupFormsTable'
import { sortForms } from './signup-model'

type FormsQuery = {
  data: NewsletterSignupForm[] | undefined
  isError: boolean
  isLoading: boolean
  refetch: () => Promise<unknown>
}

/**
 * Newsletter › Signup forms: the team's forms, or for a team with none yet
 * what a form is and the one button that makes the first.
 */
export const SignupFormsTab = ({ forms, lists, onCreate, onDelete, onOpen }: {
  forms: FormsQuery
  lists: readonly CommsContactList[]
  onCreate: () => void
  onDelete: (id: string) => void
  onOpen: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const loaded = forms.data !== undefined
  const rows = sortForms(forms.data ?? [])
  if (!loaded && !forms.isError) {
    // Rows arriving, in the table's own frame: the page does not yet know whether there is anything to list.
    return <SignupFormsTable forms={[]} lists={lists} loading onDelete={onDelete} onOpen={onOpen} />
  }
  return (
    <QueryState errorLabel={t('forms.loadFailed')} loadingLabel={t('forms.loading')} query={forms}>
      {() => rows.length === 0 ? (
        <EmptyState
          action={(
            <button className="admin-button admin-button-primary admin-button-compact" onClick={onCreate} type="button">
              {t('forms.newForm')}
            </button>
          )}
          title={t('forms.firstTime.title')}
        >
          {t('forms.firstTime.body')}
        </EmptyState>
      ) : (
        <SignupFormsTable forms={rows} lists={lists} onDelete={onDelete} onOpen={onOpen} />
      )}
    </QueryState>
  )
}
