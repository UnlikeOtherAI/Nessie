import MarkdownIt from 'markdown-it'
import {
  signatureTemplateKeys, signatureTokenKey, signatureTokenPattern, type SignatureDesign,
} from './email-signature.js'

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })

// Values are plain text. Escape Markdown punctuation before parsing the details.
const escapeMarkdown = (value: string): string =>
  value.replace(/\r?\n/g, ' ').replace(/[!-/:-@[-`{-~]/g, '\\$&')

export const substituteSignatureFields = (bodyMarkdown: string, values: Readonly<Record<string, string>>): string =>
  bodyMarkdown.split(/\r?\n/).flatMap((line) => {
    const keys = signatureTemplateKeys(line)
    if (keys.length > 0 && keys.every((key) => !values[key]?.trim())) return []
    return [line.replace(signatureTokenPattern(), (match, raw: string) => {
      const key = signatureTokenKey(raw)
      return key ? escapeMarkdown(values[key]?.trim() ?? '') : match
    })]
  }).join('\n').trim()

export const renderSignatureDetails = (bodyMarkdown: string, values: Readonly<Record<string, string>>): string =>
  markdown.render(substituteSignatureFields(bodyMarkdown, values))

const ATTACHMENT_PATH = /\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi

export const signatureDesignAttachmentIds = (bodyMarkdown: string, design?: SignatureDesign | null): string[] =>
  [...new Set([
    ...[...bodyMarkdown.matchAll(ATTACHMENT_PATH)].map((match) => match[1]!.toLowerCase()),
    ...[design?.logo, design?.banner].flatMap((picture) => picture ? [picture.attachmentId.toLowerCase()] : []),
  ])]

export type SignaturePicture = { src: string; width?: number | null; height?: number | null }

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const breaks = (value: string) => escape(value).replace(/\r?\n/g, '<br>')
const SAFE_LINK = /^(?:https?:\/\/|mailto:|tel:)\S+$/i
const link = (url: string | null, html: string) =>
  url && SAFE_LINK.test(url) ? `<a href="${escape(url)}">${html}</a>` : html

/** The preview has the same destinations as sent mail and opens them outside the preview frame. */
export const signaturePreviewLinks = (html: string) => html.replace(/<a href="([^"]*)"([^>]*)>/gi,
  (_tag, href: string, rest: string) => SAFE_LINK.test(href)
    ? `<a href="${href}"${rest} rel="noopener noreferrer nofollow" target="_blank">` : '<a>')

const pictureSize = (picture: SignaturePicture, limit: number, forceWidth = false): string => {
  const width = forceWidth ? limit : Math.min(picture.width || limit, limit)
  const height = picture.width && picture.height
    ? Math.max(1, Math.round(width * picture.height / picture.width)) : null
  return ` width="${width}"${height ? ` height="${height}"` : ''}`
}

const pictureHtml = (picture: SignaturePicture, alt: string, width: number, forceWidth = false): string =>
  `<img src="${escape(picture.src)}" alt="${escape(alt)}"${pictureSize(picture, width, forceWidth)}`
  + ' style="display:block;max-width:100%;height:auto">'

/** Replace uploaded image URLs and give pictures the same sizing in both renditions. */
export const renderSignatureDetailPictures = (
  html: string, picture: (id: string) => SignaturePicture | undefined, sized: boolean,
): string => html.replace(/<img\b[^>]*>/gi, (tag) => {
  const id = /src="(?:https?:\/\/[^"/]+)?\/api\/attachments\/([0-9a-f-]{36})"/i.exec(tag)?.[1]?.toLowerCase()
  const image = id ? picture(id) : undefined
  if (id && !image) return ''
  // Keep the legacy server path's source replacement and attributes byte for byte.
  const resolved = image ? sized
    ? tag.replace(/src="[^"]*"/i, () => `src="${escape(image.src)}"`)
    : tag.replace(/src="[^"]*"/i, `src="${image.src}"`) : tag
  if (!sized) return resolved
  const size = image ? pictureSize(image, 600) : ' width="600"'
  return resolved.replace(/\s*\/?>$/, `${size} style="max-width:100%;height:auto">`)
})

/** Layout for the sender and preview. The caller supplies details HTML and picture addresses. */
export const renderSignatureDesign = (
  design: SignatureDesign, detailsHtml: string, picture: (id: string) => SignaturePicture | undefined,
): { html: string; textBelowDetails: string[] } => {
  const details = detailsHtml.trim()
  const logo = design.logo && picture(design.logo.attachmentId.toLowerCase())
  const banner = design.banner && picture(design.banner.attachmentId.toLowerCase())
  const smallPrint = design.smallPrint.trim()
  if (!details && !logo && !banner && !smallPrint) return { html: '', textBelowDetails: [] }

  const cell = (content: string, style = '') => `<td valign="top"${style ? ` style="${style}"` : ''}>${content}</td>`
  const row = (cells: string) => `<tr>${cells}</tr>`
  const logoHtml = logo && design.logo ? link(design.logo.link,
    pictureHtml(logo, '', Math.min(300, Math.max(24, design.logo.width)), true)) : ''
  const bannerHtml = banner && design.banner
    ? link(design.banner.link, pictureHtml(banner, design.banner.description, 600)) : ''
  const alongside = design.layout === 'sideBySide' && logoHtml && details
  const rows = alongside
    ? row(cell(logoHtml, 'padding-right:12px') + cell(details))
    : [logoHtml, details].filter(Boolean).map((part) => row(cell(part))).join('')
  const extra = (content: string, style: string) =>
    `<tr><td${alongside ? ' colspan="2"' : ''} style="${style}">${content}</td></tr>`
  const accent = design.accentColor?.length === 7 && /^#[0-9a-f]{6}$/i.test(design.accentColor)
    ? design.accentColor : null
  const border = design.divider ? `;border-top:1px solid ${accent ?? '#808080'}` : ''
  const html = '<table role="presentation" cellpadding="0" cellspacing="0" border="0"'
    + ' style="width:100%;max-width:600px;font-family:Arial,sans-serif;font-size:14px;'
    + `line-height:1.45${border}"><tbody>`
    + rows
    + (bannerHtml ? extra(bannerHtml, rows ? 'padding-top:8px' : 'padding:0') : '')
    + (smallPrint ? extra(breaks(smallPrint), 'padding-top:8px;color:#767676;font-size:11px;line-height:1.4') : '')
    + '</tbody></table>'
  // The inbound viewer owns the anchor's style. Colour its contents with an allowed span.
  const coloured = accent ? html.replace(/(<a\b[^>]*>)([\s\S]*?)(<\/a>)/gi,
    `$1<span style="color:${accent};text-decoration:underline">$2</span>$3`) : html
  const bannerText = banner && design.banner
    ? [design.banner.description.trim(), design.banner.link ? `<${design.banner.link}>` : ''].filter(Boolean).join(': ')
    : ''
  return { html: coloured, textBelowDetails: [bannerText, smallPrint].filter(Boolean) }
}
