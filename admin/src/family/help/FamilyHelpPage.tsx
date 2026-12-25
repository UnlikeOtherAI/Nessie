import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { familyViewer } from '../../navigation/family-sections'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { FamilyCard, FamilyPage } from '../shell'
import { helpChapters, helpChapterUrl } from './chapters'
import './family-help.css'

/**
 * Help: how Nessie Family works, as the chapters of the family website's help
 * page. Each row says what its chapter answers and opens the page there, in
 * the person's language. A person is shown the chapters about what they can
 * open: the Safe and plans are a parent's, and a child is not given the
 * chapter written for the grown-ups.
 */
export const FamilyHelpPage = () => {
  const { t, i18n } = useTranslation('family-help')
  const { me } = useAuthSession()
  const { items } = useSectionFeatures()
  const chapters = helpChapters(familyViewer(me), items.map((item) => item.id))
  const language = i18n.resolvedLanguage ?? i18n.language
  return (
    <FamilyPage subtitle={t('subtitle')} title={t('title')}>
      <FamilyCard className="fhelp-card">
        <ul aria-label={t('title')} className="fhelp-rows">
          {chapters.map((chapter) => (
            <li key={chapter.id}>
              <a className="fhelp-row" data-testid={`fhelp-${chapter.key}`} href={helpChapterUrl(chapter.id, language)}
                rel="noreferrer" target="_blank">
                <span className="family-row-text">
                  <b>{t(`chapters.${chapter.key}.title`)}</b>
                  <small>{t(`chapters.${chapter.key}.line`)}</small>
                </span>
                <Icon name="arrowUpRight" />
                <span className="sr-only">{t('opensSite')}</span>
              </a>
            </li>
          ))}
        </ul>
      </FamilyCard>
    </FamilyPage>
  )
}
