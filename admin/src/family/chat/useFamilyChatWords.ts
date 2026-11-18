import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

/** The words `familyChatName` names a chat with, in the reader's language. */
export const useFamilyChatWords = () => {
  const { t } = useTranslation('family-chat')
  return useMemo(() => ({
    familyChat: t('familyChat'),
    listSeparator: t('listSeparator'),
    nessie: t('nessie'),
    someone: t('someone'),
    you: t('you'),
  }), [t])
}
