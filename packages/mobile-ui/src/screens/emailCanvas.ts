/**
 * An email as the canvas draws it: words, pictures, boxes and rows, every colour (CSS) and size (the email's own
 * pixels) already decided by the host.
 */
export type NessieEmailAlign = 'left' | 'center' | 'right'
export type NessieEmailFace = 'body' | 'heading' | 'serif' | 'mono'
/** Top, right, bottom, left. */
export type NessieEmailEdges = [number, number, number, number]
/** Words typed over in place: which of the block's fields they are, the most it takes, whether it is rich text. */
export type NessieEmailEdit = { field: string; limit: number; rich: boolean }

export type NessieEmailRun = {
  text: string; color?: string; face?: NessieEmailFace; italic?: boolean; size?: number; strike?: boolean
  underline?: boolean; weight?: number
}
export type NessieEmailParagraph = {
  align?: NessieEmailAlign; before: number; indent: number; marker?: string; quote?: boolean; runs: NessieEmailRun[]
}
export type NessieEmailText = {
  kind: 'text'; align: NessieEmailAlign; color: string; edit?: NessieEmailEdit; face: NessieEmailFace
  letterSpacing: number; lineHeight: number; paragraphs: NessieEmailParagraph[]; phoneSize?: number; size: number
  uppercase: boolean; weight: number
}
/** `source` is the host's name for a picture; null is a place still waiting for one. */
export type NessieEmailPicture = {
  kind: 'picture'; align: NessieEmailAlign; alt: string; height: number | null; maxWidth: number | null
  radius: number; ratio: number | null; share: number; source: string | null; square: number | null
}
export type NessieEmailButton = {
  kind: 'button'; align: NessieEmailAlign; background: string | null; border: string | null; color: string
  edit?: NessieEmailEdit; full: boolean; label: string; paddingX: number; paddingY: number; radius: number
  size: number
}
export type NessieEmailRule = {
  kind: 'rule'; align: NessieEmailAlign; color: string; length: number | null; share: number; thickness: number
}
/** A surface around what it holds. `minHeight` counts its padding. */
export type NessieEmailFrame = {
  background: { source: string | null; veil: string; veilOpacity: number } | null
  border: { color: string; dashed: boolean; width: number } | null
  fill: string | null; minHeight: number; nodes: NessieEmailNode[]; padding: NessieEmailEdges
  phonePadding?: NessieEmailEdges; radius: number; valign: 'top' | 'middle' | 'bottom'
}
/** `hug` is as wide as what it holds; `width` a fixed one. */
export type NessieEmailBox = {
  kind: 'box'; align: NessieEmailAlign; frame: NessieEmailFrame; hug: boolean; width: number | null
}
export type NessieEmailCell = { frame: NessieEmailFrame; size: number; width: 'share' | 'fixed' | 'fill' | 'hug' }
export type NessieEmailRow = {
  kind: 'row'; align: NessieEmailAlign; cells: NessieEmailCell[]; flip: boolean; gapShare: number; hug: boolean
  phone: 'stack' | 'keep' | 'pair'; stackGap: number
}
/** A place that holds blocks of its own; `refuses` names the types that may not go there. */
export type NessieEmailSlot = { kind: 'slot'; blocks: NessieEmailBlock[]; id: string; refuses: string[] }
export type NessieEmailNode = NessieEmailText | NessieEmailPicture | NessieEmailButton | NessieEmailRule
  | { kind: 'space'; height: number } | NessieEmailBox | NessieEmailRow | NessieEmailSlot

/** One thing a person can select. `wide` reaches from edge to edge; no nodes means it takes no room when sent. */
export type NessieEmailBlock = { id: string; type: string; wide: boolean; nodes: NessieEmailNode[] }
export type NessieEmailFont = { family: string; category: string }
export type NessieEmailPage = {
  background: string; blocks: NessieEmailBlock[]; bodyFont: NessieEmailFont; cardColor: string
  cardPadding: number; cardPaddingPhone: number; cardRadius: number; footer: NessieEmailText
  footerPaddingX: number; gap: number; headingFont: NessieEmailFont; marginX: number; marginY: number
  phoneWidth: number; width: number
}
/** Where a block goes: the place it is held in (`root` is the email) and how many blocks of it stay before. */
export type NessieEmailPlace = { slot: string; index: number }
/** How wide the reader's screen is taken to be. */
export type NessieEmailWidth = 'phone' | 'wide'

/** How much smaller the email is drawn to fit; never larger than it is sent. */
export const emailScale = (available: number, width: number): number =>
  available > 0 && width > 0 ? Math.min(1, available / width) : 1

/** The width the whole email takes, its margins included. */
export const emailReach = (page: NessieEmailPage, width: NessieEmailWidth): number =>
  width === 'phone' ? page.phoneWidth : page.width + page.marginX * 4

/**
 * The space round each block of the card. A wide one meets its neighbours and the card's edges; any other keeps
 * the card's padding at the sides, the gap under the block before it, and the padding where a wide one follows.
 */
export function emailRowSpaces(wide: readonly boolean[], padding: number, gap: number) {
  return wide.map((isWide, index) => {
    if (isWide) return { top: 0, bottom: 0, side: 0 }
    const first = index === 0 || wide[index - 1]
    const last = index === wide.length - 1 || wide[index + 1]
    return { top: first ? padding : gap, bottom: last ? padding : 0, side: padding }
  })
}

function wordsOf(nodes: readonly NessieEmailNode[]): string[] {
  return nodes.flatMap((node) => {
    switch (node.kind) {
      case 'text': return node.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))
      case 'button': return [node.label]
      case 'picture': return [node.alt]
      case 'box': return wordsOf(node.frame.nodes)
      case 'row': return node.cells.flatMap((cell) => wordsOf(cell.frame.nodes))
      default: return []
    }
  })
}

/** The first words in a block, so a screen reader tells blocks of one kind apart. */
export const emailWords = (block: NessieEmailBlock): string =>
  wordsOf(block.nodes).map((words) => words.trim().replace(/\s+/g, ' ')).filter(Boolean).join(', ')
