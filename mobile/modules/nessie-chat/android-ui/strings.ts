import { chatStrings } from './strings.generated'

const formatToken = /%%|%(?:(\d+)\$)?(?:lld|@)/g

// Hermes does not provide Intl.PluralRules. The catalogue pluralizes integer reply counts.
function replyPlural(language: string, count: number) {
  const amount = Math.abs(count)
  if (amount === 1 || (language === 'fr' && amount === 0)) return 'one'
  if (language === 'cs' && amount >= 2 && amount <= 4 && Number.isInteger(amount)) return 'few'
  return 'other'
}

/** Resolve the iOS catalogue key using the selected Nessie locale. */
export const chatText = (
  palette: Record<string, string>,
  source: string,
  ...args: Array<string | number>
): string => {
  const key = Object.hasOwn(chatStrings, source) ? chatStrings[source] : undefined
  const requested = palette.language ?? 'en-GB'
  const language = key && Object.hasOwn(key, requested) ? requested : 'en-GB'
  const copy = key?.[language] ?? source
  const count = args[0]
  const format = typeof copy === 'string' ? copy
    : (typeof count === 'number' ? copy[replyPlural(language, count)] : undefined) ?? copy.other
  let nextArgument = 0
  return format.replace(formatToken, (token, position: string | undefined) => {
    if (token === '%%') return '%'
    const value = args[position === undefined ? nextArgument++ : Number(position) - 1]
    return value === undefined ? token : String(value)
  })
}
