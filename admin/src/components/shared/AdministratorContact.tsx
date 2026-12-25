import { useTranslation } from 'react-i18next'

import { Notice } from '../primitives/Notice'

type AdministratorContactProps = {
  /** The owners and admins the viewer can see, from `useAdministratorContacts`. */
  names: readonly string[]
  /** What only they can do, as the page's own sentence. */
  what: string
  headline?: string
  ask?: (names: string | null) => string
}

/** "Ana, Ben or Cy" in the reader's language. */
const anyOf = (names: readonly string[], language: string): string =>
  new Intl.ListFormat(language, { style: 'long', type: 'disjunction' }).format(names)

/**
 * What a page says, in the place of a control, to somebody who may read a
 * setting but not change it: who can, and whom to ask. One sentence for every
 * page that keeps the organisation's settings beside everyone else's view of
 * them, so being told is the same everywhere.
 */
export const useAdministratorContact = ({ names, ask }: Pick<AdministratorContactProps, 'names' | 'ask'>) => {
  const { i18n, t } = useTranslation('settings')
  const contactNames = names.length > 0 ? anyOf(names, i18n.language) : null
  return ask ? ask(contactNames) : contactNames
    ? t('adminContact.askNamed', { names: contactNames })
    : t('adminContact.askAnyone')
}

export const AdministratorContact = ({ names, what, headline, ask }: AdministratorContactProps) => {
  const contact = useAdministratorContact({ names, ask })
  return (
    <Notice data-testid="administrator-contact" size="sm" tone="info">
      {headline ? <strong className="block">{headline}</strong> : null}
      {what} {contact}
    </Notice>
  )
}
