import { SCREEN_BAR_ICONS } from './icons'
import type { ScreenBar, ScreenBarItem, ScreenBarMenuEntry, ScreenBarMessage } from './types'

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const keys = (value: Record<string, unknown>, expected: string[]): boolean =>
  Object.keys(value).length === expected.length && expected.every((key) => Object.hasOwn(value, key))
const nullableString = (value: unknown): boolean => value === null || typeof value === 'string'
const id = (value: unknown): boolean => typeof value === 'string' && value.length > 0
const icon = (value: unknown): boolean => value === null
  || (typeof value === 'string' && Object.hasOwn(SCREEN_BAR_ICONS, value))
const distinctIds = (values: { id: string }[]): boolean =>
  new Set(values.map((value) => value.id)).size === values.length

const menuEntry = (value: unknown): value is ScreenBarMenuEntry => {
  if (!record(value) || !id(value.id)) return false
  if (value.kind === 'separator') return keys(value, ['kind', 'id'])
  if (value.kind === 'note') return keys(value, ['kind', 'id', 'label']) && typeof value.label === 'string'
  return value.kind === 'item'
    && keys(value, ['kind', 'id', 'label', 'icon', 'checked', 'checkbox', 'disabled', 'detail', 'href', 'external'])
    && typeof value.label === 'string' && icon(value.icon)
    && (value.checked === null || typeof value.checked === 'boolean')
    && typeof value.checkbox === 'boolean' && typeof value.disabled === 'boolean'
    && nullableString(value.detail) && nullableString(value.href) && typeof value.external === 'boolean'
}

const BASE_KEYS = ['id', 'label', 'accessibilityLabel', 'icon', 'priority', 'collapse',
  'primary', 'disabled', 'selected', 'tone', 'badge', 'kind']

const item = (value: unknown): value is ScreenBarItem => {
  if (!record(value) || !id(value.id) || typeof value.label !== 'string'
    || !nullableString(value.accessibilityLabel) || !icon(value.icon)
    || typeof value.priority !== 'number' || !Number.isFinite(value.priority)
    || (value.collapse !== 'auto' && value.collapse !== 'never')
    || typeof value.primary !== 'boolean' || typeof value.disabled !== 'boolean'
    || typeof value.selected !== 'boolean' || (value.tone !== null && value.tone !== 'danger')
    || (value.badge !== null && !(typeof value.badge === 'number'
      && Number.isInteger(value.badge) && value.badge >= 0))) return false
  switch (value.kind) {
    case 'button': return keys(value, [...BASE_KEYS, 'submit']) && typeof value.submit === 'boolean'
    case 'link': return keys(value, [...BASE_KEYS, 'href', 'external'])
      && typeof value.href === 'string' && typeof value.external === 'boolean'
    case 'menu': return keys(value, [...BASE_KEYS, 'entries']) && Array.isArray(value.entries)
      && value.entries.every(menuEntry) && distinctIds(value.entries)
    case 'toggle': return keys(value, [...BASE_KEYS, 'checked']) && typeof value.checked === 'boolean'
    case 'account': return keys(value, BASE_KEYS) && value.icon === null
    case 'focus': return keys(value, [...BASE_KEYS, 'checked'])
      && typeof value.checked === 'boolean' && value.icon === null
    default: return false
  }
}

/** The single wire shape. Additional fields and executable values are refused. */
export const parseScreenBar = (value: unknown): ScreenBar | null => {
  if (!record(value) || !keys(value, ['title', 'subtitle', 'leading', 'items'])
    || typeof value.title !== 'string' || !nullableString(value.subtitle)) return null
  const leading = value.leading
  if (leading !== null && !(record(leading) && keys(leading, ['kind', 'label'])
    && (leading.kind === 'back' || leading.kind === 'team') && typeof leading.label === 'string')) return null
  if (!Array.isArray(value.items) || !value.items.every(item) || !distinctIds(value.items)
    || value.items.filter((entry) => entry.primary).length > 1) return null
  return value as ScreenBar
}

export const parseScreenBarMessage = (value: unknown): ScreenBarMessage | null => {
  if (!record(value) || !keys(value, ['type', 'layerKey', 'bar', 'contentGeneration']) || value.type !== 'nessie:screen-bar'
    || !id(value.contentGeneration)
    || !(value.layerKey === null || id(value.layerKey))
    || (value.layerKey === null && value.bar !== null)
    || (value.bar !== null && parseScreenBar(value.bar) === null)) return null
  return value as ScreenBarMessage
}
