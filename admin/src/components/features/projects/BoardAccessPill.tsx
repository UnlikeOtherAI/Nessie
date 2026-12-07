import { useTranslation } from 'react-i18next'
import type { BoardShareAccess } from '@nessie/schemas'
import { Pill, type PillTone } from '../../primitives/Pill'

const tones: Record<BoardShareAccess, PillTone> = {
  read: 'info', comment: 'accent', contribute: 'warning', write: 'success',
}

export const BoardAccessPill = ({ access }: { access: BoardShareAccess }) => {
  const { t } = useTranslation('projects')
  return <Pill height="control" size="sm" tone={tones[access]} uppercase={false}>{t(`boardSharing.${access}`)}</Pill>
}
