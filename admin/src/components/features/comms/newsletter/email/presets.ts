import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_DEFAULT_STYLE,
  escapeNewsletterHtml,
  newNewsletterBlock,
  type NewsletterBlock,
  type NewsletterBlockPlaceholders,
  type NewsletterBlockType,
  type NewsletterEmailDocument,
  type NewsletterLeafBlock,
} from '@nessie/schemas'

/**
 * Nessie's starting points. Each is a whole email a small business sends —
 * an announcement, an invitation, a product update, a monthly digest, a plain
 * letter — with the team's logo already in place, so the first campaign is
 * mostly a matter of changing the words. They are written in the reader's
 * language, so they are built here from the catalog and sent to the server as
 * a new campaign's content; the team's own saved templates come from the API.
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

type PropsOf<Type extends NewsletterBlockType> = Extract<NewsletterBlock, { type: Type }>['props']

const paragraph = (text: string, align?: 'center'): string =>
  `<p${align ? ` style="text-align: ${align};"` : ''}>${escapeNewsletterHtml(text)}</p>`

export const presetDocument = (
  id: PresetId,
  copy: PresetCopy,
  placeholders: NewsletterBlockPlaceholders,
): NewsletterEmailDocument => {
  const words = copy[id]
  // A fresh block of a kind with some of its settings changed; the kind fixes which settings exist.
  const make = <Type extends NewsletterBlockType>(type: Type, patch: Partial<Omit<PropsOf<Type>, 'id'>> = {}) => {
    const fresh = newNewsletterBlock(type, placeholders)
    return { props: { ...fresh.props, ...patch }, type: fresh.type } as NewsletterBlock
  }
  const leaf = <Type extends Exclude<NewsletterBlockType, 'Columns' | 'Section'>>(
    type: Type, patch: Partial<Omit<PropsOf<Type>, 'id'>> = {},
  ) => make(type, patch) as NewsletterLeafBlock
  const style = { ...NEWSLETTER_DEFAULT_STYLE }
  const button = words.button ?? placeholders.button
  switch (id) {
    case 'announcement':
      return {
        content: [
          make('Logo'),
          make('Heading', { align: 'center', text: words.heading }),
          make('Picture'),
          make('Text', { html: paragraph(words.body, 'center') }),
          make('Button', { label: button }),
        ],
        root: { props: style },
      }
    case 'event':
      return {
        content: [
          make('Logo'),
          make('Picture'),
          make('Heading', { text: words.heading }),
          make('Text', { html: paragraph(words.body) }),
          make('Columns', {
            layout: 'wideLeft',
            left: [leaf('Heading', { level: 'h2', text: words.second ?? '' })],
            right: [leaf('Button', { align: 'left', label: button })],
          }),
        ],
        root: { props: { ...style, accentColor: '#0f766e' } },
      }
    case 'productUpdate':
      return {
        content: [
          make('Logo'),
          make('Heading', { text: words.heading }),
          make('Text', { html: paragraph(words.body) }),
          make('Columns', {
            left: [leaf('Picture')],
            right: [
              leaf('Heading', { level: 'h2', text: words.second ?? '' }),
              leaf('Button', { align: 'left', label: button }),
            ],
          }),
        ],
        root: { props: style },
      }
    case 'monthlyDigest':
      return {
        content: [
          make('Logo'),
          make('Heading', { text: words.heading }),
          make('Text', { html: paragraph(words.body) }),
          make('Divider'),
          make('Heading', { level: 'h2', text: words.second ?? '' }),
          make('Text', { html: paragraph(placeholders.text) }),
          make('Divider'),
          make('Button', { align: 'left', label: button }),
        ],
        root: { props: { ...style, accentColor: '#b45309', fontFamily: 'Merriweather' } },
      }
    case 'plainLetter':
      return {
        content: [
          make('Text', {
            html: [words.heading, words.body, words.second ?? ''].filter(Boolean).map((line) => paragraph(line)).join(''),
          }),
        ],
        root: { props: { ...style, backgroundColor: '#ffffff', fontFamily: 'Source Serif 4' } },
      }
  }
}

export type NewsletterPreset = { content: NewsletterEmailDocument; id: PresetId; name: string }

/** Nessie's presets in the reader's language, rebuilt when the language changes. */
export const useNewsletterPresets = (): NewsletterPreset[] => {
  const { i18n, t } = useTranslation('commsNewsletter')
  return useMemo(() => {
    const copy = Object.fromEntries(PRESET_IDS.map((id) => [
      id, Object.fromEntries(PRESET_WORDS[id].map((word) => [word, t(`templates.copy.${id}.${word}`)])),
    ])) as PresetCopy
    const placeholders = {
      button: t('builder.placeholders.button'),
      heading: t('builder.placeholders.heading'),
      text: t('builder.placeholders.text'),
    }
    return PRESET_IDS.map((id) => ({
      content: presetDocument(id, copy, placeholders), id, name: t(`templates.names.${id}`),
    }))
    // The catalog is read through `t`, whose identity follows the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `i18n.language` names the catalog `t` reads.
  }, [i18n.language, t])
}
