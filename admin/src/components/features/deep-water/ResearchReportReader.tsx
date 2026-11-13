import { Children, cloneElement, isValidElement, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useTranslation } from 'react-i18next'
import { useViewport } from '../../../hooks/useViewport'
import { citationNumbers, reportReferences, researchWebUrl } from '../../../lib/research-report'
import { Sheet } from '../../overlays/Sheet'
import { ExpandableTable } from '../../shared/ExpandableTable'
import { MarkdownCode, MarkdownCodeBlock } from '../../shared/MarkdownCode'

type Passage = { id: number; numbers: number[] }
const opaqueTags = ['code', 'pre', 'a', 'p', 'li', 'td', 'th', 'ul', 'ol', 'table']

type InlineElement = ReactElement<{ children?: ReactNode; node?: { tagName?: string } }>

const proseText = (children: ReactNode): string => Children.toArray(children).map((child) => {
  if (typeof child === 'string') return child
  if (!isValidElement(child)) return ''
  const element = child as InlineElement
  if (opaqueTags.includes(element.props.node?.tagName ?? String(element.type))) return ''
  return proseText(element.props.children)
}).join('')

/** DeepWater's paragraph/source interaction, using Nessie's shared overlay and Markdown primitives. */
export const ResearchReportReader = ({ markdown }: { markdown: string }) => {
  const { t } = useTranslation('deepWater')
  const { atLeast } = useViewport()
  const references = useMemo(() => reportReferences(markdown), [markdown])
  const [hovered, setHovered] = useState<Passage | null>(null)
  const [pinned, setPinned] = useState<Passage | null>(null)
  const active = pinned ?? hovered
  const showAll = () => setPinned({ id: -1, numbers: [...references.keys()] })
  const clear = () => { setPinned(null); setHovered(null) }

  const components = useMemo<Components>(() => {
    const decorate = (children: ReactNode, passage: Passage): ReactNode => Children.map(children, (child) => {
      if (typeof child === 'string') {
        const result: ReactNode[] = []
        let end = 0
        for (const match of child.matchAll(/\[(#?\d+(?:\s*[,;]\s*#?\d+)*)\]/g)) {
          result.push(child.slice(end, match.index))
          const numbers = citationNumbers(match[0])
          if (!numbers.length) result.push(match[0])
          for (const number of numbers) {
            result.push(<sup key={`${match.index}-${number}`}>
              <button
                aria-label={t('reader.sourceNumber', { number })}
                className="admin-report-citation mx-0.5 inline-flex items-center justify-center rounded text-[color:var(--accent)] underline"
                data-source-number={number}
                onClick={(event) => { event.stopPropagation(); setPinned({ ...passage, numbers: [number] }) }}
                type="button"
              >{number}</button>
            </sup>)
          }
          end = match.index + match[0].length
        }
        result.push(child.slice(end))
        return result
      }
      if (!isValidElement(child)) return child
      const element = child as InlineElement
      if (opaqueTags.includes(element.props.node?.tagName ?? String(element.type))) return child
      return cloneElement(element, undefined, decorate(element.props.children, passage))
    })
    const paragraph = (Tag: 'p' | 'li' | 'td' | 'th') => (
      { children, node }: { children?: ReactNode } & ExtraProps,
    ) => {
      const passage = { id: node?.position?.start.offset ?? 0, numbers: citationNumbers(proseText(children)) }
      if (!passage.numbers.length) return <Tag>{children}</Tag>
      return <Tag
        className="hover:bg-[color:var(--hover)]"
        data-report-passage={passage.id}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('a, button')) return
          event.stopPropagation()
          setPinned((current) => current?.id === passage.id ? null : passage)
        }}
        onMouseEnter={() => setHovered(passage)}
      >{decorate(children, passage)}</Tag>
    }
    return {
      p: paragraph('p'), li: paragraph('li'), td: paragraph('td'), th: paragraph('th'),
      pre: MarkdownCodeBlock, code: MarkdownCode,
      a: ({ children, href }) => {
        const url = researchWebUrl(href)
        return url ? <a href={url} rel="noopener noreferrer" target="_blank">{children}</a> : <span>{children}</span>
      },
      // Reports may contain untrusted external image URLs; reading never fetches a beacon.
      img: ({ alt }) => <span>{alt}</span>,
      table: ({ children }) => <ExpandableTable expandable label={t('reader.table')}>
        <table>{children}</table>
      </ExpandableTable>,
    }
  }, [t])

  const sources = <div className="space-y-4" data-testid="report-sources">
    {pinned ? <button className="min-h-11 text-sm text-[color:var(--accent)]" onClick={clear} type="button">
      {t('reader.unpin')}
    </button> : null}
    {!active ? <p className="text-sm text-[color:var(--tx3)]">{t('reader.hint')}</p> : null}
    {(active?.numbers ?? [...references.keys()]).map((number) => {
      const reference = references.get(number)
      return <div className="border-b border-[color:var(--sep)] pb-4" key={number}>
        <p className="break-words text-sm font-semibold" dir="auto">[{number}] {reference?.title ?? t('reader.unavailable')}</p>
        {reference ? <a
          className="mt-2 block min-h-11 break-all text-sm text-[color:var(--accent)] underline"
          href={reference.url} rel="noopener noreferrer" target="_blank"
        >{reference.url}</a> : null}
      </div>
    })}
  </div>

  return <div data-testid="research-report-reader">
    {references.size > 0 ? <button
      className="admin-button admin-button-secondary mb-3 min-h-11!"
      onClick={showAll} type="button"
    >{t('reader.sources')} ({references.size})</button> : null}
    <p className="mb-4 text-sm text-[color:var(--tx3)] lg:hidden">{t('reader.tapHint')}</p>
    <div className="flex items-start gap-8">
      <div className="admin-message-markdown min-w-0 flex-1 break-words" dir="auto">
        <Markdown components={components} remarkPlugins={[remarkGfm]} skipHtml>{markdown}</Markdown>
      </div>
      {atLeast.lg ? <aside
        aria-label={t('reader.sources')}
        className="sticky top-4 max-h-[70vh] w-64 shrink-0 overflow-y-auto border-l border-[color:var(--sep)] pl-5"
      >
        <h2 className="mb-4 text-base font-semibold">{t('reader.sources')}</h2>
        {sources}
      </aside> : null}
    </div>
    <Sheet title={t('reader.sources')} onClose={clear} open={!atLeast.lg && pinned !== null} side="bottom" size="md">
      <div className="max-h-[70dvh] overflow-y-auto bg-[color:var(--main)] p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">{t('reader.sources')}</h2>
          <button className="min-h-11 px-3" onClick={clear} type="button">{t('reader.close')}</button>
        </div>
        {sources}
      </div>
    </Sheet>
  </div>
}
