import { createHash } from 'node:crypto'

/** The first screens the designer knows, by the class names of the section. */
export const WEB_PAGE_OPENINGS = ['wide', 'first', 'first deep', 'first turn', 'poster', 'poster band', 'split even'] as const
/** The sections made for the eye. */
export const WEB_PAGE_LARGE = ['tiles', 'wide', 'band', 'num', 'first turn'] as const

export type WebPageDraw = { opening: string[]; large: string[]; pairing: 1 | 2 | 3 }

/**
 * A throw of the dice for a page nobody has written in yet. Asked to choose, a
 * model chooses the same first screen for a bakery, a plumber and a conference;
 * told an order to try them in, it takes the first that suits the business, so
 * what fits stays its decision and two sites do not come out alike. The same
 * page always gets the same draw, so a second attempt is not another site.
 */
export const webPageDraw = (pageId: string): WebPageDraw => {
  const dice = createHash('sha256').update(pageId).digest()
  let at = 0
  const shuffled = <T>(items: readonly T[]): T[] => {
    const left = [...items]
    return items.map(() => left.splice(dice[at++]! % left.length, 1)[0]!)
  }
  return {
    opening: shuffled(WEB_PAGE_OPENINGS).slice(0, 3),
    large: shuffled(WEB_PAGE_LARGE).slice(0, 3),
    pairing: (dice[at]! % 3 + 1) as 1 | 2 | 3,
  }
}

/** Whether anything stands in the page yet. */
export const isEmptyWebPage = (html: string): boolean => /<body[^>]*>\s*<\/body>/i.test(html)
