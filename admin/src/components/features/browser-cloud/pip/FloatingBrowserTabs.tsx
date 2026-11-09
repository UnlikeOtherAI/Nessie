import { useTranslation } from 'react-i18next'

import type { HumanBrowserInput } from '../../../../facades/browser-cloud/hooks'
import type { BrowserCanvasTab } from '../useBrowserCanvas'

type FloatingBrowserTabsProps = {
  canDrive: boolean
  pageUrl: string | null
  send: (input: HumanBrowserInput) => void
  tabs: BrowserCanvasTab[]
}

/**
 * A tile with the site's first letter stands where a favicon would. Fetching
 * the real icon would have this document contact every site the agent visits,
 * from the viewer's own address, which a picture of the page never does.
 */
const siteInitial = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').charAt(0).toUpperCase() || '·'
  } catch {
    return '·'
  }
}

/**
 * The agent's open tabs, drawn the way Kelpie draws its own: one row along
 * the top of the window, the page in front lifted out of it. Whoever holds
 * the controls can bring another tab to the front; everyone else reads them.
 * The page in front is the tab whose address the picture is showing.
 */
export const FloatingBrowserTabs = ({ canDrive, pageUrl, send, tabs }: FloatingBrowserTabsProps) => {
  const { t } = useTranslation('browserCloud')
  const activeId = tabs.find((tab) => tab.url === pageUrl)?.id ?? tabs[0]?.id ?? null
  if (tabs.length === 0) return null
  return (
    <div aria-label={t('pip.tabs')} className="fb-tabs" role="tablist">
      {tabs.map((tab) => {
        const active = tab.id === activeId
        const title = tab.title || tab.url || t('navigation.newTab')
        return (
          <button
            aria-selected={active}
            className="fb-tab"
            data-active={active ? 'true' : 'false'}
            disabled={!canDrive && !active}
            key={tab.id}
            onClick={() => {
              if (canDrive && !active) send({ type: 'switch_tab', targetId: tab.id })
            }}
            role="tab"
            title={title}
            type="button"
          >
            <span aria-hidden="true" className="fb-tab-mark">{siteInitial(tab.url)}</span>
            <span className="fb-tab-title">{title}</span>
          </button>
        )
      })}
    </div>
  )
}
