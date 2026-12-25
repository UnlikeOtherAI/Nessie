import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentPackage } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { DesignSteps } from '../html/DesignSteps'
import type { DesignChat } from '../html/useDesignChat'

/**
 * One bar over the wireframe's page, like the one over a website's: the chat,
 * the page's name and how it is drawn on the left, and on the right what
 * changes it.
 */
export const WireframeBench = ({ busy, canWrite, chat, children, error, mode, name, note, onMode, onPoint, page, path, picking, styleBusy }: {
  /** A change is on its way into the wireframe. */
  busy: boolean
  canWrite: boolean
  /** The designer's chat beside the page, where the person may use it. */
  chat?: DesignChat
  children: ReactNode
  error: string | null
  mode: DocumentPackage['settings']['mode']
  name?: string
  /** What the page is doing differently just now, said on the page rather than in the bar. */
  note: string | null
  onMode: (mode: DocumentPackage['settings']['mode']) => void
  /** Turns choosing a part of the page on and off, where the person may ask about it. */
  onPoint?: () => void
  page: Pick<KnowledgePageRecord, 'id' | 'revision'>
  path?: string
  picking: boolean
  styleBusy: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const toggle = (on: boolean) =>
    `admin-button admin-button-compact ${on ? 'admin-button-tinted' : 'admin-button-secondary'}`
  return <div className="html-workbench" data-testid="wireframe-bench">
    <div className="html-workbench-bar">
      {chat ? <button type="button" aria-pressed={chat.shown} data-testid="wireframe-chat-toggle"
        onClick={() => chat.show(!chat.shown)} aria-label={t('htmlWorkbench.agent.toggle')}
        title={t('htmlWorkbench.agent.chat')} className={toggle(chat.shown)}>
        <Icon name="message" size="sm" />{chat.shown ? null : t('htmlWorkbench.agent.toggle')}
      </button> : null}
      <span className="min-w-0 truncate text-sm" title={path}>{name}</span>
      <TabBar ariaLabel={t('wireframe.style')} role="radiogroup" size="sm" value={mode}
        items={(['card', 'line'] as const).map((style) => ({ value: style, label: t(`wireframe.${style}`),
          disabled: !canWrite || styleBusy, title: t('wireframe.sharedStyle') }))} onChange={onMode} />
      {canWrite ? <div className="html-workbench-save">
        <DesignSteps busy={busy} page={page} saved={String(page.revision)} />
        {onPoint ? <button type="button" aria-pressed={picking} className={toggle(picking)} data-testid="wireframe-point"
          disabled={busy} onClick={onPoint} title={t('htmlWorkbench.pick.title')}>
          <Icon name="pointer" size="sm" />{t('htmlWorkbench.pick.start')}
        </button> : null}
      </div> : null}
    </div>
    {error ? <p role="alert" className="px-3 py-2 text-sm text-[color:var(--danger-text)]">{error}</p> : null}
    <div className="html-workbench-panes" data-view="preview">
      <div className="html-workbench-page">
        {children}
        {note ? <p className="html-workbench-note" role="status">{note}</p> : null}
      </div>
    </div>
  </div>
}
