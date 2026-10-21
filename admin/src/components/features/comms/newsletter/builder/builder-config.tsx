import { createContext, useContext, type ReactNode } from 'react'
import type { Config, Field, Slot } from '@puckeditor/core'
import {
  NEWSLETTER_DEFAULT_BAND,
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterBandTextColor,
  newsletterButtonTextColor,
  newsletterColumnSides,
  newsletterFontStack,
  newsletterFooterColor,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterEmailStyle,
} from '@nessie/schemas'

import {
  ButtonBlock,
  ColumnsBlock,
  DividerBlock,
  HeadingBlock,
  LogoBlock,
  PictureBlock,
  SectionBlock,
  SpacerBlock,
  TextBlock,
  canvasCss,
  type CanvasContext,
} from './canvas-blocks'
import { ColorField } from './fields/ColorField'
import { FontField } from './fields/FontField'
import { PictureField } from './fields/PictureField'
import { renderInlineTextMenu, renderTextMenu } from './rich-text-menu'
import { NewsletterBlockSurface, useNewsletterSurface } from './newsletter-surfaces'

/**
 * The builder's configuration for Puck: which blocks exist, what each one's
 * settings are, and how the canvas draws it. The data Puck edits with this is
 * the stored document itself (`NewsletterEmailDocumentSchema`), so every prop
 * name and value here is one the contract names.
 */

/** Every word the builder shows, handed in translated. */
export type BuilderWords = {
  align: { center: string; label: string; left: string; right: string }
  blocks: Record<NewsletterBlockType, string>
  button: { label: string; url: string; urlPlaceholder: string }
  categories: { content: string; layout: string }
  columns: { equal: string; label: string; thirds: string; wideLeft: string; wideRight: string }
  footer: { because: string; unsubscribe: string; unsubscribeAll: string }
  heading: { large: string; level: string; small: string; text: string }
  logo: { size: string }
  picture: { alt: string; altHelp: string; choose: string; full: string; half: string; link: string; width: string }
  placeholders: { button: string; heading: string; text: string }
  section: { background: string }
  size: { lg: string; md: string; sm: string }
  spacer: { height: string }
  style: { accentColor: string; backgroundColor: string; fontFamily: string; textColor: string }
  text: { body: string }
}

/** What the canvas knows beyond the document; set by the builder around Puck. */
export type BuilderCanvas = CanvasContext & {
  /** Whether the email has no block yet, and what the canvas says then. */
  empty: boolean
  emptyHint: string
  footer: BuilderWords['footer']
  postalAddress: string
}

const CanvasContextValue = createContext<BuilderCanvas | null>(null)
export const BuilderCanvasProvider = CanvasContextValue.Provider

/** The email's style, for a block whose look follows it: a band's text colour. */
const EmailStyleValue = createContext<NewsletterEmailStyle>(NEWSLETTER_DEFAULT_STYLE)

const useCanvas = (): BuilderCanvas => {
  const value = useContext(CanvasContextValue)
  if (!value) throw new Error('The email canvas is drawn inside the builder.')
  return value
}

/** The page and the white card, in the email's own font and colours, and the footer every email carries. */
const EmailPage = ({ children, style }: { children: ReactNode; style: NewsletterEmailStyle }) => {
  const canvas = useCanvas()
  const surface = useNewsletterSurface(null)
  const footerColor = newsletterFooterColor(style)
  return (
    <div ref={surface} style={{
      ['--nl-accent' as string]: style.accentColor,
      ['--nl-accent-text' as string]: newsletterButtonTextColor(style.accentColor),
      background: style.backgroundColor,
      color: style.textColor,
      fontFamily: newsletterFontStack(style.fontFamily),
      minHeight: '100vh',
      padding: `${M.pagePadding}px 12px`,
    }}>
      {/* The admin CSP permits local fonts only. The selected family uses its
          installed face or the shared category fallback; outbound email keeps
          its own web-font stylesheet contract. */}
      <style>{canvasCss()}</style>
      {/* The card's padding is its rows' own (`canvasCss`), so a band can reach its edges. */}
      <div className="nl-card"
        style={{ background: '#ffffff', borderRadius: M.cardRadius, margin: '0 auto', maxWidth: M.width }}>
        {canvas.empty ? <p className="nl-empty">{canvas.emptyHint}</p> : null}
        <EmailStyleValue.Provider value={style}>{children}</EmailStyleValue.Provider>
      </div>
      <div style={{
        color: footerColor, fontSize: M.footer.fontSize, lineHeight: M.footer.lineHeight, margin: '0 auto',
        maxWidth: M.width, padding: `${M.pagePadding}px 16px 0 16px`, textAlign: 'center',
      }}>
        <div>{canvas.footer.because}</div>
        <div>
          <span style={{ textDecoration: 'underline' }}>{canvas.footer.unsubscribe}</span>
          {'  ·  '}
          <span style={{ textDecoration: 'underline' }}>{canvas.footer.unsubscribeAll}</span>
        </div>
        {canvas.postalAddress.trim()
          ? <div style={{ whiteSpace: 'pre-line' }}>{canvas.postalAddress.trim()}</div> : null}
      </div>
    </div>
  )
}

const Logo = (props: { align: 'center' | 'left' | 'right'; size: 'lg' | 'md' | 'sm' }) =>
  <LogoBlock {...props} context={useCanvas()} />

const Picture = (props: {
  align: 'center' | 'left' | 'right'; alt: string; pictureId: string | null; width: 'full' | 'half'
}) => <PictureBlock {...props} context={useCanvas()} />

const Section = ({ background, children }: { background: string; children: ReactNode }) => (
  <SectionBlock background={background} textColor={newsletterBandTextColor(useContext(EmailStyleValue), background)}>
    {children}
  </SectionBlock>
)

type PropsOf<Type extends NewsletterBlockType> = Omit<Extract<NewsletterBlock, { type: Type }>['props'], 'id'>

/** Each block's settings, as the contract names them; what a Section or a Columns block holds are places blocks go. */
type BuilderBlocks = {
  [Type in Exclude<NewsletterBlockType, 'Columns' | 'Section'>]: PropsOf<Type>
} & {
  Columns: Pick<PropsOf<'Columns'>, 'layout'> & { left: Slot; middle: Slot; right: Slot }
  Section: Pick<PropsOf<'Section'>, 'background'> & { blocks: Slot }
}

/** The builder's configuration: its blocks, under a page whose props are the email's style. */
export type BuilderConfig = Config<BuilderBlocks, NewsletterEmailStyle>

export const createBuilderConfig = (words: BuilderWords): BuilderConfig => {
  const align: Field = {
    label: words.align.label,
    options: [
      { label: words.align.left, value: 'left' },
      { label: words.align.center, value: 'center' },
      { label: words.align.right, value: 'right' },
    ],
    type: 'radio',
  }
  const size = (label: string): Field => ({
    label,
    options: [
      { label: words.size.sm, value: 'sm' },
      { label: words.size.md, value: 'md' },
      { label: words.size.lg, value: 'lg' },
    ],
    type: 'radio',
  })
  const colour = (label: string): Field => ({ label, render: ColorField, type: 'custom' })
  return {
    categories: {
      content: { components: ['Heading', 'Text', 'Picture', 'Button', 'Logo'], title: words.categories.content },
      layout: { components: ['Section', 'Columns', 'Divider', 'Spacer'], title: words.categories.layout },
    },
    components: {
      Button: {
        defaultProps: { align: 'center', label: words.placeholders.button, url: '' },
        fields: {
          label: { contentEditable: true, label: words.button.label, type: 'text' },
          url: { label: words.button.url, placeholder: words.button.urlPlaceholder, type: 'text' },
          align,
        },
        label: words.blocks.Button,
        render: ({ align: at, id, label }) => <NewsletterBlockSurface id={id}>
          <ButtonBlock align={at} label={label} />
        </NewsletterBlockSurface>,
      },
      Columns: {
        defaultProps: { layout: 'equal', left: [], middle: [], right: [] },
        fields: {
          layout: {
            label: words.columns.label,
            options: [
              { label: words.columns.equal, value: 'equal' },
              { label: words.columns.wideLeft, value: 'wideLeft' },
              { label: words.columns.wideRight, value: 'wideRight' },
              { label: words.columns.thirds, value: 'thirds' },
            ],
            type: 'radio',
          },
          // A column holds single blocks: never Columns, never a band.
          left: { disallow: ['Columns', 'Section'], type: 'slot' },
          middle: { disallow: ['Columns', 'Section'], type: 'slot' },
          right: { disallow: ['Columns', 'Section'], type: 'slot' },
        },
        label: words.blocks.Columns,
        render: ({ id, layout, left, middle, right }) => {
          const zones = { left, middle, right }
          return (
            <NewsletterBlockSurface id={id}><ColumnsBlock
              columns={newsletterColumnSides(layout).map((side) => {
                const Zone = zones[side]
                return <Zone key={side} minEmptyHeight={72} />
              })}
              layout={layout}
            /></NewsletterBlockSurface>
          )
        },
        // Three columns falling to two keep the middle's blocks, after the left's (`updateNewsletterBlock`).
        resolveData: ({ props }) => (props.layout === 'thirds' || props.middle.length === 0 ? { props }
          : { props: { ...props, left: [...props.left, ...props.middle], middle: [] } }),
      },
      Section: {
        defaultProps: { background: NEWSLETTER_DEFAULT_BAND, blocks: [] },
        fields: {
          background: colour(words.section.background),
          // A band sits in the email itself; it holds blocks and Columns, never another band.
          blocks: { disallow: ['Section'], type: 'slot' },
        },
        label: words.blocks.Section,
        render: ({ background, blocks: Blocks, id }) => (
          <NewsletterBlockSurface id={id}>
            <Section background={background}><Blocks minEmptyHeight={72} /></Section>
          </NewsletterBlockSurface>
        ),
      },
      Divider: { fields: {}, label: words.blocks.Divider, render: ({ id }) =>
        <NewsletterBlockSurface id={id}><DividerBlock /></NewsletterBlockSurface> },
      Heading: {
        defaultProps: { align: 'left', level: 'h1', text: words.placeholders.heading },
        fields: {
          text: { contentEditable: true, label: words.heading.text, type: 'text' },
          level: {
            label: words.heading.level,
            options: [{ label: words.heading.large, value: 'h1' }, { label: words.heading.small, value: 'h2' }],
            type: 'radio',
          },
          align,
        },
        label: words.blocks.Heading,
        render: ({ align: at, id, level, text }) => <NewsletterBlockSurface id={id}>
          <HeadingBlock align={at} level={level} text={text} />
        </NewsletterBlockSurface>,
      },
      Logo: {
        defaultProps: { align: 'left', size: 'md' },
        fields: { size: size(words.logo.size), align },
        label: words.blocks.Logo,
        render: ({ align: at, id, size: logoSize }) => <NewsletterBlockSurface id={id}>
          <Logo align={at} size={logoSize} />
        </NewsletterBlockSurface>,
      },
      Picture: {
        defaultProps: { align: 'center', alt: '', link: '', pictureId: null, width: 'full' },
        fields: {
          pictureId: { label: words.picture.choose, render: PictureField, type: 'custom' },
          alt: { label: words.picture.alt, placeholder: words.picture.altHelp, type: 'text' },
          link: { label: words.picture.link, placeholder: words.button.urlPlaceholder, type: 'text' },
          width: {
            label: words.picture.width,
            options: [{ label: words.picture.full, value: 'full' }, { label: words.picture.half, value: 'half' }],
            type: 'radio',
          },
          align,
        },
        label: words.blocks.Picture,
        render: ({ align: at, alt, id, pictureId, width }) => (
          <NewsletterBlockSurface id={id}>
            <Picture align={at} alt={alt} pictureId={pictureId} width={width} />
          </NewsletterBlockSurface>
        ),
      },
      Spacer: {
        defaultProps: { height: 'md' },
        fields: { height: size(words.spacer.height) },
        label: words.blocks.Spacer,
        render: ({ height, id }) => <NewsletterBlockSurface id={id}>
          <SpacerBlock height={height} />
        </NewsletterBlockSurface>,
      },
      Text: {
        defaultProps: { html: `<p>${words.placeholders.text}</p>` },
        fields: {
          html: {
            contentEditable: true,
            label: words.text.body,
            // Only what `NEWSLETTER_RICH_TEXT` keeps: the server drops anything else on save.
            options: { code: false, codeBlock: false, heading: false, horizontalRule: false },
            renderInlineMenu: renderInlineTextMenu,
            renderMenu: renderTextMenu,
            type: 'richtext',
          },
        },
        label: words.blocks.Text,
        render: ({ html, id }) => <NewsletterBlockSurface id={id}>
          <TextBlock html={html} />
        </NewsletterBlockSurface>,
      },
    },
    root: {
      defaultProps: { ...NEWSLETTER_DEFAULT_STYLE },
      fields: {
        fontFamily: { label: words.style.fontFamily, render: FontField, type: 'custom' },
        accentColor: colour(words.style.accentColor),
        textColor: colour(words.style.textColor),
        backgroundColor: colour(words.style.backgroundColor),
      },
      render: ({ accentColor, backgroundColor, children, fontFamily, textColor }) => (
        <EmailPage style={{ accentColor, backgroundColor, fontFamily, textColor }}>{children}</EmailPage>
      ),
    },
  }
}
