import { DEFAULT_STYLE, newBlock, type EmailBlock, type EmailDocument } from './email-blocks'
import type { EmailTemplate } from './newsletter-model'

/**
 * Nessie's starting points. Each is a whole email a small business sends —
 * an announcement, an invitation, a product update, a monthly digest, a plain
 * letter — with the team's logo already in place, so the first campaign is
 * mostly a matter of changing the words.
 */

export const PRESET_IDS = ['announcement', 'event', 'productUpdate', 'monthlyDigest', 'plainLetter'] as const
export type PresetId = (typeof PRESET_IDS)[number]

/** The translated words a preset is built from. */
export type PresetCopy = Record<PresetId, { body: string; button?: string; heading: string; second?: string }>

/** Which words each preset has, so the catalog carries no empty lines. */
export const PRESET_WORDS: Record<PresetId, ReadonlyArray<'body' | 'button' | 'heading' | 'second'>> = {
  announcement: ['heading', 'body', 'button'],
  event: ['heading', 'body', 'button', 'second'],
  monthlyDigest: ['heading', 'body', 'button', 'second'],
  plainLetter: ['heading', 'body', 'second'],
  productUpdate: ['heading', 'body', 'button', 'second'],
}

/** The words a fresh block carries until a person replaces them. */
export type BlockPlaceholders = { button: string; heading: string; text: string }

const block = <T extends EmailBlock['type']>(
  type: T,
  placeholders: BlockPlaceholders,
  patch: Partial<Extract<EmailBlock, { type: T }>> = {},
): EmailBlock => ({ ...newBlock(type, placeholders), ...patch } as EmailBlock)

export const presetDocument = (id: PresetId, copy: PresetCopy, placeholders: BlockPlaceholders): EmailDocument => {
  const words = copy[id]
  const style = { ...DEFAULT_STYLE }
  const logo = block('logo', placeholders)
  switch (id) {
    case 'announcement':
      return { blocks: [
        logo,
        block('heading', placeholders, { align: 'center', level: 1, text: words.heading }),
        block('image', placeholders),
        block('text', placeholders, { align: 'center', text: words.body }),
        block('button', placeholders, { label: words.button ?? placeholders.button }),
      ], style }
    case 'event':
      return { blocks: [
        logo,
        block('image', placeholders),
        block('heading', placeholders, { level: 1, text: words.heading }),
        block('text', placeholders, { text: words.body }),
        block('columns', placeholders, {
          left: [block('heading', placeholders, { level: 2, text: words.second ?? '' })],
          right: [block('button', placeholders, { align: 'left', label: words.button ?? placeholders.button })],
        }),
      ], style: { ...style, accentColor: '#0f766e' } }
    case 'productUpdate':
      return { blocks: [
        logo,
        block('heading', placeholders, { level: 1, text: words.heading }),
        block('text', placeholders, { text: words.body }),
        block('columns', placeholders, {
          left: [block('image', placeholders, { width: 'full' })],
          right: [
            block('heading', placeholders, { level: 2, text: words.second ?? '' }),
            block('button', placeholders, { align: 'left', label: words.button ?? placeholders.button }),
          ],
        }),
      ], style }
    case 'monthlyDigest':
      return { blocks: [
        logo,
        block('heading', placeholders, { level: 1, text: words.heading }),
        block('text', placeholders, { text: words.body }),
        block('divider', placeholders),
        block('heading', placeholders, { level: 2, text: words.second ?? '' }),
        block('text', placeholders, { text: placeholders.text }),
        block('divider', placeholders),
        block('button', placeholders, { align: 'left', label: words.button ?? placeholders.button }),
      ], style: { ...style, accentColor: '#b45309', fontFamily: 'Merriweather' } }
    case 'plainLetter':
      return { blocks: [
        block('text', placeholders, { text: words.heading }),
        block('text', placeholders, { text: words.body }),
        block('text', placeholders, { text: words.second ?? '' }),
      ], style: { ...style, backgroundColor: '#ffffff', fontFamily: 'Source Serif 4' } }
  }
}

export const presetTemplates = (copy: PresetCopy, placeholders: BlockPlaceholders, names: Record<PresetId, string>)
  : EmailTemplate[] =>
  PRESET_IDS.map((id) => ({
    content: presetDocument(id, copy, placeholders),
    id: `preset:${id}`,
    name: names[id],
    origin: 'preset',
    savedAt: null,
  }))
