import type { ReactNode } from 'react'

type AlertMessageProps = {
  title: string
  description?: string
  timestamp?: string
  unread?: boolean
  onOpen?: () => void
  actions?: ReactNode
  children?: ReactNode
  className?: string
}

export const AlertMessage = ({
  title, description, timestamp, unread, onOpen, actions, children, className,
}: AlertMessageProps) => {
  const content = <>
    <span aria-hidden="true" className={[
      'mt-1.5 h-2 w-2 shrink-0 rounded-full', unread ? 'bg-[color:var(--accent)]' : '',
    ].join(' ')} />
    <span className="min-w-0 flex-1 break-words">
      <span className={unread ? 'font-semibold text-[color:var(--tx)]' : 'text-[color:var(--tx2)]'}>
        {title}
      </span>
      {description ? <span className="mt-1 block text-sm text-[color:var(--tx2)]">{description}</span> : null}
    </span>
    {timestamp ? <span className="shrink-0 text-xs font-normal text-[color:var(--tx3)]">{timestamp}</span> : null}
  </>
  const contentClass = 'flex min-w-0 flex-1 items-start gap-2 text-left'
  return (
    <div className={['flex w-full flex-wrap items-center gap-2', className ?? ''].join(' ')}>
      {onOpen ? <button className={contentClass} onClick={onOpen} type="button">{content}</button>
        : <div className={contentClass}>{content}</div>}
      {actions ? <div className={description ? 'ml-4 flex w-full flex-wrap gap-2' : undefined}>{actions}</div> : null}
      {children}
    </div>
  )
}
