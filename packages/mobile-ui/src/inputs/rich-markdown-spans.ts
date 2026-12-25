export const richTextCommands = [
  'bold', 'italic', 'heading2', 'heading3', 'bulletList', 'numberedList', 'quote', 'inlineCode', 'codeBlock', 'link',
] as const

export type NessieRichTextCommand = typeof richTextCommands[number]
export type RichSelection = { start: number; end: number }
/** `continues` is the marker the next word still takes: a space typed after bold words stands outside them. */
export type RichEdit = { source: string; selection: RichSelection; continues?: string | undefined }
export type Style = NessieRichTextCommand | 'media' | 'escape'
export type Span = { style: Style; outer: RichSelection; inner: RichSelection }

export const inlineMarkers: Partial<Record<NessieRichTextCommand, string>> = {
  bold: '**', italic: '*', inlineCode: '`',
}

export const lineStyles: Style[] = ['heading2', 'heading3', 'bulletList', 'numberedList', 'quote']
export const units: Style[] = ['link', 'media']

export function range(start: number, end = start): RichSelection {
  return { start, end }
}

export function markerOf(style: Style): string | undefined {
  return style === 'media' || style === 'escape' ? undefined : inlineMarkers[style]
}

export function holds(outer: RichSelection, inner: RichSelection): boolean {
  return outer.start <= inner.start && inner.end <= outer.end
}
