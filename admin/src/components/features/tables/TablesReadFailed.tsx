import { useTranslation } from 'react-i18next'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { tableRefusalMessage } from './refusals'

/** A failed read must never retry the last create or restore operation. */
export const TablesReadFailed = ({ query, label, onRetry }: {
  query: { error: unknown; isFetching: boolean; refetch: () => unknown }
  label?: string
  onRetry?: () => void
}) => {
  const { t: common } = useTranslation('common')
  return (
    <Notice className="flex flex-wrap items-center justify-between gap-2" role="alert" tone="danger">
      <span>{label ? <strong>{label} </strong> : null}{tableRefusalMessage(query.error)}</span>
      <Button aria-busy={query.isFetching} disabled={query.isFetching}
        onClick={onRetry ?? (() => void query.refetch())}>{common('retry')}</Button>
    </Notice>
  )
}
