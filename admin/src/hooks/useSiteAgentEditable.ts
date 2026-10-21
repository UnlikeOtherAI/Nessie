import { useEffect, useRef, type RefObject } from 'react'
import { registerSiteAgentControl, type SiteAgentEditableControl } from '@nessie/site-agent-browser'

/** Stable registration, current edit owner. Renders and draft edits never replace a live capability lease. */
export const useSiteAgentEditable = (
  target: RefObject<HTMLElement | null> | HTMLElement | null, control: SiteAgentEditableControl,
): void => {
  const current = useRef(control)
  current.current = control
  const format = control.format
  useEffect(() => {
    const element = target && 'current' in target ? target.current : target
    if (!element) return
    return registerSiteAgentControl(element, {
      format, fill: (value, options) => current.current.fill(value, options),
    })
  }, [format, target])
}
