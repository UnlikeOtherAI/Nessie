import type { DiffLine } from '../../lib/line-diff'

const LINE_CLASS: Record<DiffLine['kind'], string> = {
  added: 'bg-[color:var(--success-soft)] text-[color:var(--tx)]',
  removed: 'bg-[color:var(--danger-soft)] text-[color:var(--tx2)] line-through',
  same: 'text-[color:var(--tx2)]',
}
const LINE_SIGN: Record<DiffLine['kind'], string> = { added: '+', removed: '−', same: ' ' }

export const LineDiffView = ({ lines, tall = false }: { lines: readonly DiffLine[]; tall?: boolean }) => (
  <pre className={[
    tall ? 'max-h-[28rem]' : 'max-h-[24rem]',
    'overflow-auto rounded-[var(--radius-md)] border border-[color:var(--sep)]',
    'bg-[color:var(--overlay-weak)] py-2 font-mono text-[12px] leading-5',
  ].join(' ')} tabIndex={0}>
    {lines.map((line, index) => (
      <span className={`block whitespace-pre-wrap break-words px-3 ${LINE_CLASS[line.kind]}`}
        data-diff={line.kind} key={`${index}-${line.kind}`}>
        <span aria-hidden="true" className="mr-2 select-none text-[color:var(--tx3)]">{LINE_SIGN[line.kind]}</span>
        {line.text}
      </span>
    ))}
  </pre>
)
