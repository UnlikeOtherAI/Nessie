import { useTranslation } from 'react-i18next'

import { Checkbox } from '../../../primitives/Checkbox'
import { Input } from '../../../shared/FormControls'
import { Heading } from '../../executors/home/AddComputerConnectSteps'
import { matchesSearch, personDetails, type FoundPeople } from './add-contacts-model'

/** Above this many people a search box earns its place; below it the eye is faster. */
const SEARCH_FROM = 8

/**
 * The people a reading found, each with a tick. What the reader decides
 * here is who gets added, so every row says the little it takes to
 * recognise a person — the name, then company, email and phone — and the
 * one fact that changes the decision: that they are already a contact.
 * Nothing is added from this screen; the footer's button does that.
 */
export const ReviewPeopleStep = ({
  found, onChangeColumns, onSearch, onTick, onTickAll, search, unticked,
}: {
  found: FoundPeople
  /** Opens the column mapping of the file this was read from; absent for text and apps. */
  onChangeColumns?: (() => void) | undefined
  onSearch: (query: string) => void
  onTick: (id: string, ticked: boolean) => void
  onTickAll: (ticked: boolean) => void
  search: string
  unticked: ReadonlySet<string>
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { people } = found
  const ticked = people.length - unticked.size
  const shown = search ? people.filter((person) => matchesSearch(person, search)) : people
  const detailsOf = (person: FoundPeople['people'][number]): string => {
    const details = personDetails(person)
    return (person.existing ? [t('add.review.existing'), ...details] : details).join(' · ')
  }
  return (
    <div className="grid gap-4">
      <Heading
        text={t('add.review.text')}
        title={t('add.review.title', { count: people.length, shown: number(people.length), source: found.sourceLabel })}
      />
      {found.dropped > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('add.review.dropped', { count: found.dropped, shown: number(found.dropped) })}</p>
      ) : null}
      {found.columns && found.columns.length > 0 ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('add.review.columns')}{' '}
          {found.columns.map((column) => t('add.review.columnFrom', column)).join(' · ')}
          {onChangeColumns ? (
            <>
              {' · '}
              <button className="text-[color:var(--lnk)] hover:underline" onClick={onChangeColumns} type="button">
                {t('add.review.columnsChange')}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {people.length >= SEARCH_FROM ? (
          <Input
            aria-label={t('add.review.search')}
            className="admin-input-search min-w-0 flex-1 basis-56"
            onChange={(event) => onSearch(event.target.value)}
            placeholder={t('add.review.search')}
            size="compact"
            type="search"
            value={search}
          />
        ) : null}
        <span className="text-[color:var(--tx2)]">
          {t('add.review.ticked', { ticked: number(ticked), total: number(people.length) })}
        </span>
        <button
          className="text-[color:var(--lnk)] hover:underline"
          onClick={() => onTickAll(ticked < people.length)}
          type="button"
        >
          {t(ticked < people.length ? 'add.review.tickAll' : 'add.review.untickAll')}
        </button>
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
