import type { ReactNode } from 'react'
import type { ComponentConfig, Config, CustomFieldRender, Field, Slot } from '@puckeditor/core'
import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_DEFAULT_STYLE,
  newNewsletterBlock,
  newsletterColumnSides,
  newsletterColumnsFor,
  newsletterSlotHolds,
  type NewsletterBlock,
  type NewsletterBlockPlaceholders,
  type NewsletterBlockType,
  type NewsletterColumnSide,
  type NewsletterEmailStyle,
  type NewsletterSlot,
} from '@nessie/schemas'

import { BLOCK_GROUPS, blocksIn, type BlockGroup } from './block-catalogue'
import { BLOCK_SETTINGS, CHOICES } from './block-settings'
import {
  ButtonBlock,
  DividerBlock,
  HeadingBlock,
  LogoBlock,
  PictureBlock,
  SpacerBlock,
  TextBlock,
} from './canvas-blocks'
import { CardBlock, ColumnsBlock, SectionBlock } from './canvas-containers'
import { EmailPage, useCanvas } from './canvas-page'
import { ElementBlock } from './ElementBlock'
import { choiceField } from './fields/ChoiceField'
import { ColorField } from './fields/ColorField'
import { FontField, HeadingFontField } from './fields/FontField'
import { NewsletterBlockSurface } from './newsletter-surfaces'
import { settingFields, settleProps, type SettingWords } from './settings-fields'

export { BuilderCanvasProvider, type BuilderCanvas } from './canvas-page'

/**
 * The builder's configuration for Puck: which blocks exist, what each one's
 * settings are, and how the canvas draws it. The data Puck edits with this is
 * the stored document itself (`NewsletterEmailDocumentSchema`), so every prop
 * name and value here is one the contract names. Each block's fields come
 * from its declared settings (`block-settings.ts`); the first blocks have
 * React drawings to type into, every other block is drawn by the email's own
 * renderer (`ElementBlock`).
 */

/** Every word the builder shows, handed in translated. */
export type BuilderWords = {
  blocks: Record<NewsletterBlockType, string>
  categories: Record<BlockGroup, string>
  footer: { because: string; unsubscribe: string; unsubscribeAll: string }
  placeholders: NewsletterBlockPlaceholders
  settings: SettingWords
  style: Record<keyof NewsletterEmailStyle, string>
}

/** Props as Puck hands them to a render: a block's own, its id, and Puck's additions. */
type RenderProps = { [key: string]: unknown; id: string }
type Builder = Config<Record<NewsletterBlockType, Record<string, unknown>>, NewsletterEmailStyle>
/** The builder's configuration: its blocks, under a page whose props are the email's style. */
export type BuilderConfig = Builder

/** A block's stored props from what Puck renders with: Puck's own additions left out. */
const storedProps = ({ editMode: _editMode, puck: _puck, ...props }: RenderProps) => props
const asBlock = (type: NewsletterBlockType, props: RenderProps) =>
  ({ props: storedProps(props), type }) as NewsletterBlock
type Of<Type extends NewsletterBlockType> = Extract<NewsletterBlock, { type: Type }>['props']
const of = <Type extends NewsletterBlockType>(_type: Type, props: RenderProps) => props as unknown as Of<Type>
const zone = (slot: unknown) => slot as Slot

/** The kinds a place may not hold, as the stored email's one rule says (`newsletterSlotHolds`). */
const refused = (container: NewsletterSlot['container']): string[] =>
  NEWSLETTER_BLOCK_TYPES.filter((type) => !newsletterSlotHolds({ container }, type))

const Logo = (props: RenderProps) => <LogoBlock {...of('Logo', props)} context={useCanvas()} />
const Picture = (props: RenderProps) => <PictureBlock {...of('Picture', props)} context={useCanvas()} />
const Button = ({ label, url: _url, ...rest }: Of<'Button'>) => <ButtonBlock {...rest} label={label as ReactNode} />
const Element = ({ props, type }: { props: RenderProps; type: NewsletterBlockType }) =>
  <ElementBlock block={asBlock(type, props)} context={useCanvas()} />

const SIDES = ['left', 'middle', 'middleRight', 'right'] as const satisfies readonly NewsletterColumnSide[]

/** How each block is drawn: the first blocks by their own React drawing, every other by the email's renderer. */
const draw = (type: NewsletterBlockType, props: RenderProps): ReactNode => {
  switch (type) {
    case 'Logo': return <Logo {...props} />
    case 'Heading': {
      const { text, ...rest } = of('Heading', props)
      return <HeadingBlock {...rest} text={text as ReactNode} />
    }
    case 'Text': {
      const { html, ...rest } = of('Text', props)
      return <TextBlock {...rest} html={html as ReactNode} />
    }
    case 'Picture': return <Picture {...props} />
    case 'Button': return <Button {...of('Button', props)} />
    case 'Divider': return <DividerBlock {...of('Divider', props)} />
    case 'Spacer': return <SpacerBlock height={of('Spacer', props).height} />
    case 'Section': {
      const Blocks = zone(props.blocks)
      return <SectionBlock {...of('Section', props)}><Blocks minEmptyHeight={72} /></SectionBlock>
    }
    case 'Card': {
      const Blocks = zone(props.blocks)
      return <CardBlock {...of('Card', props)}><Blocks minEmptyHeight={72} /></CardBlock>
    }
    case 'Columns': {
      const settings = of('Columns', props)
      const columns = Object.fromEntries(newsletterColumnSides(settings.layout).map((side) => {
        const Zone = zone(props[side])
        return [side, <Zone key={side} minEmptyHeight={72} />]
      }))
      return <ColumnsBlock {...settings} columns={columns} />
    }
    default: return <Element props={props} type={type} />
  }
}

/** What a block holds is a place blocks go, never a setting. */
const slotFields = (type: NewsletterBlockType): Record<string, Field> => {
  if (type === 'Section') return { blocks: { disallow: refused('section'), type: 'slot' } }
  if (type === 'Card') return { blocks: { disallow: refused('card'), type: 'slot' } }
  if (type !== 'Columns') return {}
  return Object.fromEntries(SIDES.map((side) => [side, { disallow: refused('column'), type: 'slot' } satisfies Field]))
}

/** A fresh block's settings, as the contract makes one: Puck gives it its id. */
const withoutId = ({ id: _id, ...props }: RenderProps) => props
const defaultsFor = (type: NewsletterBlockType, words: NewsletterBlockPlaceholders) =>
  withoutId(newNewsletterBlock(type, words).props as RenderProps)

const componentFor = (type: NewsletterBlockType, words: BuilderWords): ComponentConfig<Record<string, unknown>> => {
  const settings = BLOCK_SETTINGS[type]
  const settle = settings.some((setting) => setting.kind === 'pair')
  return {
    defaultProps: defaultsFor(type, words.placeholders),
    fields: { ...settingFields(settings, words.settings), ...slotFields(type) },
    label: words.blocks[type],
    render: (props) => <NewsletterBlockSurface id={props.id}>{draw(type, props as RenderProps)}</NewsletterBlockSurface>,
    ...(type === 'Columns' ? {
      // Fewer columns keep every block: a column no longer shown hands its blocks to the one before it.
      resolveData: ({ props }: { props: Record<string, unknown> }) => {
        const columns = props as unknown as Of<'Columns'>
        const shown = newsletterColumnSides(columns.layout)
        const stray = NEWSLETTER_COLUMN_SIDES.some((side) => !shown.includes(side) && (columns[side]?.length ?? 0) > 0)
        return stray ? { props: { ...props, ...newsletterColumnsFor(columns.layout, columns) } } : { props }
      },
    } : settle ? {
      resolveData: ({ props }: { props: Record<string, unknown> }) => ({ props: settleProps(settings, props) }),
    } : {}),
  }
}

/** The card colour field: the email's white until a colour is chosen. */
const CardColorField: CustomFieldRender<string | undefined> = (props) =>
  <ColorField {...props} onChange={props.onChange} value={props.value ?? '#ffffff'} />

export const createBuilderConfig = (words: BuilderWords): BuilderConfig => {
  const colour = (label: string): Field => ({ label, render: ColorField, type: 'custom' })
  const shapes = choiceField(CHOICES.buttonShape
    .map((value) => ({ label: words.settings.choice('buttonShape', value), value })), 'rounded')
  return {
    categories: Object.fromEntries(BLOCK_GROUPS.map((group) => [group, {
      components: blocksIn(group), title: words.categories[group],
    }])) as Builder['categories'],
    components: Object.fromEntries(NEWSLETTER_BLOCK_TYPES.map((type) =>
      [type, componentFor(type, words)])) as Builder['components'],
    root: {
      defaultProps: { ...NEWSLETTER_DEFAULT_STYLE },
      fields: {
        fontFamily: { label: words.style.fontFamily, render: FontField, type: 'custom' },
        headingFontFamily: { label: words.style.headingFontFamily, render: HeadingFontField, type: 'custom' },
        accentColor: colour(words.style.accentColor),
        textColor: colour(words.style.textColor),
        cardColor: { label: words.style.cardColor, render: CardColorField, type: 'custom' },
        backgroundColor: colour(words.style.backgroundColor),
        buttonShape: { label: words.style.buttonShape, render: shapes, type: 'custom' },
      },
      render: ({ children, editMode: _editMode, puck: _puck, ...style }) =>
        <EmailPage style={style as NewsletterEmailStyle}>{children}</EmailPage>,
    },
  }
}
