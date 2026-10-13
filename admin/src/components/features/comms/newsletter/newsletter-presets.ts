import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { PRESET_IDS, PRESET_WORDS, presetTemplates, type PresetCopy } from './email-templates'
import { newsletterActions } from './newsletter-store'

/**
 * Nessie's preset templates are written in the reader's language, so they are
 * built from the catalog and handed to the store whenever the language
 * changes. Every Newsletter page calls this once.
 */
export const usePresetTemplates = (): void => {
  const { i18n, t } = useTranslation('commsNewsletter')
  useEffect(() => {
    const copy = Object.fromEntries(PRESET_IDS.map((id) => [
      id, Object.fromEntries(PRESET_WORDS[id].map((word) => [word, t(`templates.copy.${id}.${word}`)])),
    ])) as PresetCopy
    const names = Object.fromEntries(PRESET_IDS.map((id) => [id, t(`templates.names.${id}`)])) as Record<
      (typeof PRESET_IDS)[number], string>
    newsletterActions.setPresets(presetTemplates(copy, {
      button: t('builder.placeholders.button'), heading: t('builder.placeholders.heading'), text: t('builder.placeholders.text'),
    }, names))
  }, [i18n.language, t])
}
