import type { SentencePart } from '../sentence'

/** A sentence built from the query, with its lead (or its answer) strong. */
export const ReadBack = ({ parts, testId }: { parts: readonly SentencePart[]; testId: string }) => (
  <p className="text-sm text-[color:var(--tx2)]" data-testid={testId}>
    {parts.map((part, index) => part.strong
      ? <strong className="font-semibold text-[color:var(--tx)]" key={index}>{part.text}</strong>
      : <span key={index}>{part.text}</span>)}
  </p>
)
