/**
 * A login in the Safe is one secret of the parents' project
 * (docs/secret-management-spec.md): its value is the password, and the rest of
 * what a person types about it is the secret's ordinary metadata. Nessie's
 * secret has a name (an environment-variable-style key), a description and a
 * provider, and no fields for a user name, a web address or a note, so the
 * description carries them as labelled lines, readable as they stand on the
 * work interface's Access keys page:
 *
 *     Broadband
 *     User name: carter.family
 *     Web address: https://example.net
 *     Note: Router is in the hall cupboard.
 *
 * The labels are fixed English words, written and read only here, never
 * shown in the family interface and never interpreted beyond splitting these
 * lines. A secret saved some other way (on Access keys) reads as a login whose
 * "what it is for" is its whole description.
 */

export type LoginDetails = { for: string; note: string; url: string; userName: string }

/** `POST /api/secrets` caps the description at 1,000 characters. */
export const LOGIN_DESCRIPTION_LIMIT = 1_000

const USER = 'User name: '
const URL_LABEL = 'Web address: '
const NOTE = 'Note: '

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim()

export const loginDescription = (details: LoginDetails): string => {
  const lines = [oneLine(details.for)]
  if (oneLine(details.userName)) lines.push(`${USER}${oneLine(details.userName)}`)
  if (oneLine(details.url)) lines.push(`${URL_LABEL}${oneLine(details.url)}`)
  const note = details.note.trim()
  if (note) lines.push(`${NOTE}${note}`)
  return lines.join('\n')
}

export const parseLoginDescription = (description: string | null | undefined, fallback: string): LoginDetails => {
  const lines = (description ?? '').split('\n')
  const details: LoginDetails = { for: oneLine(lines[0] ?? '') || fallback, note: '', url: '', userName: '' }
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.startsWith(USER) && !details.userName) details.userName = line.slice(USER.length).trim()
    else if (line.startsWith(URL_LABEL) && !details.url) details.url = line.slice(URL_LABEL.length).trim()
    else if (line.startsWith(NOTE)) {
      details.note = [line.slice(NOTE.length), ...lines.slice(index + 1)].join('\n').trim()
      break
    } else {
      details.note = lines.slice(index).join('\n').trim()
      break
    }
  }
  return details
}

/**
 * A web address the card may link to: http or https only, so a typed
 * `javascript:` never becomes a link. Anything else is shown as text.
 */
export const loginHref = (url: string): string | null => {
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`
  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}

/**
 * The secret's key: `LOGIN_`, what it is for in capitals (letters and digits
 * only, accents dropped), and a random tail, so two logins for the same thing
 * never collide. A family never sees it.
 */
export const loginSecretName = (forWhat: string, random: () => string = () =>
  Math.random().toString(36).slice(2, 8)): string => {
  const stem = forWhat.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60)
  const tail = random().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'X'
  return ['LOGIN', stem, tail].filter(Boolean).join('_')
}
