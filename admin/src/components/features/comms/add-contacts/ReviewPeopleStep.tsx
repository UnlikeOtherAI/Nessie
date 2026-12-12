import type { CommsCustomerImportBatch } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { importCodeKey, importErrorKey } from '../../../../facades/comms-customer-imports/errors'
import { Checkbox } from '../../../primitives/Checkbox'
import { FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { StepHeading } from '../../../shared/StepHeading'
import { columnsUsed, matchesSearch, REVIEW_PAGE, type FoundPerson } from './add-contacts-model'

/** Above this many people a search box earns its place; below it the eye is faster. */
const SEARCH_FROM = 8

const link = 'text-[color:var(--lnk)] hover:underline'
const quiet = 'text-sm text-[color:var(--tx3)]'

/** The staged people of an import, as far as they have been read back. */
export type ReviewPeople = {
  addable: number
  blank: number
  complete: boolean
  error: unknown
  people: FoundPerson[]
  retry: () => void
  total: number
}

/**
 * The people a reading found, each with a tick. What the reader decides here
 * is who gets added, so a row says the little it takes to recognise a person
 * — the name, then the first few values that will be saved — and a row that
 * cannot be added says why instead, with no tick to give. Whether somebody is
 * already a contact is not known until they are added; the line above the
 * list says what happens then. Nothing is added from this screen; the
 * footer's button does that.
 */
export const ReviewPeopleStep = ({
  batch, found, listChosen, onChangeColumns, onTick, onTickAll, sourceLabel, unticked,
}: {
  batch: CommsCustomerImportBatch
  found: ReviewPeople
  /** A list is chosen in the footer, so somebody already a contact joins it. */
  listChosen: boolean
  onChangeColumns: () => void
  onTick: (ordinal: number, ticked: boolean) => void
  onTickAll: (ticked: boolean) => void
  /** What the people were read from, in the reader's words: a file name, an audience, "the text". */
  sourceLabel: string
  unticked: ReadonlySet<number>
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const [search, setSearch] = useState('')
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [drawn, setDrawn] = useState(REVIEW_PAGE)
  const { people } = found
  const problems = found.total - found.addable
  const ticked = people.filter((person) => !person.issue && !unticked.has(person.ordinal)).length
  const matching = people
    .filter((person) => !onlyProblems || person.issue)
    .filter((person) => matchesSearch(person, search))
  const shown = matching.slice(0, drawn)
  const columns = columnsUsed(batch)
  const heading = (column: { header: string; index: number }) =>
    column.header.trim() || t('import.unnamedColumn', { number: column.index + 1 })
  const reason = (person: FoundPerson): string => {
    const field = batch.properties.find((property) => property.key === person.issue?.propertyKey)?.label
    return [t(importCodeKey(person.issue?.code)), field].filter(Boolean).join(' · ')
  }
  if (found.error && people.length === 0) {
    return (
      <div className="grid gap-3">
        <FormError>{t(importErrorKey(found.error))}</FormError>
        <button className="admin-button admin-button-secondary justify-self-start" onClick={found.retry} type="button">
          {t('import.retry')}
        </button>
      </div>
    )
  }
  if (people.length === 0 && !found.complete) return <p className={quiet} role="status">{t('add.review.loading')}</p>
  return (
    <div className="grid gap-4">
      <StepHeading
        text={t(listChosen ? 'add.review.textList' : 'add.review.text')}
        title={t('add.review.title', { count: found.total, shown: number(found.total), source: sourceLabel })}
      />
      {found.blank > 0 || problems > 0 || columns.used.length > 0 ? (
        <div className="grid gap-1">
          {found.blank > 0 || problems > 0 ? (
            <p className={quiet}>
              {found.blank > 0 ? t('add.review.blank', { count: found.blank, shown: number(found.blank) }) : null}
              {found.blank > 0 && problems > 0 ? ' · ' : null}
              {problems > 0 ? (
                <>
                  {t('add.review.problems', { count: problems, shown: number(problems) })}{' — '}
                  <button className={link} onClick={() => { setOnlyProblems(!onlyProblems); setDrawn(REVIEW_PAGE) }}
                    type="button">
                    {t(onlyProblems ? 'add.review.showEveryone' : 'add.review.showThem')}
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          {columns.used.length > 0 ? (
            <p className={quiet}>
              {/* The headings nothing is taken from are there for whoever looks for them, not in the line. */}
              <span title={columns.unused.length > 0
                ? t('add.review.columnsUnused', { headers: columns.unused.map(heading).join(', ') }) : undefined}>
                {t('add.review.columns', { fields: columns.used.map((entry) => entry.field).join(', ') })}
              </span>
              {' · '}
              <button aria-label={t('add.review.columnsChangeLabel')} className={link} onClick={onChangeColumns}
                type="button">
                {t('add.review.columnsChange')}
              </button>
            </p>
          ) : null}
        </div>
      ) : null}
      {people.length >= SEARCH_FROM ? (
        <Input
          aria-label={t('add.review.search')}
          onChange={(event) => { setSearch(event.target.value); setDrawn(REVIEW_PAGE) }}
          placeholder={t('add.review.search')}
          size="compact"
          type="search"
          value={search}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="text-[color:var(--tx2)]" role="status">
          {found.complete
            ? t('add.review.ticked', { ticked: number(ticked), total: number(found.addable) })
            : t('add.review.loadingMore', { loaded: number(people.length), total: number(found.total) })}
        </span>
        {found.complete && found.addable > 1 ? (
          <>
            <button className={link} onClick={() => onTickAll(true)} type="button">{t('add.review.tickAll')}</button>
            <button className={link} onClick={() => onTickAll(false)} type="button">{t('add.review.untickAll')}</button>
          </>
        ) : null}
      </div>
      {found.error ? (
        <div className="grid gap-2">
          <FormError>{t(importErrorKey(found.error))}</FormError>
          <button className="admin-button admin-button-secondary justify-self-start" onClick={found.retry} type="button">
            {t('import.retry')}
          </button>
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-[color:var(--tx3)]">{t('add.review.noMatch')}</p>
      ) : (
        <ul aria-label={t('add.review.listLabel')} className="divide-y divide-[color:var(--sep)]">
          {shown.map((person) => (
            <li key={person.ordinal}>
              <Checkbox
                checked={!person.issue && !unticked.has(person.ordinal)}
                description={[...(person.issue ? [reason(person)] : []), ...person.details].join(' · ')}
                disabled={Boolean(person.issue)}
                label={person.name || t('add.review.noName')}
                onChange={(next) => onTick(person.ordinal, next)}
                target="touch"
              />
            </li>
          ))}
        </ul>
      )}
      {matching.length > shown.length ? (
        <button className="admin-button admin-button-secondary justify-self-center"
          onClick={() => setDrawn(drawn + REVIEW_PAGE * 2)} type="button">
          {t('add.review.showMore', { shown: number(matching.length - shown.length) })}
        </button>
      ) : null}
    </div>
  )
}
