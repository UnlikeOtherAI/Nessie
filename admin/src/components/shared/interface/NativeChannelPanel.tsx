import { useRef } from 'react'
import { useLocation } from 'react-router-dom'
import type { ChannelPanelProps } from '../../primitives/ChannelPanelHost'
import type { ChannelPanel } from '../../../lib/interface/catalogue.generated'
import { useNativeCatalogue, type ReadCatalogue } from './useNativeCatalogue'

export function NativeChannelPanel({ id, label, actions, children, className, layout = 'rows' }: ChannelPanelProps) {
  const root = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const read = useRef<ReadCatalogue>(() => null)
  read.current = (element, content) => {
    if (!actions.length) return null
    const controls = actions.map(action => {
      const { id, role, label, detail, disabled, selected, artwork, symbol, trend, trendLabel } = action
      return { id, role, label, detail, disabled, selected, artwork, symbol, trend, trendLabel }
    })
    const tokens = getComputedStyle(element)
    const button = layout === 'action' ? content.querySelector('button') : null
    const style = button && getComputedStyle(button)
    const model: ChannelPanel = {
      id, label, layout, controls,
      ink: style?.color ?? tokens.getPropertyValue('--tx').trim(),
      secondaryInk: tokens.getPropertyValue('--tx3').trim(), accent: tokens.getPropertyValue('--accent').trim(),
      fill: style?.backgroundColor,
    }
    return { model, activate: key => {
      const action = actions.find(item => item.id === key)
      if (action && !action.disabled) action.activate?.()
    } }
  }
  const enabled = (layout === 'picker' || location.pathname.startsWith('/channels/'))
    && (location.state as { interfaceChatPresenter?: string } | null)?.interfaceChatPresenter !== 'web'
  useNativeCatalogue(root, content, 'panel', enabled, location.key, read)
  if (!enabled) return children
  return <div className={className} ref={root} style={id === 'switch' ? { minHeight: 52 } : layout === 'picker' ? { minHeight: 36 } : undefined}>
    <div className="[&[inert]]:opacity-0" ref={content}>{children}</div>
  </div>
}
