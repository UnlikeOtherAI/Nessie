import scopes from './interface-languages.json'
import { LANGUAGES, type Language } from './languages'

// An interface published in fewer languages than the admin has
// (`interface-languages.json`): today the family interface, in British
// English and Czech. Its namespaces share one name prefix, and the
// translation lint requires them in exactly these languages
// (docs/standards/localization.md → Interface-scoped namespaces).

type InterfaceScope = { namespacePrefix: string; languages: readonly Language[] }

const INTERFACE_SCOPES = scopes as Record<string, InterfaceScope>

/** The scope a namespace belongs to, by its prefix; null for an ordinary namespace. */
export const namespaceScope = (namespace: string): InterfaceScope | null =>
  Object.values(INTERFACE_SCOPES).find((scope) => namespace.startsWith(scope.namespacePrefix)) ?? null

/** The languages a person may choose in this interface: all of them for work. */
export const interfaceLanguages = (teamInterface: string) => {
  const scope = INTERFACE_SCOPES[teamInterface]
  return scope ? LANGUAGES.filter(({ code }) => scope.languages.includes(code)) : LANGUAGES
}
