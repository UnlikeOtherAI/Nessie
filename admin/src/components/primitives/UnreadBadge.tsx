type UnreadBadgeProps = {
  /**
   * A quieter badge in the surface's own text colours, for a count that must
   * stay findable without calling out — the alerts bell in focus mode.
   */
  muted?: boolean
  value: number
}

export const UnreadBadge = ({ muted = false, value }: UnreadBadgeProps) =>
  value > 0 ? (
    <span
      className={[
        'inline-flex min-w-6 items-center justify-center rounded-full',
        'px-2 py-1 text-[10px] font-semibold',
        muted
          ? 'bg-[color:var(--overlay)] text-[color:var(--tx2)]'
          : 'bg-[color:var(--accent)] text-[color:var(--on-accent)]',
      ].join(' ')}
    >
      {value}
    </span>
  ) : null
