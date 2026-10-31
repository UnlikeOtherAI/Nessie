import type { PresentedAgentCardBlock } from '@nessie/schemas'
import type { ReactNode } from 'react'

/** Shared text, fields and chips; product cards render text without account-backed media. */
export const AgentCardSummaryBlock = ({ block, renderText }: {
  block: Extract<PresentedAgentCardBlock, { type: 'text' | 'fields' | 'chips' }>
  renderText?: (markdown: string) => ReactNode
}) => {
  if (block.type === 'text') {
    return renderText ? renderText(block.markdown)
      : <p className="agent-card-text whitespace-pre-wrap">{block.markdown}</p>
  }
  if (block.type === 'fields') {
    return <dl className="agent-card-fields">
      {block.items.map((item) => <div className="contents" key={item.label}>
        <dt>{item.label}</dt><dd>{item.value}</dd>
      </div>)}
    </dl>
  }
  return <div className="agent-card-chips">
    {block.label ? <span className="agent-card-chips-label">{block.label}</span> : null}
    <ul>{block.items.map((item) => <li key={item}>{item}</li>)}</ul>
  </div>
}
