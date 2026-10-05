import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { diffChanged, lineDiff, type DiffLine } from './line-diff'

const LINE_CLASS: Record<DiffLine['kind'], string> = {
  added: 'bg-[color:var(--success-soft)] text-[color:var(--tx)]',
  removed: 'bg-[color:var(--danger-soft)] text-[color:var(--tx2)] line-through',
  same: 'text-[color:var(--tx2)]',
}

const LINE_SIGN: Record<DiffLine['kind'], string> = { added: '+', removed: '−', same: ' ' }

/**
 * What the preparation changed: the original beside the text that will be
 * published, line by line. Only the publisher ever sees the original.
 */
export const PublishDiff = ({ prepared, source }: { prepared: string; source: string }) => {
  const { t } = useTranslation('agentStore')
  const lines = useMemo(() => lineDiff(source, prepared), [source, prepared])

  return (
    <div className="grid gap-2" data-testid="publish-diff">
      <p className="text-xs text-[color:var(--tx3)]">{t('publish.onlyYou')}</p>
      {diffChanged(lines) ? (
        <pre
          className={[
            'max-h-[28rem] overflow-auto rounded-[var(--radius-md)] border border-[color:var(--sep)]',
            'bg-[color:var(--overlay-weak)] py-2 font-mono text-[12px] leading-5',
          ].join(' ')}
          tabIndex={0}
        >
          {lines.map((line, index) => (
            <span
              className={`block whitespace-pre-wrap break-words px-3 ${LINE_CLASS[line.kind]}`}
              data-diff={line.kind}
              key={`${index}-${line.kind}`}
            >
              <span aria-hidden="true" className="mr-2 select-none text-[color:var(--tx3)]">
                {LINE_SIGN[line.kind]}
              </span>
              {line.text}
            </span>
          ))}
        </pre>
      ) : (
        <p className="text-sm text-[color:var(--tx3)]" data-testid="publish-diff-unchanged">{t('publish.noChanges')}</p>
      )}
    </div>
  )
}
