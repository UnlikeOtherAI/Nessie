/**
 * Double paperplane mark for "Send all" in the Outbox top bar.
 * Uses the same 24×24 stroke grid as Lucide icons.
 */
export const OutboxDoublePaperplaneIcon = ({ className = 'h-4 w-4' }: { className?: string }) => (
  <svg
    aria-hidden="true"
    className={className}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.9"
    viewBox="0 0 24 24"
  >
    <path d="M21 3 10.5 13.5" />
    <path d="M21 3 14.5 21l-4-7.5L3 9.5 21 3Z" />
    <path d="M16.5 2 8.5 7.2" opacity="0.65" />
    <path d="M18.5 14.5 16.2 21" opacity="0.65" />
  </svg>
)
