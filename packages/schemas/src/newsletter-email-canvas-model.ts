/**
 * An email reduced to what a native screen draws: words, pictures, boxes and
 * rows, every colour and size already worked out. The phone apps' canvas
 * (`NessieEmailCanvas` in `packages/mobile-ui`) takes this shape and knows
 * nothing of newsletters, so the rules that decide how an email looks stay in
 * one place (docs/standards/newsletter.md → "The email on a phone").
 */

export type EmailCanvasAlign = 'center' | 'left' | 'right'
export type EmailCanvasValign = 'bottom' | 'middle' | 'top'
/** Which of the email's two families words are set in, or a plain serif or fixed-width face. */
export type EmailCanvasFace = 'body' | 'heading' | 'mono' | 'serif'
/** Top, right, bottom, left, in the email's own pixels. */
export type EmailCanvasEdges = [number, number, number, number]

/** A run of words; what it leaves out is as its text node says. */
export type EmailCanvasRun = {
  color?: string
  face?: EmailCanvasFace
  italic?: boolean
  size?: number
  strike?: boolean
  text: string
  underline?: boolean
  weight?: number
}

export type EmailCanvasParagraph = {
  align?: EmailCanvasAlign
  /** The space above it. */
  before: number
  /** How far it is set in, its marker and the bar of a quotation included. */
  indent: number
  marker?: string
  quote?: boolean
  runs: EmailCanvasRun[]
}

/** Words a person may type over in place: `field` is the setting they are, `rich` that it is rich text. */
export type EmailCanvasEdit = { field: string; limit: number; rich: boolean }

export type EmailCanvasText = {
  align: EmailCanvasAlign
  color: string
  edit?: EmailCanvasEdit
  face: EmailCanvasFace
  kind: 'text'
  /** Space between letters, in pixels. */
  letterSpacing: number
  lineHeight: number
  paragraphs: EmailCanvasParagraph[]
  phoneSize?: number
  size: number
  uppercase: boolean
  weight: number
}

/** `source` names a picture the app fetches; null is a place still waiting for one. */
export type EmailCanvasPicture = {
  align: EmailCanvasAlign
  alt: string
  /** Set, the picture is this tall and as wide as it comes: a logo. */
  height: number | null
  kind: 'picture'
  /** The widest it is drawn, whatever room it has. */
  maxWidth: number | null
  radius: number
  /** Width over height where it is known before the picture arrives. */
  ratio: number | null
  share: number
  source: string | null
  /** Set, a square of this size, the picture cropped to it: a portrait, an icon. */
  square: number | null
}

export type EmailCanvasButton = {
  align: EmailCanvasAlign
  background: string | null
  border: string | null
  color: string
  edit?: EmailCanvasEdit
  full: boolean
  kind: 'button'
  label: string
  paddingX: number
  paddingY: number
  radius: number
  size: number
}

/** `length` is pixels where it is set, else `share` of the room. */
export type EmailCanvasRule = {
  align: EmailCanvasAlign; color: string; kind: 'rule'; length: number | null; share: number; thickness: number
}

export type EmailCanvasSpace = { height: number; kind: 'space' }

/** A surface around what it holds: its fill or picture, outline, corners and margins. */
export type EmailCanvasFrame = {
  background: { source: string | null; veil: string; veilOpacity: number } | null
  border: { color: string; dashed: boolean; width: number } | null
  fill: string | null
  /** The least height, margins included. */
  minHeight: number
  nodes: EmailCanvasNode[]
  padding: EmailCanvasEdges
  /** The margins on a phone where they differ. */
  phonePadding?: EmailCanvasEdges
  radius: number
  valign: EmailCanvasValign
}

/** `width` in pixels where it is set; `hug` is as wide as what it holds. */
export type EmailCanvasBox = {
  align: EmailCanvasAlign; frame: EmailCanvasFrame; hug: boolean; kind: 'box'; width: number | null
}

/** A cell's width: a share of the row, pixels, what is left over, or what it holds. */
export type EmailCanvasCell = { frame: EmailCanvasFrame; size: number; width: 'fill' | 'fixed' | 'hug' | 'share' }

export type EmailCanvasRow = {
  align: EmailCanvasAlign
  cells: EmailCanvasCell[]
  /** On a wide screen the cells run right to left. */
  flip: boolean
  /** The gap between cells, as a share of the row. */
  gapShare: number
  /** As wide as its cells, not as the room. */
  hug: boolean
  kind: 'row'
  /** What a phone does with the cells: one under another, side by side, or two across. */
  phone: 'keep' | 'pair' | 'stack'
  /** The gap between cells one under another. */
  stackGap: number
}

/** A place that holds blocks of its own; `refuses` names the kinds that may not go there. */
export type EmailCanvasSlot = { blocks: EmailCanvasBlock[]; id: string; kind: 'slot'; refuses: string[] }

export type EmailCanvasNode = EmailCanvasBox | EmailCanvasButton | EmailCanvasPicture | EmailCanvasRow | EmailCanvasRule
  | EmailCanvasSlot | EmailCanvasSpace | EmailCanvasText

/** `wide` runs from one edge of the email to the other. A block with no nodes is left out of the email. */
export type EmailCanvasBlock = { id: string; nodes: EmailCanvasNode[]; type: string; wide: boolean }

export type EmailCanvasFont = { category: string; family: string }

export type EmailCanvasPage = {
  background: string
  blocks: EmailCanvasBlock[]
  bodyFont: EmailCanvasFont
  cardColor: string
  cardPadding: number
  cardPaddingPhone: number
  cardRadius: number
  footer: EmailCanvasText
  footerPaddingX: number
  gap: number
  headingFont: EmailCanvasFont
  marginX: number
  marginY: number
  phoneWidth: number
  width: number
}

export const EMAIL_CANVAS_NO_EDGES: EmailCanvasEdges = [0, 0, 0, 0]

export const canvasFrame = (nodes: EmailCanvasNode[], look: Partial<EmailCanvasFrame> = {}): EmailCanvasFrame => ({
  background: null, border: null, fill: null, minHeight: 0, nodes, padding: EMAIL_CANVAS_NO_EDGES, radius: 0,
  valign: 'top', ...look,
})

export const canvasBox = (
  nodes: EmailCanvasNode[],
  look: Partial<EmailCanvasFrame> = {},
  place: Partial<Pick<EmailCanvasBox, 'align' | 'hug' | 'width'>> = {},
): EmailCanvasBox => ({ align: 'left', frame: canvasFrame(nodes, look), hug: false, kind: 'box', width: null, ...place })

export const canvasSpace = (height: number): EmailCanvasSpace => ({ height, kind: 'space' })

export const canvasCell = (
  width: EmailCanvasCell['width'],
  size: number,
  nodes: EmailCanvasNode[],
  look: Partial<EmailCanvasFrame> = {},
): EmailCanvasCell => ({ frame: canvasFrame(nodes, look), size, width })

export const canvasRow = (cells: EmailCanvasCell[], look: Partial<Omit<EmailCanvasRow, 'cells' | 'kind'>> = {}): EmailCanvasRow => ({
  align: 'left', cells, flip: false, gapShare: 0, hug: false, kind: 'row', phone: 'keep', stackGap: 0, ...look,
})
