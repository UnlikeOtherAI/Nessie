import { useTranslation } from 'react-i18next'

import { Checkbox } from '../../../primitives/Checkbox'
import { Input } from '../../../shared/FormControls'
import { Heading } from '../../executors/home/AddComputerConnectSteps'
import { matchesSearch, personDetails, type FoundPeople } from './add-contacts-model'

/** Above this many people a search box earns its place; below it the eye is faster. */
const SEARCH_FROM = 8

const link = 'text-[color:var(--lnk)] hover:underline'

/**
 * The people a reading found, each with a tick. What the reader decides
 * here is who gets added, so every row says the little it takes to
 * recognise a person — the name, then company, email and phone — and the
 * one fact that changes the decision: that they are already a contact.
 * Someone already a contact is never added twice; with a list chosen they
 * can be ticked to join it. Nothing is added from this screen; the
 * footer's button does that.
 */
export const ReviewPeopleStep = ({
  found, listChosen, onChangeColumns, onOnlyExisting, onSearch, onTick, onTickAll, onlyExisting, search, unticked,
}: {
  found: FoundPeople
  /** A list is chosen in the footer, so an existing contact has somewhere to go. */
  listChosen: boolean
  /** Opens the column mapping of the file this was read from; absent for text and apps. */
  onChangeColumns?: (() => void) | undefined
  onOnlyExisting: (only: boolean) => void
  onSearch: (query: string) => void
  onTick: (id: string, ticked: boolean) => void
  onTickAll: (ticked: boolean) => void
  /** Showing only the people who are already contacts. */
  onlyExisting: boolean
  search: string
  unticked: ReadonlySet<string>
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { people } = found
  const existing = people.filter((person) => person.existing).length
  const ticked = people.length - unticked.size
  const shown = people
    .filter((person) => !onlyExisting || person.existing)
    .filter((person) => matchesSearch(person, search))
  const detailsOf = (person: FoundPeople['people'][number]): string => {
    const details = personDetails(person)
    if (!person.existing) return details.join(' · ')
    return [t(listChosen ? 'add.review.existingList' : 'add.review.existing'), ...details].join(' · ')
  }
  return (
    <div className="grid gap-4">
      <Heading
        text={t('add.review.text')}
        title={t('add.review.title', { count: people.length, shown: number(people.length), source: found.sourceLabel })}
      />
      {found.dropped > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('add.review.dropped', { count: found.dropped, shown: number(found.dropped) })}
        </p>
      ) : null}
      {existing > 0 ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t(listChosen ? 'add.review.existingCountList' : 'add.review.existingCountNone', {
            count: existing, shown: number(existing),
          })}{' '}
          <button className={link} onClick={() => onOnlyExisting(!onlyExisting)} type="button">
            {t(onlyExisting ? 'add.review.showEveryone' : 'add.review.showOnlyExisting')}
          </button>
        </p>
      ) : null}
      {found.columns && found.columns.length > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('add.review.columns')}{' '}
          {found.columns.map((column) => t('add.review.columnFrom', column)).join(', ')}.
          {onChangeColumns ? (
            <>
              {' '}{t('add.review.columnsWrong')}{' '}
              <button className={link} onClick={onChangeColumns} type="button">{t('add.review.columnsChange')}</button>
            </>
          ) : null}
        </p>
      ) : null}
      {people.length >= SEARCH_FROM ? (
        <Input
          aria-label={t('add.review.search')}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={t('add.review.search')}
          size="compact"
          type="search"
          value={search}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="text-[color:var(--tx2)]">
          {t('add.review.ticked', { ticked: number(ticked), total: number(people.length) })}
        </span>
        <button className={link} onClick={() => onTickAll(true)} type="button">{t('add.review.tickAll')}</button>
        <button className={link} onClick={() => onTickAll(false)} type="button">{t('add.review.untickAll')}</button>
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-[color:var(--tx3)]">{t('add.review.noMatch')}</p>
      ) : (
        <ul aria-label={t('add.review.listLabel')} className="divide-y divide-[color:var(--sep)]">
          {shown.map((person) => (
            <li key={person.id}>
              <Checkbox
                checked={!unticked.has(person.id)}
                description={detailsOf(person)}
                disabled={Boolean(person.existing) && !listChosen}
                label={person.name}
                onChange={(next) => onTick(person.id, next)}
                target="touch"
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
