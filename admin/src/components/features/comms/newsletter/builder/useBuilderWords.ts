import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Dictionary } from '@puckeditor/core'
import { NEWSLETTER_FOOTER_WORDS, UiLanguageSchema, type NewsletterBlockType } from '@nessie/schemas'

import type { BuilderWords } from './builder-config'

export const BLOCK_KEYS: Record<NewsletterBlockType, string> = {
  Button: 'button', Columns: 'columns', Divider: 'divider', Heading: 'heading', Logo: 'logo', Picture: 'image',
  Section: 'section', Spacer: 'spacer', Text: 'text',
}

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
    const footer = NEWSLETTER_FOOTER_WORDS[language.success ? language.data : 'en-GB']
    const named = (text: string) => text.replaceAll('{{team}}', teamName)
    const words: BuilderWords = {
      align: {
        center: t('builder.settings.aligns.center'), label: t('builder.settings.align'),
        left: t('builder.settings.aligns.left'), right: t('builder.settings.aligns.right'),
      },
      blocks: {
        Button: t('builder.blocks.button.name'), Columns: t('builder.blocks.columns.name'),
        Divider: t('builder.blocks.divider.name'), Heading: t('builder.blocks.heading.name'),
        Logo: t('builder.blocks.logo.name'), Picture: t('builder.blocks.image.name'),
        Section: t('builder.blocks.section.name'), Spacer: t('builder.blocks.spacer.name'),
        Text: t('builder.blocks.text.name'),
      },
      button: {
        label: t('builder.settings.label'), url: t('builder.settings.url'), urlPlaceholder: t('builder.settings.urlPlaceholder'),
      },
      categories: { content: t('builder.categories.content'), layout: t('builder.categories.layout') },
      columns: {
        equal: t('builder.settings.columnLayouts.equal'), label: t('builder.settings.columnLayout'),
        thirds: t('builder.settings.columnLayouts.thirds'),
        wideLeft: t('builder.settings.columnLayouts.wideLeft'), wideRight: t('builder.settings.columnLayouts.wideRight'),
      },
      footer: {
        because: named(footer.because),
        unsubscribe: named(footer.unsubscribe),
        unsubscribeAll: named(footer.unsubscribeAll),
      },
      heading: {
        large: t('builder.settings.levels.h1'), level: t('builder.settings.level'),
        small: t('builder.settings.levels.h2'), text: t('builder.settings.text'),
      },
      logo: { size: t('builder.settings.size') },
      picture: {
        alt: t('builder.settings.alt'), altHelp: t('builder.settings.altPlaceholder'),
        choose: t('builder.blocks.image.name'), full: t('builder.settings.widths.full'),
        half: t('builder.settings.widths.half'), link: t('builder.settings.link'), width: t('builder.settings.width'),
      },
      placeholders: {
        button: t('builder.placeholders.button'), heading: t('builder.placeholders.heading'),
        text: t('builder.placeholders.text'),
      },
      section: { background: t('builder.settings.background') },
      size: { lg: t('builder.settings.sizes.lg'), md: t('builder.settings.sizes.md'), sm: t('builder.settings.sizes.sm') },
      spacer: { height: t('builder.settings.height') },
      style: {
        accentColor: t('builder.style.accentColor'), backgroundColor: t('builder.style.backgroundColor'),
        fontFamily: t('builder.style.font'), textColor: t('builder.style.textColor'),
      },
      text: { body: t('builder.settings.text') },
    }
    const dictionary: Dictionary = {
      'action-delete': t('builder.actions.remove'),
      'action-duplicate': t('builder.actions.duplicate'),
      'action-selectparent': t('builder.actions.selectParent'),
      'field-richtext-align-center': t('builder.richText.alignCenter'),
      'field-richtext-align-left': t('builder.richText.alignLeft'),
      'field-richtext-align-right': t('builder.richText.alignRight'),
      'field-richtext-alignselect-center': t('builder.settings.aligns.center'),
      'field-richtext-alignselect-left': t('builder.settings.aligns.left'),
      'field-richtext-alignselect-right': t('builder.settings.aligns.right'),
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
