import { createContext, useContext, type ReactNode } from 'react'
import type { Config, Field, Slot } from '@puckeditor/core'
import {
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterButtonTextColor,
  newsletterFontHref,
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
  SpacerBlock,
  TextBlock,
  canvasCss,
  type CanvasContext,
} from './canvas-blocks'
import { ColorField } from './fields/ColorField'
import { FontField } from './fields/FontField'
import { PictureField } from './fields/PictureField'
import { renderInlineTextMenu, renderTextMenu } from './rich-text-menu'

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
  columns: { equal: string; label: string; wideLeft: string; wideRight: string }
  footer: { because: string; unsubscribe: string; unsubscribeAll: string }
  heading: { large: string; level: string; small: string; text: string }
  logo: { size: string }
  picture: { alt: string; altHelp: string; choose: string; full: string; half: string; link: string; width: string }
  placeholders: { button: string; heading: string; text: string }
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

const useCanvas = (): BuilderCanvas => {
  const value = useContext(CanvasContextValue)
  if (!value) throw new Error('The email canvas is drawn inside the builder.')
  return value
}

/** The page and the white card, in the email's own font and colours, and the footer every email carries. */
const EmailPage = ({ children, style }: { children: ReactNode; style: NewsletterEmailStyle }) => {
  const canvas = useCanvas()
  const fontHref = newsletterFontHref(style.fontFamily)
  const footerColor = newsletterFooterColor(style)
  return (
    <div style={{
      ['--nl-accent' as string]: style.accentColor,
      ['--nl-accent-text' as string]: newsletterButtonTextColor(style.accentColor),
      background: style.backgroundColor,
      color: style.textColor,
      fontFamily: newsletterFontStack(style.fontFamily),
      minHeight: '100vh',
      padding: `${M.pagePadding}px 12px`,
    }}>
      {fontHref ? <link href={fontHref} rel="stylesheet" /> : null}
      <style>{canvasCss()}</style>
      <div className="nl-card" style={{
        background: '#ffffff', borderRadius: M.cardRadius, margin: '0 auto', maxWidth: M.width, padding: M.cardPadding,
      }}>
        {canvas.empty ? <p className="nl-empty">{canvas.emptyHint}</p> : null}
        {children}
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

type PropsOf<Type extends NewsletterBlockType> = Omit<Extract<NewsletterBlock, { type: Type }>['props'], 'id'>

/** Each block's settings, as the contract names them; a Two columns block's sides are places blocks go. */
type BuilderBlocks = {
  [Type in Exclude<NewsletterBlockType, 'Columns'>]: PropsOf<Type>
} & { Columns: Omit<PropsOf<'Columns'>, 'left' | 'right'> & { left: Slot; right: Slot } }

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
      layout: { components: ['Columns', 'Divider', 'Spacer'], title: words.categories.layout },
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
        render: ({ align: at, label }) => <ButtonBlock align={at} label={label} />,
      },
      Columns: {
        defaultProps: { layout: 'equal', left: [], right: [] },
        fields: {
          layout: {
            label: words.columns.label,
            options: [
              { label: words.columns.equal, value: 'equal' },
              { label: words.columns.wideLeft, value: 'wideLeft' },
              { label: words.columns.wideRight, value: 'wideRight' },
            ],
            type: 'radio',
          },
          // A Two columns block holds blocks, never another Two columns.
          left: { disallow: ['Columns'], type: 'slot' },
          right: { disallow: ['Columns'], type: 'slot' },
        },
        label: words.blocks.Columns,
        render: ({ layout, left: Left, right: Right }) => (
          <ColumnsBlock layout={layout} left={<Left minEmptyHeight={72} />} right={<Right minEmptyHeight={72} />} />
        ),
      },
      Divider: { fields: {}, label: words.blocks.Divider, render: () => <DividerBlock /> },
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
        render: ({ align: at, level, text }) => <HeadingBlock align={at} level={level} text={text} />,
      },
      Logo: {
        defaultProps: { align: 'left', size: 'md' },
        fields: { size: size(words.logo.size), align },
        label: words.blocks.Logo,
        render: ({ align: at, size: logoSize }) => <Logo align={at} size={logoSize} />,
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
        render: ({ align: at, alt, pictureId, width }) => (
          <Picture align={at} alt={alt} pictureId={pictureId} width={width} />
        ),
      },
      Spacer: {
        defaultProps: { height: 'md' },
        fields: { height: size(words.spacer.height) },
        label: words.blocks.Spacer,
        render: ({ height }) => <SpacerBlock height={height} />,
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
        render: ({ html }) => <TextBlock html={html} />,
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
