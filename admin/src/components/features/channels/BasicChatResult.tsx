import type { ReactNode } from 'react'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Pill, type PillTone } from '../../primitives/Pill'
import type { ResultSurface } from './integration-result-surface'

function ChannelButton({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  const open = useOpenRoute()
  return <button type="button" className={className} onClick={() => void open(href)}>{children}</button>
}

export function BasicChatResult({ surface, statusTone }: { surface: ResultSurface; statusTone?: PillTone }) {
  const { components, dataModel } = surface.createSurface
  const nodes = new Map(components.map(node => [node.id, node]))
  function render(id: string): ReactNode {
    const node = nodes.get(id)!
    switch (node.component) {
      case 'Column': return <div className="grid min-w-0 gap-2" key={id}>{node.children.map(render)}</div>
      case 'Row': return <div className="flex flex-wrap items-baseline gap-2" key={id}>{node.children.map(render)}</div>
      case 'Card': return <section className="chat-card" key={id}>{render(node.child)}</section>
      case 'Divider': return <div role="separator" aria-orientation={node.axis ?? 'horizontal'} key={id}
        className={node.axis === 'vertical' ? 'self-stretch border-l' : 'border-t'} />
      case 'Text': {
        const value = typeof node.text === 'string' ? node.text : dataModel?.[node.text['@path'].slice(1)]
        if (statusTone && id === 'status') return <Pill key={id} radius="chip" size="sm" tone={statusTone}
          uppercase={false}>{value}</Pill>
        return <span key={id} className={node.variant === 'caption' ? 'break-words text-xs' : 'break-words text-sm'}>{value}</span>
      }
      case 'Button': {
        const className = node.variant === 'primary'
          ? 'rounded-md bg-[var(--accent)] px-3 py-2 font-semibold text-[var(--on-accent)]'
          : 'rounded-md border border-[var(--sep)] px-3 py-2 font-semibold text-[var(--tx2)]'
        return 'event' in node.action
          ? <ChannelButton key={id} className={className} href={node.action.event.context.path}>
            {render(node.child)}
          </ChannelButton>
          : <a key={id} className={className} href={node.action.functionCall.args.url} rel="noopener noreferrer" target="_blank">
            {render(node.child)}
          </a>
      }
    }
  }
  return <>{render('root')}</>
}
