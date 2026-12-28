import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'

import { QueryState, type QueryStateProps } from '../../shared/QueryState'

/** Retry a failed read in place. Keep the missing-template message for a confirmed 404. */
export const TemplateReadState = ({ query, list = false }: {
  query: QueryStateProps['query'] & { error: unknown }
  list?: boolean
}) => {
  const { t } = useTranslation('agentStore')
  if (!list && query.error instanceof ApiClientError && query.error.status === 404) {
    return <p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid="template-missing">
      {t('templates.notFound')}
    </p>
  }
  return <QueryState errorLabel={t('templates.loadError')} loadingLabel={t('store.loading')}
    loadingVariant={list ? 'list' : 'detail'} query={query}>{() => null}</QueryState>
}
