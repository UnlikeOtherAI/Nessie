// The code editor writes its own Find bar and screen-reader notes in English.
// Each phrase it uses maps to a key under `knowledgeContent:htmlWorkbench.find`.
// A `$` in a phrase is where the editor puts a number.
const PHRASE_KEYS = {
  Find: 'find',
  Replace: 'replaceWith',
  next: 'next',
  previous: 'previous',
  all: 'all',
  'match case': 'matchCase',
  regexp: 'regexp',
  'by word': 'byWord',
  replace: 'replace',
  'replace all': 'replaceAll',
  close: 'close',
  'current match': 'currentMatch',
  'on line': 'onLine',
  'replaced $ matches': 'replacedMatches',
  'replaced match on line $': 'replacedMatch',
  'Go to line': 'goToLine',
  go: 'go',
  Completions: 'completions',
  'Control character': 'controlCharacter',
} as const

export type HtmlCodePhraseKey = (typeof PHRASE_KEYS)[keyof typeof PHRASE_KEYS]

export const htmlCodePhrases = (translate: (key: HtmlCodePhraseKey) => string): Record<string, string> =>
  Object.fromEntries(Object.entries(PHRASE_KEYS).map(([phrase, key]) => [phrase, translate(key)]))
