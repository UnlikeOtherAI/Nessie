/** Things to say to an agent that has not been asked anything yet: one press sends it. */
export const ConversationStarters = ({ label, onSelect, starters }: {
  label: string
  onSelect: (message: string) => void
  /** `message` where what is sent says more than the button does. */
  starters: readonly { label: string; message?: string }[]
}) => (
  <div className="flex flex-col gap-2">
    <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tx3)]">{label}</span>
    <div className="flex flex-wrap gap-2">
      {starters.map((starter) => (
        <button
          className={[
            'rounded-full border border-[var(--sep)] bg-[var(--overlay-weak)]',
            'px-3 py-1.5 text-left text-sm text-[var(--tx)]',
            'transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
          ].join(' ')}
          key={starter.label}
          onClick={() => onSelect(starter.message ?? starter.label)}
          title={starter.message}
          type="button"
        >
          {starter.label}
        </button>
      ))}
    </div>
  </div>
)
