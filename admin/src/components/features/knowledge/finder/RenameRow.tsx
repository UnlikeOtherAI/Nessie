import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../../primitives/icons'
import { KnowledgeGlyph } from '../knowledge-icons'
import { FinderNameField, type SubmitName } from './FinderNameField'

export type FinderRowRename = {
  /** Disables the field while the write is in flight. */
  pending?: boolean
  onCancel: () => void
  onSubmit: SubmitName
}

export const RenameRow = ({
  as = 'li',
  icon,
  iconName,
  iconTone = '--tx3',
  onCancel,
  onSubmit,
  pending = false,
  title,
}: FinderRowRename & {
  as?: 'div' | 'li'
  icon?: LucideIcon
  iconName?: IconName
  iconTone?: string
  title: string
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const row = (
    <div className="finder-row flex w-full flex-wrap items-center gap-1.5 px-2" data-finder-rename={title}>
      {iconName ? (
        <span className="finder-row-icon flex shrink-0 items-center" style={{ color: `var(${iconTone})` }}>
          <Icon name={iconName} size="sm" />
        </span>
      ) : icon ? (
        <span className="finder-row-icon flex shrink-0 items-center">
          <KnowledgeGlyph
            className="h-3.5 w-3.5"
            fixedWidth
            icon={icon}
            style={{ color: `var(${iconTone})` }}
          />
        </span>
      ) : null}
      <FinderNameField failure={t('couldNotRenameThat')} initialName={title} label={t('name')}
        onCancel={onCancel} onSubmit={onSubmit} pending={pending} />
    </div>
  )

  return as === 'div' ? row : <li className="finder-row-item">{row}</li>
}
