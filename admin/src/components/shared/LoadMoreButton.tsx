import type { ReactNode } from 'react'

type NextPage = {
  hasNextPage?: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => unknown
}

export const LoadMoreButton = ({ query, children, className = 'admin-button admin-button-secondary', disabled }: {
  query: NextPage
  children: ReactNode
  className?: string
  disabled?: boolean
}) => query.hasNextPage ? (
  <button className={className} disabled={disabled || query.isFetchingNextPage}
    onClick={() => void query.fetchNextPage()} type="button">
    {children}
  </button>
) : null
