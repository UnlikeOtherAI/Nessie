/**
 * Tables' mark: a grid of three columns and three rows under a header band —
 * the shape of the thing it names. Drawn on the screens' title rows, the Docs
 * row that opens the list, and a conversation's table card.
 */
export const TablesIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} data-icon="spreadsheet" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
    <rect height="16" rx="2" width="18" x="3" y="4" />
    <path d="M3 9h18M3 13.5h18M3 17.5h18M9 9v11M15 9v11" strokeLinecap="round" />
    <path d="M3 6.5h18" strokeWidth="3.2" />
  </svg>
)

/** The mark at a screen's title row. */
export const TablesMark = () => (
  <span className="flex h-8 w-8 shrink-0 items-center justify-center text-[color:var(--tx2)]">
    <TablesIcon className="h-5 w-5" />
  </span>
)
