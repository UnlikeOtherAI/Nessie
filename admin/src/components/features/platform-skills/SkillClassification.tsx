import { useTranslation } from 'react-i18next'
import type { CatalogClassification } from '@nessie/schemas'
import { Pill } from '../../primitives/Pill'

/** Authorship and endorsement are independent of the exact-content check shown on the bundle. */
export const SkillClassification = ({ value }: { value: CatalogClassification }) => {
  const { t } = useTranslation('platformSkills')
  return <Pill tone="muted">{t(`classification.${value}`)}</Pill>
}
