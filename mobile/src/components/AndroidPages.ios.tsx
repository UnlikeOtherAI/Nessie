import type { NativeChatViewProps } from '../../modules/nessie-chat'

/** iOS uses UIKit (`PhoneStack.swift`) rather than Android Compose views. */
export const returningToAndroid = (): boolean => false
export const readAndroidAppearance = (_key: 'theme' | 'tabs'): string | null => null
export const saveAndroidAppearance = (_key: 'theme' | 'tabs', _json: string): void => undefined
export const retireAndroidScope = (_generation: string): void => undefined
export const forgetAndroidPerson = (_userId: string): void => undefined
export const rememberAndroidLaunch = (_signedIn: boolean): void => undefined
export const AndroidPage = (_props: NativeChatViewProps): null => null
