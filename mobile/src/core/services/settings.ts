import { attachedProductUsage } from '../../../../admin/src/lib/product-usage'
import { isNativeLocale } from '../../i18n/native-locale'
import type { AppCore } from '../navigation/app-core'
import { SessionEndedError } from '../session/request'
import type { LanguageKeeper } from './language'

/** What a person changes for themselves in the app's own menus. */
export type Setting = 'focus' | 'language' | 'text-size' | 'product-counts'

const TEXT_SIZES = ['small', 'medium', 'large'] as const

const save = (core: AppCore, language: LanguageKeeper, setting: Setting, value: string): Promise<void> => {
  const { record, store } = core
  if (setting === 'focus') {
    return record.save({ focusModeEnabled: store.session()?.me.user.preferences?.focusModeEnabled !== true })
  }
  if (setting === 'product-counts') {
    // The counter owns both local persistence and the inline retry on Profile.
    if (value === 'on' || value === 'off') attachedProductUsage()?.setConsent(value === 'on')
    return Promise.resolve()
  }
  if (setting === 'language') {
    if (isNativeLocale(value)) return language.choose(value)
  } else {
    const fontScale = TEXT_SIZES.find(size => size === value)
    if (fontScale) return record.save({ fontScale })
  }
  return Promise.reject(new Error(`A native screen chose ${setting} ${JSON.stringify(value)}, which there is not.`))
}

/** Shows the choice at once. When it cannot be saved the old one is back, and the person hears of it. */
export const changeSetting = async (
  core: AppCore, language: LanguageKeeper, setting: Setting, value: string, report: (error: unknown) => void,
): Promise<void> => {
  const provider = core.store.session()?.me.auth.providerType
  try { await save(core, language, setting, value) } catch (error) {
    if (error instanceof SessionEndedError) return
    report(error)
    const { settings } = core.navigation.copy()
    const title = setting === 'language' && provider === 'uoa' ? settings.languageFailed : settings.failed
    core.adminShell.notice({ title, body: '' })
  }
}
