import type { ReactNode } from 'react'
import { PageBody } from './PageBody'
import { QueryState, type QueryStateProps } from './QueryState'
import { ScreenHeader, type ScreenHeaderProps } from './ScreenHeader'

export type DetailPageShellProps<TData> = {
  bodyClassName?: string
  children: (data: TData) => ReactNode
  emptyLabel?: string
  errorLabel: string
  footer?: ReactNode
  header: ScreenHeaderProps
  loadingLabel: string
  loadingVariant?: QueryStateProps['loadingVariant']
  query: QueryStateProps['query'] & { data?: TData }
}

/**
 * Standard detail-page scaffold pairing {@link ScreenHeader} (kept visible
 * during loading and error so mobile Back stays reachable) with {@link PageBody}
 * and {@link QueryState}.
 */
export const DetailPageShell = <TData,>({
  bodyClassName,
  children,
  emptyLabel,
  errorLabel,
  footer,
  header,
  loadingLabel,
  loadingVariant = 'detail',
  query,
}: DetailPageShellProps<TData>) => (
  <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader {...header} />
    <PageBody className={bodyClassName}>
      <QueryState
        emptyLabel={emptyLabel}
        errorLabel={errorLabel}
        isEmpty={!query.isLoading && !query.isError && !query.data}
        loadingLabel={loadingLabel}
        loadingVariant={loadingVariant}
        query={query}
      >
        {() => (query.data ? children(query.data) : null)}
      </QueryState>
    </PageBody>
    {footer}
  </div>
)
