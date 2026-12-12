import { escapeNewsletterHtml as escape } from './newsletter-email.js'

/** A picture in a presentation cell, with dimensions for Outlook and a responsive width. */
export const renderEmailPictureCell = (input: {
  src: string
  description: string
  width: number
  height?: number
  href?: string
  halfWidth?: boolean
  /** The share of the room the picture takes, as CSS; `halfWidth` is `50%`, and left out it fills the room. */
  share?: string
  /** The corners in pixels; four when nobody says. */
  radius?: number
  /** A class for the cell's table: a newsletter's stylesheet widens a column's picture on a phone by it. */
  className?: string
}): string => {
  const { src, width, height, description, href, halfWidth } = input
  const dimensions = height === undefined ? '' : ` height="${height}"`
  const image = `<img src="${escape(src)}" width="${width}"${dimensions} alt="${escape(description)}" `
    + `style="display:block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:${input.radius ?? 4}px;">`
  const linked = href !== undefined
    ? `<a href="${escape(href)}" target="_blank" style="text-decoration:none;">${image}</a>`
    : image
  return `<table${input.className ? ` class="${input.className}"` : ''} role="presentation" cellpadding="0" cellspacing="0" border="0" width="${width}" `
    + `style="width:${input.share ?? (halfWidth ? '50%' : '100%')};max-width:${width}px;"><tr><td>${linked}</td></tr></table>`
}
