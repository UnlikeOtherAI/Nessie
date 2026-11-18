import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { QueryState } from '../../components/shared/QueryState'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyCard, FamilyEmptyState, FamilyPage } from '../shell'
import { AddChildDialog } from './AddChildDialog'
import { ChildCard } from './ChildCard'
import { FAMILY_PARENTS_PEOPLE, FAMILY_PARENTS_PLAN } from './paths'
import { useFamilyMembers } from './useFamilyMembers'
import './family-parents.css'

/**
 * Parents (`mockups/c-grownups.html`, `d-phones.html`): a card per child —
 * their picture in their colour, name, age, their newest chat with a helper,
 * and a mark when something needs a parent — then the way to People and to
 * the plan. Only parents (the team's admins) reach it; every read behind it
 * checks that again on the server.
 */
export const FamilyParentsPage = () => {
  const { t } = useTranslation('family-parents')
  const openRoute = useOpenRoute()
  const family = useFamilyMembers()
  const [adding, setAdding] = useState(false)
  const adults = family.members.filter((member) => member.role !== 'child').length

  return (
    <FamilyPage subtitle={t('subtitle')} title={t('title')}>
      <QueryState errorLabel={t('error')} loadingLabel={t('loading')} loadingVariant="list" query={family.query}>
        {() => (
          <div className="fpar-stack" data-testid="fpar-overview">
            <FamilyCard title={t('children.title')}>
              {family.children.length === 0 && !family.supervisionPending ? (
                <FamilyEmptyState
                  action={<FamilyButton onClick={() => setAdding(true)}>{t('people.addChild')}</FamilyButton>}
                  body={t('children.empty')}
                />
              ) : (
                <div className="fpar-children">
                  {family.children.map((child) => <ChildCard child={child} key={child.key} />)}
                </div>
              )}
            </FamilyCard>
            <div className="fpar-links">
              <button className="fpar-link" data-testid="fpar-open-people" onClick={() => void openRoute(FAMILY_PARENTS_PEOPLE)}
                type="button">
                <span className="fpar-link-text">
                  <b>{t('links.people')}</b>
                  <small>{t('links.peopleHint', {
                    adults: t('links.adults', { count: adults }),
                    children: t('links.children', { count: family.children.length }),
                  })}</small>
                </span>
                <Icon name="chevronRight" />
              </button>
              <button className="fpar-link" data-testid="fpar-open-plan" onClick={() => void openRoute(FAMILY_PARENTS_PLAN)}
                type="button">
                <span className="fpar-link-text">
                  <b>{t('links.plan')}</b>
                  <small>{t('links.planHint')}</small>
                </span>
                <Icon name="chevronRight" />
              </button>
            </div>
            <p className="fpar-note">{t('children.told')}</p>
          </div>
        )}
      </QueryState>
      <AddChildDialog onClose={() => setAdding(false)} open={adding} />
    </FamilyPage>
  )
}
