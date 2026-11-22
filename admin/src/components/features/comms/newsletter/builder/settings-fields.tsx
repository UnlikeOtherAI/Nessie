import type { Field, Fields } from '@puckeditor/core'

import { CHOICES, NUMBER_CHOICES, freshItem, type ChoiceList, type Setting } from './block-settings'
import { choiceField } from './fields/ChoiceField'
import { AutomaticColorField, ColorField } from './fields/ColorField'
import { PictureField } from './fields/PictureField'
import { renderInlineTextMenu, renderTextMenu } from './rich-text-menu'

/**
 * The fields Puck shows for a block, made from its declared settings
 * (`block-settings.ts`): a line of text, several lines, a choice from the
 * contract's own list, a colour that can go back to automatic, a number,
 * yes or no, a picture, or a list of items with a summary each.
 */

/** The words a setting is shown in, translated. */
export type SettingWords = {
  /** A choice nobody made, whose look is worked out where the block sits. */
  automatic: string
  choice: (list: ChoiceList, value: string) => string
  field: (label: string) => string
  /** A list item with nothing in its summary yet: "Item 2". */
  item: (index: number) => string
  linkPlaceholder: string
  no: string
  yes: string
}

const choiceOptions = (setting: Extract<Setting, { kind: 'choice' }>, words: SettingWords) => {
  const listed = CHOICES[setting.list].map((value) => ({
    label: NUMBER_CHOICES.has(setting.list) ? String(value) : words.choice(setting.list, String(value)),
    value,
  }))
  // An optional choice without a fallback offers Automatic: the stored block leaves it out.
  return setting.optional && setting.fallback === undefined
    ? [{ label: words.automatic, value: undefined }, ...listed] : listed
}

/** The key Puck edits a setting under: a picture's field writes `pictureId` and, with it, `stockId`. */
const fieldKey = (setting: Setting): string => (setting.kind === 'picture' ? 'pictureId' : setting.key)

const summaryOf = (settings: readonly Setting[], key: string, words: SettingWords) => {
  const summary = settings.find((setting) => setting.key === key)
  return (item: Record<string, unknown>, index = 0): string => {
    const value = item[key]
    if (summary?.kind === 'choice' && typeof value === 'string') return words.choice(summary.list, value)
    return typeof value === 'string' && value.trim() ? value.trim() : words.item(index + 1)
  }
}

export const settingField = (setting: Setting, words: SettingWords): Field => {
  const label = words.field(setting.label)
  switch (setting.kind) {
    case 'text': return { contentEditable: setting.inline ?? false, label, type: 'text' }
    case 'lines': return { label, type: 'textarea' }
    case 'link': return { label, placeholder: words.linkPlaceholder, type: 'text' }
    case 'richtext': return {
      contentEditable: true,
      label,
      // Only what `NEWSLETTER_RICH_TEXT` keeps: the server drops anything else on save.
      options: { code: false, codeBlock: false, heading: false, horizontalRule: false },
      renderInlineMenu: renderInlineTextMenu,
      renderMenu: renderTextMenu,
      type: 'richtext',
    }
    case 'choice': return { label, render: choiceField(choiceOptions(setting, words), setting.fallback), type: 'custom' }
    case 'yesno': return {
      label,
      render: choiceField([{ label: words.yes, value: true }, { label: words.no, value: false }], false),
      type: 'custom',
    }
    case 'colour': return { label, render: setting.automatic ? AutomaticColorField : ColorField, type: 'custom' }
    case 'number': return { label, max: setting.max, min: setting.min, step: 1, type: 'number' }
    case 'picture': return { label, render: PictureField, type: 'custom' }
    case 'pair': return { label, objectFields: settingFields(setting.item, words), type: 'object' }
    case 'list': return {
      arrayFields: settingFields(setting.item, words),
      defaultItemProps: freshItem(setting.item),
      getItemSummary: summaryOf(setting.item, setting.summary, words),
      label,
      max: setting.max,
      type: 'array',
    }
  }
}

export const settingFields = (settings: readonly Setting[], words: SettingWords): Fields =>
  Object.fromEntries(settings.map((setting) => [fieldKey(setting), settingField(setting, words)]))

/**
 * A block's props as the contract takes them, after a field changed them: a
 * table's header row, half filled in, has both its words or neither.
 */
export const settleProps = <Props extends Record<string, unknown>>(
  settings: readonly Setting[],
  props: Props,
): Props => {
  const pairs = settings.filter((setting) => setting.kind === 'pair')
  if (pairs.length === 0) return props
  const next: Record<string, unknown> = { ...props }
  for (const pair of pairs) {
    const value = next[pair.key] as Record<string, unknown> | undefined
    if (!value) continue
    const filled = Object.fromEntries(pair.item.map((item) => [item.key, typeof value[item.key] === 'string'
      ? value[item.key] : '']))
    next[pair.key] = Object.values(filled).some((word) => String(word).trim()) ? filled : undefined
  }
  return next as Props
}
