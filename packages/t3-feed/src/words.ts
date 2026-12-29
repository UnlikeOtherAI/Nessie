import { fill, type Message, type Resolve } from '../upstream/t3.js'

type Table = Readonly<Record<string, unknown>>
/** T3 speaks German, Spanish and French itself; Czech and Italian are Nessie's own translations of the same list. */
const tables: Readonly<Record<string, () => Promise<{ default: Table }>>> = {
  cs: () => import('../words/cs.json'),
  de: () => import('../upstream/words/de.json'),
  es: () => import('../upstream/words/es.json'),
  fr: () => import('../upstream/words/fr.json'),
  it: () => import('../words/it.json'),
}

export type Words = { readonly locale: string; readonly say: Resolve }

const speak = (locale: string, table: Table): Words => ({
  locale,
  say: (message) => fill(message, typeof message === 'string'
    ? undefined : table[JSON.stringify((message as Message).source)], locale),
})

export const wordsFor = async (locale: string): Promise<Words> => {
  const load = tables[locale.slice(0, 2)]
  return speak(locale, load ? (await load()).default : {})
}
