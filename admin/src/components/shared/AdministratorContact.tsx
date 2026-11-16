import { useTranslation } from 'react-i18next'

import { Notice } from '../primitives/Notice'

type AdministratorContactProps = {
  /** The owners and admins the viewer can see, from `useAdministratorContacts`. */
  names: readonly string[]
  /** What only they can do, as the page's own sentence. */
  what: string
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
export const AdministratorContact = ({ names, what }: AdministratorContactProps) => {
  const { i18n, t } = useTranslation('settings')
  return (
    <Notice data-testid="administrator-contact" size="sm" tone="info">
      {what}{' '}
      {names.length > 0
        ? t('adminContact.askNamed', { names: anyOf(names, i18n.language) })
        : t('adminContact.askAnyone')}
    </Notice>
  )
}
