import { ADMIN_URL } from '../../app-variant'

/** What a hosted screen may ask of the app through its window. The mobile host supplies it while mounted. */
export type HostShell = {
  /** An address of this app. */
  open(address: string, intent: 'push' | 'replace'): void
  /** Any other address, in the browser over the app. */
  browse(url: string): void
  /** Mounts the hosted screen again, as a page reload would. */
  reload(): void
  /** A `nessie:` message, the text the web page posts to its WebView. */
  post(message: string): void
}

/** Links a controller builds from its own address must be ones a browser can open. */
export const hostOrigin = new URL(ADMIN_URL).origin

let shell: HostShell | null = null
let address = '/admin'

export const setShell = (next: HostShell | null): void => { shell = next }
export const readShell = (): HostShell | null => shell

/** Follows the address the native stack shows. */
export const setAddress = (next: string): void => { address = next }

const current = (): URL => new URL(address, hostOrigin)

const leave = (value: string | URL, intent: 'push' | 'replace'): void => {
  const target = new URL(String(value), current())
  if (target.origin === hostOrigin) shell?.open(target.pathname + target.search + target.hash, intent)
  else if (target.protocol === 'https:' || target.protocol === 'http:') shell?.browse(target.href)
}

export const hostLocation = {
  get href(): string { return current().href },
  set href(value: string) { leave(value, 'push') },
  get origin(): string { return hostOrigin },
  get protocol(): string { return current().protocol },
  get host(): string { return current().host },
  get hostname(): string { return current().hostname },
  get port(): string { return current().port },
  get pathname(): string { return current().pathname },
  get search(): string { return current().search },
  get hash(): string { return current().hash },
  assign: (value: string | URL): void => leave(value, 'push'),
  replace: (value: string | URL): void => leave(value, 'replace'),
  reload: (): void => shell?.reload(),
  toString: (): string => current().href,
}
