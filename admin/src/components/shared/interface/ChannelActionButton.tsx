import type { ChannelControlRole } from '../../../lib/interface/catalogue.generated'
import { useRef, type ComponentProps } from 'react'
import { ChannelPanelHost, useChannelPresentation } from '../../primitives/ChannelPanelHost'

type Props = Omit<ComponentProps<'button'>, 'ref'> & { nativeLabel?: string; nativeIcon?: ChannelControlRole }

/** Dispatch through the mounted button so validation, submit events and confirmation dialogs keep their owner. */
export function ChannelActionButton({ nativeLabel, nativeIcon, ...props }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  const inChannel = useChannelPresentation()
  const button = <button {...props} ref={ref} />
  const label = nativeLabel ?? props['aria-label'] ?? (typeof props.children === 'string' ? props.children : props.title)
  if (!inChannel || !label) return button
  return <ChannelPanelHost layout="action" id="action" label={label} className="inline-flex min-w-0" actions={[{
    id: 'activate', role: nativeIcon ?? 'button', label, disabled: props.disabled,
    activate: () => ref.current?.click(),
  }]}>{button}</ChannelPanelHost>
}
