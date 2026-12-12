import i18n from './i18n'
import enGBCommon from './locales/en-GB/common.json'

const CRITERION_KEYS: Record<string, string> = {
  'secret.material': 'secretMaterial', 'enc.bidi': 'bidi', 'enc.zero-width': 'zeroWidth',
  'enc.tag-chars': 'tagChars', 'enc.blob': 'encoded', 'enc.hidden-markup': 'hiddenMarkup',
  'integrity.path': 'invalidPath', 'integrity.dependencies': 'incomplete',
  'integrity.complete_size': 'tooLarge', 'integrity.answer': 'invalidAnswer',
  override: 'override', exfiltration: 'exfiltration', credentials: 'credentials', concealment: 'concealment',
  remote_instructions: 'remoteInstructions', unauthorized_actions: 'unauthorizedActions',
  private_material: 'privateMaterial', uncertain: 'uncertain',
}

/** Model prose and unknown criterion strings never become UI copy. */
export const catalogContentCheckText = (criterion?: string): string => {
  const key = criterion && Object.hasOwn(CRITERION_KEYS, criterion) ? CRITERION_KEYS[criterion] : undefined
  const fallback = key
    ? (enGBCommon.catalogueCheck.criteria as Record<string, string>)[key]! : enGBCommon.catalogueCheck.unknown
  return i18n.isInitialized ? i18n.t(key ? `catalogueCheck.criteria.${key}` : 'catalogueCheck.unknown',
    { ns: 'common', defaultValue: fallback }) : fallback
}
