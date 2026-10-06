import type { ReactNode } from 'react'

import { Checkbox } from '../../../primitives/Checkbox'
import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { Input } from '../../../shared/FormControls'
import { HelpButton, HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { ListToolbar } from '../../../shared/ListToolbar'
import { PageFooter, Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ModelsHelpRail } from './ModelsHelpRail'
import {
  choicesSentence,
  inUseSentence,
  ownComputersSentence,
  profilesSentence,
  rowId,
  type CatalogueRow,
  type ModelsHomeData,
} from './models-home-model'

export type ModelsHomeProps = {
  /** Where the Simple choices row goes, at this scope. */
  choicesHref: string
  data: ModelsHomeData
  /** Open or closed to start; absent, the page's remembered choice, else open on a wide screen. */
  initialHelpOpen?: boolean
  onBulk: (enabled: boolean) => void
  onFilterChange: (key: 'model' | 'provider', value: string) => void
  onOwnComputersChange: (enabled: boolean) => void
  onOwnComputersLockChange: (locked: boolean) => void
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  onShowAgents: (row: CatalogueRow) => void
  onTest: (row: CatalogueRow) => void
  onToggle: (row: CatalogueRow, enabled: boolean) => void
  /** Where the Model profiles row goes; the organisation's only. */
  profilesHref: string
  /** The Organisation pages' one scope switch, already resolved for this viewer. */
  scopeStrip: ReactNode
  /** Why Test is not this viewer's, when it is not: the button stays, disabled, saying who can. */
  testUnavailableReason?: string
}

/** The thing's own mark, in the title row. */
export const PageIcon = ({ name }: { name: IconName }) => (
  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
    <Icon name={name} size="md" />
  </span>
)

const RowIcon = ({ name }: { name: IconName }) => (
  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]">
    <Icon name={name} size="sm" />
  </span>
)

const Chevron = () => <Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />

/** A row's one-line state. It wraps on a phone rather than cutting the sentence short. */
const RowSentence = ({ children }: { children: string }) => (
  <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{children}</span>
)

/**
 * A test's answer, as a status line above the table named by its model. In the
 * row that produced it a provider's verbatim refusal wrapped the Model cell to
 * a dozen lines beside the rail; here it reads in full while the row keeps a
 * small mark beside its Test button.
 */
const TestResult = ({ row }: { row: CatalogueRow }) => {
  const test = row.test
  if (!test || test.kind === 'testing') return null
  return (
    <Notice role="status" size="sm" tone={test.ok ? 'success' : 'danger'}>
      <span className="font-medium">{row.displayName}</span>
      {test.ok ? ` answered in ${test.latencyMs} ms` : ' did not answer'} — {test.message}
    </Notice>
  )
}

const TestMark = ({ row }: { row: CatalogueRow }) => {
  const test = row.test
  if (!test || test.kind === 'testing') return null
  return (
    <span className={`block text-[10px] leading-4 ${test.ok ? 'text-[color:var(--tx3)]' : 'text-[color:var(--danger-text)]'}`}>
      {test.ok ? `✓ ${test.latencyMs} ms` : '✕ failed'}
    </span>
  )
}

/**
 * Admin › AI models: one screen for one scope — the organisation, or the team
 * the person is working in. The things that are set once sit on three rows at
 * the top: Simple choices and Model profiles each open their own page; AI on
 * people's own computers is one switch. Below them, the job most people come
 * for: every model this Nessie can run, with its switch. The help rail
 * explains the rest and never repeats the page.
 */
export const ModelsHome = ({
  choicesHref,
  data,
  initialHelpOpen,
  onBulk,
  onFilterChange,
  onOwnComputersChange,
  onOwnComputersLockChange,
  onPageChange,
  onPageSizeChange,
  onShowAgents,
  onTest,
  onToggle,
  profilesHref,
  scopeStrip,
  testUnavailableReason,
}: ModelsHomeProps) => {
  const help = useHelpRail('admin-models', initialHelpOpen)
  const { catalogue, choices, filters, ownComputers, profiles, scope } = data
  const team = scope.kind === 'team'
  const testing = catalogue.rows.some((row) => row.test?.kind === 'testing')
  const filtersActive = Boolean(filters.model.trim() || filters.provider.trim())
  const count = catalogue.total === undefined
    ? undefined
    : filtersActive
      ? `${catalogue.total} matching`
      : `${catalogue.total} ${catalogue.total === 1 ? 'model' : 'models'}`

  const columns: DataTableColumn<CatalogueRow>[] = [
    {
      header: 'Model',
      key: 'model',
      render: (row) => (
        <div className="min-w-0">
          {/* The name is what the row is about, so it wraps rather than truncates. */}
          <div className="break-words text-sm font-medium text-[color:var(--tx)]">{row.displayName}</div>
          <div className="truncate font-mono text-xs text-[color:var(--tx3)]" title={row.model}>{row.model}</div>
          {/* On a phone the two folded columns read here, under the name. */}
          <div className="mt-0.5 text-xs text-[color:var(--tx3)] sm:hidden">
            {row.providerDisplayName}
            {inUseSentence(row) ? (
              <>
                {' · '}
                <button
                  className={row.enabled ? 'text-[color:var(--lnk)] hover:underline' : 'font-medium text-[color:var(--warning-text)] hover:underline'}
                  onClick={() => onShowAgents(row)}
                  type="button"
                >
                  {inUseSentence(row)}
                </button>
              </>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      header: 'Provider',
      key: 'provider',
      render: (row) => <span className="text-xs text-[color:var(--tx2)]">{row.providerDisplayName}</span>,
      secondary: true,
      width: '8rem',
    },
    {
      header: 'In use',
      key: 'inUse',
      // Nothing is drawn for zero: the column reads as the rows that need care before a switch is flipped.
      render: (row) => {
        const sentence = inUseSentence(row)
        return sentence ? (
          <button
            className={[
              'text-left text-xs hover:underline',
              row.enabled ? 'text-[color:var(--lnk)]' : 'font-medium text-[color:var(--warning-text)]',
            ].join(' ')}
            onClick={() => onShowAgents(row)}
            type="button"
          >
            {sentence}
          </button>
        ) : null
      },
      secondary: true,
      width: '9rem',
    },
    {
      header: 'Test',
      key: 'test',
      render: (row) => (
        <div className="grid justify-items-start gap-0.5">
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={testing || Boolean(testUnavailableReason)}
            onClick={() => onTest(row)}
            title={testUnavailableReason}
            type="button"
          >
            {row.test?.kind === 'testing' ? 'Testing…' : 'Test'}
          </button>
          <TestMark row={row} />
        </div>
      ),
      width: '5.5rem',
    },
    {
      header: 'Available',
      key: 'available',
      render: (row) => (
        <Switch
          checked={row.enabled}
          label={row.enabled ? `Switch off ${row.displayName}` : `Switch on ${row.displayName}`}
          onChange={(next) => onToggle(row, next)}
        />
      ),
      width: '6rem',
    },
  ]

  const rail = <ModelsHelpRail onClose={() => help.setOpen(false)} scope={scope} />

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<PageIcon name="aiModels" />} title="AI models" />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        {/* Below the header's rule, like every page: the sentence that says what this is, then the strip,
            with the help icon at the strip's right end once the rail is closed. */}
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            Which AI models agents here may run on, and the simple choices and profiles people pick from.
          </p>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">{scopeStrip}</div>
            {help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />}
          </div>
        </div>
        <HelpRailLayout onClose={() => help.setOpen(false)} open={help.open} rail={rail} wide={help.wide}>
          {/* Set once, revisited rarely: each row says where it stands and opens its own page. */}
          <RowList label="Settings">
            <Row
              href={choicesHref}
              leading={<RowIcon name="sliders" />}
              title="Simple choices"
              trailing={<Chevron />}
            >
              <RowSentence>{choicesSentence(choices, scope)}</RowSentence>
            </Row>
            {profiles ? (
              <Row
                href={profilesHref}
                leading={<RowIcon name="bookmark" />}
                title="Model profiles"
                trailing={<Chevron />}
              >
                <RowSentence>{profilesSentence(profiles)}</RowSentence>
              </Row>
            ) : null}
            <Row
              className={ownComputers.standing === 'allowed' ? undefined : 'opacity-60'}
              leading={<RowIcon name="computer" />}
              title="AI on people’s own computers"
              trailing={ownComputers.standing === 'allowed' ? (
                <Switch
                  checked={ownComputers.enabled}
                  label={ownComputers.enabled
                    ? 'Stop people using AI on their own computers'
                    : 'Let people use AI on their own computers'}
                  onChange={onOwnComputersChange}
                />
              ) : null}
            >
              <RowSentence>{ownComputersSentence(ownComputers, scope)}</RowSentence>
              {ownComputers.standing === 'allowed' && !team ? (
                <span className="mt-2 block">
                  <Checkbox
                    checked={ownComputers.lockedForTeams}
                    label="Teams can’t change this"
                    onChange={onOwnComputersLockChange}
                  />
                </span>
              ) : null}
            </Row>
          </RowList>

          <Section
            description={team
              ? 'The models the organisation allows. Switch off the ones this team should not use; what the organisation turned off is not listed here.'
              : 'Every model this Nessie can run is on until you switch it off. A model that is off is hidden from new agents and from pickers; agents already on it keep running.'}
            title="Models"
          >
            <ListToolbar
              count={count}
              search={{
                label: 'Find a model',
                onChange: (value) => onFilterChange('model', value),
                placeholder: 'Find a model…',
                value: filters.model,
              }}
            >
              <div className="w-full max-w-[12rem]">
                <Input
                  aria-label="Filter by provider"
                  onChange={(event) => onFilterChange('provider', event.target.value)}
                  placeholder="Provider…"
                  type="search"
                  value={filters.provider}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  disabled={!catalogue.total}
                  onClick={() => onBulk(true)}
                  type="button"
                >
                  {filtersActive ? 'Switch on all matching' : 'Switch on all'}
                </button>
                <button
                  className="admin-button admin-button-danger admin-button-compact"
                  disabled={!catalogue.total}
                  onClick={() => onBulk(false)}
                  type="button"
                >
                  {filtersActive ? 'Switch off all matching' : 'Switch off all'}
                </button>
              </div>
            </ListToolbar>
            {testUnavailableReason ? (
              <p className="text-xs text-[color:var(--tx3)]">{testUnavailableReason}</p>
            ) : null}
            {catalogue.rows.filter((row) => row.test?.kind === 'result').map((row) => (
              <TestResult key={rowId(row)} row={row} />
            ))}
            {catalogue.error ? (
              <p className="text-sm text-[color:var(--danger-text)]" role="alert">{catalogue.error}</p>
            ) : null}
            <DataTable
              columns={columns}
              empty={
                <p className="rounded-xl border border-[color:var(--sep)] px-4 py-12 text-center text-sm text-[color:var(--tx3)]">
                  {filtersActive ? 'No model matches.' : 'This Nessie offers no chat models yet.'}
                </p>
              }
              expandable={false}
              label="Models"
              layout="fixed"
              loading={catalogue.loading}
              rowKey={rowId}
              rows={catalogue.rows}
            />
          </Section>
        </HelpRailLayout>
      </div>
      <PageFooter>
        <PaginationFooter
          canNext={catalogue.page + 1 < catalogue.pageCount}
          canPrevious={catalogue.page > 0}
          label="Models"
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          page={catalogue.page}
          pageCount={catalogue.pageCount}
          pageSize={catalogue.pageSize}
        />
      </PageFooter>
    </div>
  )
}
