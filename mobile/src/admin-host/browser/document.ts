import { AppState, Image } from 'react-native'
import { HostEventTarget } from './events'
import { unavailable } from './unavailable'

/** Classes for `instanceof` tests. Nothing is an instance, because no element exists. */
export class HostNode {
  static readonly DOCUMENT_POSITION_FOLLOWING = 4
}
export class HostElement extends HostNode {}
export class HostHTMLElement extends HostElement {}
export class HostHTMLInputElement extends HostHTMLElement {}
export class HostHTMLTextAreaElement extends HostHTMLElement {}
export class HostHTMLScriptElement extends HostHTMLElement {}

/** What the web shell sets on `<html>`. The native views have their own type size, so it only has to be accepted. */
const root = {
  dataset: {} as Record<string, string | undefined>,
  lang: '',
  style: {
    fontSize: '',
    setProperty: (): void => undefined,
    removeProperty: (): string => '',
  },
  classList: { add: (): void => undefined, remove: (): void => undefined, toggle: (): boolean => false },
  getAttribute: (): null => null,
  setAttribute: (): void => undefined,
  removeAttribute: (): void => undefined,
}

/** Cookies here are preferences the hosted code writes for itself. They reach no request. */
const cookies = new Map<string, string>()

const writeCookie = (text: string): void => {
  const [pair = '', ...attributes] = text.split(';')
  const at = pair.indexOf('=')
  if (at < 1) return
  const attribute = (name: string) => attributes.map(item => item.trim().split('='))
    .find(([key]) => key?.toLowerCase() === name)?.[1]
  const age = attribute('max-age')
  const expires = attribute('expires')
  const ended = age !== undefined ? Number(age) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now()
  const name = pair.slice(0, at).trim()
  if (ended) cookies.delete(name)
  else cookies.set(name, pair.slice(at + 1).trim())
}

export const forgetCookies = (): void => cookies.clear()

class HostDocument extends HostEventTarget {
  readonly activeElement = null
  readonly body = null
  readonly documentElement = root
  readonly readyState = 'complete'
  title = ''

  get visibilityState(): 'visible' | 'hidden' {
    // iOS is `inactive` under a system sheet, where the screen is still on show.
    return AppState.currentState === 'background' ? 'hidden' : 'visible'
  }

  get hidden(): boolean {
    return this.visibilityState === 'hidden'
  }

  get cookie(): string {
    return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  }

  set cookie(text: string) {
    writeCookie(text)
  }

  hasFocus(): boolean {
    return AppState.currentState === 'active'
  }

  getElementById(): null { return null }
  querySelector(): null { return null }
  querySelectorAll(): never[] { return [] }
  elementFromPoint(): null { return null }

  createElement(tag: string): never {
    return unavailable(`document.createElement('${tag}')`)
  }
}

export const hostDocument = new HostDocument()

/**
 * Reads how large a picture is. That is all the hosted screens do with an image element: the app paints
 * pictures itself (`drawsPictures`), and there is no canvas to draw one on.
 */
export class HostImage {
  src = ''
  naturalWidth = 0
  naturalHeight = 0

  async decode(): Promise<void> {
    const { width, height } = await Image.getSize(this.src)
    this.naturalWidth = width
    this.naturalHeight = height
  }
}
