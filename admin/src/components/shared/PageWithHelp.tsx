import type { ReactNode } from 'react'
import type { HelpRailContent } from './help-rail-model'
import { HelpRail, useHelpRailOpen } from './HelpRail'

type PageWithHelpProps = {
  children: ReactNode
  help: HelpRailContent
  /**
   * On a phone, where the rail cannot sit beside the page, put it above the
   * page instead of below. For a page whose first job is to explain, such as
   * a first visit; a returning reader keeps their things on top.
   */
  helpFirst?: boolean
}

/**
 * A page body with the help rail beside it: the page's own column, and the
 * rail at 19rem while open or the width of its Help button once folded. One
 * line on any page that has help; the page body around it keeps the gutter
 * and the scrolling.
 */
export const PageWithHelp = ({ children, help, helpFirst = false }: PageWithHelpProps) => {
  const [open, setOpen] = useHelpRailOpen(help.pageId)
  return (
    <div className={`grid gap-10 ${open ? 'lg:grid-cols-[minmax(0,1fr)_19rem]' : 'lg:grid-cols-[minmax(0,1fr)_auto]'}`}>
      <div className="grid min-w-0 content-start gap-6">{children}</div>
      <HelpRail {...help} {...(helpFirst ? { className: 'order-first lg:order-none' } : {})} onToggle={setOpen}
        open={open} />
    </div>
  )
}
