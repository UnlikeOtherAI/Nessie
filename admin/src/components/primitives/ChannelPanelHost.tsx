import { createContext, useContext, type ComponentType, type ReactNode } from 'react'
import type { ChannelControl, ChannelPanelLayout } from '../../lib/interface/catalogue.generated'

export type ChannelPanelAction = ChannelControl & { activate?: () => void }

/** The visible page owns validation, mutations and navigation on both platforms. */
export type ChannelPanelProps = {
  id: string
  label: string
  actions: readonly ChannelPanelAction[]
  layout?: ChannelPanelLayout
  children: ReactNode
  className?: string
}
export const ChannelPresentation = createContext<ComponentType<ChannelPanelProps> | null>(null)
export const useChannelPresentation = () => useContext(ChannelPresentation)

export const CollapsedPickerPresentation = createContext<ComponentType<ChannelPanelProps> | null>(null)
export const useCollapsedPickerPresentation = () => useContext(CollapsedPickerPresentation)

export function ChannelPanelHost(props: ChannelPanelProps) {
  const Presenter = useChannelPresentation()
  return Presenter ? <Presenter {...props} /> : props.children
}
