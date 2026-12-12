import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Dictionary } from '@puckeditor/core'
import {
  NEWSLETTER_BLOCK_TYPES, NEWSLETTER_FOOTER_WORDS, NEWSLETTER_SOCIAL_NETWORKS, UiLanguageSchema, newsletterSocialName,
  type NewsletterSocialNetwork,
} from '@nessie/schemas'

import { newsletterPlaceholders } from '../email/placeholders'
import { BLOCK_GROUPS, BLOCK_KEYS } from './block-catalogue'
import type { BuilderWords } from './builder-config'

export { BLOCK_KEYS } from './block-catalogue'

/**
 * Every word the builder shows, in the reader's language: the block and
 * setting names for its configuration, and Puck's own built-in strings
 * (`dictionary`), so nothing on the screen is left in English.
 */
export const useBuilderWords = (teamName: string): { dictionary: Dictionary; words: BuilderWords } => {
  const { i18n, t } = useTranslation('commsNewsletter')
  return useMemo(() => {
    const language = UiLanguageSchema.safeParse(i18n.language)
    // The footer is drawn as it will be sent: in the sender's language, from the one table the sender reads.
    const reader = language.success ? language.data : 'en-GB'
    const footer = NEWSLETTER_FOOTER_WORDS[reader]
    // A network is called what the sent email calls it: its own name, or the reader's word for a website or email.
    const network = (value: string) => ((NEWSLETTER_SOCIAL_NETWORKS as readonly string[]).includes(value)
      ? newsletterSocialName(value as NewsletterSocialNetwork, reader) : value)
    const named = (text: string) => text.replaceAll('{{team}}', teamName)
    const words: BuilderWords = {
      blocks: Object.fromEntries(NEWSLETTER_BLOCK_TYPES.map((type) =>
        [type, t(`builder.blocks.${BLOCK_KEYS[type]}.name`)])) as BuilderWords['blocks'],
      categories: Object.fromEntries(BLOCK_GROUPS.map((group) =>
        [group, t(`builder.categories.${group}`)])) as BuilderWords['categories'],
      footer: {
        because: named(footer.because),
        unsubscribe: named(footer.unsubscribe),
        unsubscribeAll: named(footer.unsubscribeAll),
      },
      placeholders: newsletterPlaceholders(t),
      settings: {
        automatic: t('builder.choices.automatic'),
        choice: (list, value) => (list === 'network' ? network(value) : t(`builder.choices.${list}.${value}`)),
        field: (label) => t(`builder.fields.${label}`),
        item: (index) => t('builder.fields.item', { index }),
        linkPlaceholder: t('builder.settings.urlPlaceholder'),
        no: t('builder.choices.no'),
        yes: t('builder.choices.yes'),
      },
      style: {
        accentColor: t('builder.style.accentColor'), backgroundColor: t('builder.style.backgroundColor'),
        buttonShape: t('builder.style.buttonShape'), cardColor: t('builder.style.cardColor'),
        fontFamily: t('builder.style.font'), headingFontFamily: t('builder.style.headingFont'),
        textColor: t('builder.style.textColor'),
      },
    }
    const dictionary: Dictionary = {
      'action-delete': t('builder.actions.remove'),
      'action-duplicate': t('builder.actions.duplicate'),
      'action-selectparent': t('builder.actions.selectParent'),
      'field-richtext-align-center': t('builder.richText.alignCenter'),
      'field-richtext-align-left': t('builder.richText.alignLeft'),
      'field-richtext-align-right': t('builder.richText.alignRight'),
      'field-richtext-alignselect-center': t('builder.choices.align.center'),
      'field-richtext-alignselect-left': t('builder.choices.align.left'),
      'field-richtext-alignselect-right': t('builder.choices.align.right'),
      'field-richtext-blockquote': t('builder.richText.quote'),
      'field-richtext-bold': t('builder.richText.bold'),
      'field-richtext-italic': t('builder.richText.italic'),
      'field-richtext-list-bullet': t('builder.richText.bulletList'),
      'field-richtext-list-ordered': t('builder.richText.numberedList'),
      'field-richtext-listselect-bullet': t('builder.richText.bulletList'),
      'field-richtext-listselect-ordered': t('builder.richText.numberedList'),
      'field-richtext-select': t('builder.richText.select'),
      'field-richtext-strikethrough': t('builder.richText.strike'),
      'field-richtext-underline': t('builder.richText.underline'),
      'label-component': t('builder.outline.block'),
      'label-page': t('builder.style.title'),
      'loader-loading': t('builder.loading'),
      'outline-empty': t('builder.outline.empty'),
      'outline-header-collapseall': t('builder.outline.collapseAll'),
      'outline-header-title': t('builder.outline.title'),
      'outline-item-collapse': t('builder.outline.collapse'),
      'outline-item-delete': t('builder.actions.remove'),
      'outline-item-duplicate': t('builder.actions.duplicate'),
      'outline-item-expand': t('builder.outline.expand'),
    }
    return { dictionary, words }
  }, [i18n.language, t, teamName])
}
