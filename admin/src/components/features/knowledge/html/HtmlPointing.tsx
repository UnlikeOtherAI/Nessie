import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignTarget } from '@nessie/schemas'
import { HtmlPickLayer } from './HtmlPickLayer'
import { excerptOf, HTML_PARTS, type PageParts } from './html-pick'

/** Choosing a part of the page for the next message to the designer. */
export type HtmlPointingState = {
  onEnd: () => void
  /** `widen` takes in the part around it, and is null where that is the whole page. */
  onPick: (target: DesignTarget, widen: (() => void) | null) => void
  /** What can be chosen on this page. A website's elements, where nothing else is said. */
  parts?: PageParts
  picking: boolean
  target: DesignTarget | null
}

/** The chosen part stays outlined on the page for as long as the next message is about it. */
export const HtmlPointing = ({ frame, pointing, written }: {
  frame: () => HTMLIFrameElement | null
  pointing: HtmlPointingState
  /** Turns a piece of the drawn page back into what the file says. */
  written: (html: string) => string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [chosen, setChosen] = useState<Element | null>(null)
  const { onEnd, onPick, parts = HTML_PARTS, picking, target } = pointing
  useEffect(() => { if (!target) setChosen(null) }, [target])
  const nameOf = (element: Element): string => {
    const { kind, words } = parts.describe(element)
    const name = t(`htmlWorkbench.pick.kinds.${kind}`)
    return words ? t('htmlWorkbench.pick.named', { kind: name, words }) : name
  }
  const choose = (element: Element) => {
    const wider = parts.wider(element)
    setChosen(element)
    onPick({
      html: excerptOf(parts.written(element, written)),
      label: nameOf(element),
    }, wider ? () => choose(wider) : null)
  }
  return <HtmlPickLayer chosen={chosen} frame={frame} nameOf={nameOf} onCancel={onEnd} onPick={choose}
    parts={parts} picking={picking} />
}
