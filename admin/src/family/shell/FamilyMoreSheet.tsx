import { useTranslation } from 'react-i18next'
import { Sheet } from '../../components/overlays/Sheet'
import type { NavigationItem } from '../../navigation/nav-items'
import { FamilyPicture } from './FamilyPicture'

/** The phone's More: every section past the four tabs, and Me with the person's picture. */
export const FamilyMoreSheet = ({ items, onClose, onSelect, open, pathname }: {
  items: NavigationItem[]
  onClose: () => void
  onSelect: (item: NavigationItem) => void
  open: boolean
  pathname: string
}) => {
  const { t } = useTranslation('family-shell')
  return (
    <Sheet onClose={onClose} open={open} side="bottom" title={t('navigation.more')}>
      <div className="family-more-sheet" data-family-more="">
        <span aria-hidden="true" className="family-more-handle" />
        <p aria-hidden="true" className="family-more-title">{t('navigation.more')}</p>
        {items.map((item) => {
          const Icon = item.icon
          return (
            <button
              aria-current={item.isActive(pathname) ? 'page' : undefined}
              className="family-more-row"
              data-family-section={item.id}
              key={item.id}
              onClick={() => { onClose(); onSelect(item) }}
              type="button"
            >
              {item.id === 'family-me' ? <FamilyPicture size={30} /> : <Icon className="family-nav-icon" />}
              <span className="family-nav-label">{item.label}</span>
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}
