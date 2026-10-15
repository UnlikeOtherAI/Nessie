import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_DEFAULT_STYLE,
  escapeNewsletterHtml,
  newNewsletterBlock,
  type NewsletterBlock,
  type NewsletterBlockPlaceholders,
  type NewsletterColumnLayout,
  type NewsletterColumnsBlock,
  type NewsletterEmailDocument,
  type NewsletterLeafBlock,
  type NewsletterSectionChild,
} from '@nessie/schemas'

/**
 * Nessie's layouts: the shape of an email with nothing of the team's in it
 * yet, for a person who knows what they will say and wants it arranged. Each
 * is a column, a row of two or a row of three under an opening, plain on the
 * white card or banded — the opening and the rows set on bands of colour.
 * Every picture is an empty frame and every text a placeholder, so the
 * builder's warnings point at what is still to fill in. The designs
 * (`presets.ts`) are the other kind of start: a finished email to reword.
 */

export const LAYOUT_IDS = [
  'oneColumn', 'oneColumnBanded', 'oneTwo', 'oneTwoBanded', 'oneTwoOne', 'oneThree', 'oneThreeBanded', 'oneThreeOne',
  'sideBySide',
] as const
export type LayoutId = (typeof LAYOUT_IDS)[number]

/** The words a layout's blocks start with: the builder's placeholders and the two a row's items need. */
export type LayoutWords = NewsletterBlockPlaceholders & { caption: string; itemHeading: string }

const paragraph = (text: string, align?: 'center'): string =>
  `<p${align ? ` style="text-align: ${align};"` : ''}>${escapeNewsletterHtml(text)}</p>`

export const layoutDocument = (id: LayoutId, words: LayoutWords): NewsletterEmailDocument => {
  const fresh = <Block extends NewsletterBlock>(type: Block['type'], patch: Partial<Block['props']> = {}): Block => {
    const block = newNewsletterBlock(type, words)
    return { ...block, props: { ...block.props, ...patch } } as Block
  }
  type Leaf<Type extends NewsletterLeafBlock['type']> = Extract<NewsletterLeafBlock, { type: Type }>
  const logo = () => fresh<Leaf<'Logo'>>('Logo', { align: 'center' })
  const title = () => fresh<Leaf<'Heading'>>('Heading', { align: 'center' })
  const intro = () => fresh<Leaf<'Text'>>('Text', { html: paragraph(words.text, 'center') })
  const text = () => fresh<Leaf<'Text'>>('Text')
  const picture = () => fresh<Leaf<'Picture'>>('Picture')
  const button = (align: 'center' | 'left' = 'center') => fresh<Leaf<'Button'>>('Button', { align })
  const itemHeading = () => fresh<Leaf<'Heading'>>('Heading', { level: 'h2', text: words.itemHeading })
  const caption = () => fresh<Leaf<'Text'>>('Text', { html: paragraph(words.caption) })
  /** One item of a row: a picture over its words. */
  const item = (withButton: boolean): NewsletterLeafBlock[] =>
    [picture(), itemHeading(), caption(), ...(withButton ? [button('left')] : [])]
  const row = (layout: NewsletterColumnLayout, ...columns: NewsletterLeafBlock[][]): NewsletterColumnsBlock => {
    const [left = [], second = [], third] = columns
    return fresh<NewsletterColumnsBlock>('Columns', {
      layout, left, middle: third ? second : [], right: third ?? second,
    })
  }
  const band = (...blocks: NewsletterSectionChild[]) => fresh<Extract<NewsletterBlock, { type: 'Section' }>>(
    'Section', { blocks },
  )
  const opening = () => [logo(), title(), intro()]
  const content = ((): NewsletterBlock[] => {
    switch (id) {
      case 'oneColumn': return [...opening(), picture(), text(), button()]
      case 'oneColumnBanded': return [band(...opening()), picture(), text(), button(), band(caption())]
      case 'oneTwo': return [...opening(), picture(), row('equal', item(true), item(true))]
      case 'oneTwoBanded': return [band(...opening()), picture(), text(), band(row('equal', item(true), item(true)))]
      case 'oneTwoOne': return [...opening(), picture(), row('equal', item(false), item(false)), text(), button()]
      case 'oneThree': return [...opening(), picture(), row('thirds', item(false), item(false), item(false))]
      case 'oneThreeBanded':
        return [
          band(...opening()), picture(), band(row('thirds', item(false), item(false), item(false))), text(), button(),
        ]
      case 'oneThreeOne': {
        const small = () => [picture(), caption()]
        return [...opening(), row('thirds', small(), small(), small()), text(), button()]
      }
      // A picture beside its words, alternating sides: a few products or features down the page.
      case 'sideBySide': {
        const words = () => [itemHeading(), caption(), button('left')]
        return [
          ...opening(),
          row('equal', [picture()], words()), row('equal', words(), [picture()]), row('equal', [picture()], words()),
        ]
      }
    }
  })()
  return { content, root: { props: { ...NEWSLETTER_DEFAULT_STYLE } } }
}

export type NewsletterLayout = { content: NewsletterEmailDocument; id: LayoutId; name: string }

/** Nessie's layouts in the reader's language, rebuilt when the language changes. */
export const useNewsletterLayouts = (): NewsletterLayout[] => {
  const { i18n, t } = useTranslation('commsNewsletter')
  return useMemo(() => {
    const words: LayoutWords = {
      button: t('builder.placeholders.button'),
      caption: t('layouts.copy.caption'),
      heading: t('builder.placeholders.heading'),
      itemHeading: t('layouts.copy.itemHeading'),
      text: t('builder.placeholders.text'),
    }
    return LAYOUT_IDS.map((id) => ({ content: layoutDocument(id, words), id, name: t(`layouts.names.${id}`) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `i18n.language` names the catalog `t` reads.
  }, [i18n.language, t])
}
