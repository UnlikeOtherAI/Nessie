import { useTranslation } from 'react-i18next'
import { EmojiField } from '../../../shared/EmojiField'
import { BoardIcon } from '../../../shared/BoardIcon'

type BoardIconFieldProps = {
  boardName?: string
  disabled?: boolean
  iconEmoji: string | null
  onChange: (iconEmoji: string | null) => void
}

/** Board and column marks share the same optional emoji control. */
export const BoardIconField = ({ boardName, disabled, iconEmoji, onChange }: BoardIconFieldProps) => {
  const { t } = useTranslation('projects')
  const iconAction = iconEmoji ? 'change' : 'choose'
  return (
    <EmojiField
      disabled={disabled}
      fallback={<BoardIcon iconEmoji={null} size="md" />}
      label={t(`boardIcon.${iconAction}${boardName ? 'Named' : ''}`, { name: boardName })}
      onChange={onChange}
      removeLabel={t('boardIcon.useDefault')}
      value={iconEmoji}
    />
  )
}
