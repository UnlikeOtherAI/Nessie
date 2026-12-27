import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import type { CodeExcerpt } from '../../../lib/deep-test-model'

type CodeExcerptViewProps = {
  /** The reviewed commit the excerpt was compared with; absent for a suggested fix. */
  commit?: string
  excerpt: CodeExcerpt
}

/**
 * A few lines of the reviewed code, numbered as in the file, with the lines a
 * finding is about marked. Under it: whether DeepTest compared the excerpt
 * with the repository at the reviewed commit, which is what makes it evidence
 * rather than a quotation.
 */
export const CodeExcerptView = ({ commit, excerpt }: CodeExcerptViewProps) => {
  const { t } = useTranslation('deepTest')
  const [from, to] = excerpt.highlight ?? [0, -1]
  const last = excerpt.startLine + excerpt.lines.length - 1
  return (
    <figure className="grid min-w-0 gap-1.5" data-testid="deep-test-code-excerpt">
      <div className="min-w-0 overflow-hidden rounded-lg border border-[color:var(--sep)]">
        <div className="flex items-center gap-2 border-b border-[color:var(--sep)] bg-[color:var(--overlay-weak)] px-3 py-2">
          <Icon className="text-[color:var(--tx3)]" name="fileCode" size="sm" />
          <span className="min-w-0 truncate font-mono text-xs text-[color:var(--tx)]">{excerpt.path}</span>
          <span className="ml-auto shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">
            {t('finding.lines', { from: excerpt.startLine, to: last })}
          </span>
        </div>
        <div className="overflow-x-auto">
          <pre className="m-0 min-w-max py-2 font-mono text-xs leading-5 text-[color:var(--tx)]">
            {excerpt.lines.map((line, index) => {
              const number = excerpt.startLine + index
              const marked = number >= from && number <= to
              return (
                <span className={`flex ${marked ? 'bg-[color:var(--warning-soft)]' : ''}`} data-marked={marked || undefined}
                  key={number}>
                  <span aria-hidden className={`w-12 shrink-0 select-none border-r pr-2 text-right tabular-nums ${marked
                    ? 'border-[color:var(--warning)] text-[color:var(--warning-text)]'
                    : 'border-[color:var(--sep)] text-[color:var(--tx3)]'}`}>
                    {number}
                  </span>
                  <span className="whitespace-pre px-3">{line || ' '}</span>
                </span>
              )
            })}
          </pre>
        </div>
      </div>
      {commit ? (
        <figcaption className={`flex items-center gap-1.5 text-xs ${excerpt.verified
          ? 'text-[color:var(--success-text)]' : 'text-[color:var(--tx3)]'}`}>
          <Icon name={excerpt.verified ? 'circleCheck' : 'circleAlert'} size="sm" />
          {t(excerpt.verified ? 'finding.evidenceVerified' : 'finding.evidenceUnverified', { commit })}
        </figcaption>
      ) : null}
    </figure>
  )
}
