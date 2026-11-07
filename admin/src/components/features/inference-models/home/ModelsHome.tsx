import { MODEL_HOSTING_REGIONS, type ModelHostingRegion } from '@nessie/schemas'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { Input } from '../../../shared/FormControls'
import { PageArrival } from '../../../shared/PageArrival'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { ListToolbar } from '../../../shared/ListToolbar'
import { PageFooter, Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ModelsHelpRail } from './ModelsHelpRail'
import { ModelPriceDetails, ModelPriceSummary } from './ModelPriceDetails'
import {
  choicesSentence,
  inUseSentence,
  ownComputersSentence,
  profilesSentence,
  regionName,
  rowId,
  testSentence,
  type CatalogueRow,
  type ModelsHomeData,
} from './models-home-model'

export type ModelsHomeProps = {
  /** Where the Simple choices row goes, at this scope. */
  choicesHref: string
  data: ModelsHomeData
  /** Open or closed to start; absent, the page's remembered choice, else open on a wide screen. */
  initialHelpOpen?: boolean
  /** What the last action said — a save, a refusal — above the rows. */
  notice?: ReactNode
  onBulk: (enabled: boolean) => void
  onFilterChange: (key: 'model' | 'provider', value: string) => void
  /** The regions to allow after a press on one of the three; the caller confirms a switch-off. */
  onHostingChange: (allowed: ModelHostingRegion[]) => void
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
  notice,
  onBulk,
  onFilterChange,
  onHostingChange,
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
  const { t } = useTranslation('aiModels')
  const { t: pagesT } = useTranslation('operations')
  const help = useHelpRail('admin-models', initialHelpOpen)
  const { catalogue, choices, filters, hosting, ownComputers, profiles, scope } = data
  const [expandedRows, setExpandedRows] = useState<Set<string>>(() => new Set())

  /** Where a row's host stands, and whether that is why it is off. */
  const hostNote = (row: CatalogueRow) => (
    <span className="text-xs text-[color:var(--tx3)]">
      {row.hostingRegion ? regionName(row.hostingRegion, t) : null}
      {row.blockedByRegion ? (
        <>
          {row.hostingRegion ? ' · ' : ''}
          <span className="font-medium text-[color:var(--warning-text)]">{t('hosting.blocked')}</span>
        </>
      ) : null}
    </span>
  )

  const toggleRegion = (region: ModelHostingRegion) => {
    const allowed = hosting.allowed.includes(region)
      ? hosting.allowed.filter((entry) => entry !== region)
      : [...hosting.allowed, region]
    onHostingChange(MODEL_HOSTING_REGIONS.filter((entry) => allowed.includes(entry)))
  }
  const team = scope.kind === 'team'
  const testing = catalogue.rows.some((row) => row.test?.kind === 'testing')
  const filtersActive = Boolean(filters.model.trim() || filters.provider.trim())
  const count = catalogue.total === undefined
    ? undefined
    : t(filtersActive ? 'models.matching' : 'models.count', { count: catalogue.total })
  const results = catalogue.rows.flatMap((row) => row.test?.kind === 'result' ? [{ row, test: row.test }] : [])

  const inUse = (row: CatalogueRow, className: string) => {
    const sentence = inUseSentence(row, t)
    return sentence ? (
      <button
        className={[
          'text-left text-xs hover:underline',
          row.enabled ? 'text-[color:var(--lnk)]' : 'font-medium text-[color:var(--warning-text)]',
          className,
        ].join(' ')}
        onClick={() => onShowAgents(row)}
        type="button"
      >
        {sentence}
      </button>
    ) : null
  }

  const columns: DataTableColumn<CatalogueRow>[] = [
    {
      header: t('models.table.model'),
      key: 'model',
      render: (row) => (
        <div className="min-w-0">
          {/* The name is what the row is about, so it wraps rather than truncates. */}
          <div className="break-all text-sm font-medium text-[color:var(--tx)]">{row.model}</div>
          {/* While the table is narrow the two folded columns read here, each on its own line under the name. */}
          <div className="mt-0.5 grid justify-items-start gap-0.5 text-xs text-[color:var(--tx3)] @3xl:hidden">
            <span>
              {row.providerDisplayName}
              {row.hostingRegion || row.blockedByRegion ? ' · ' : null}
              {hostNote(row)}
            </span>
            {inUse(row, '')}
          </div>
          <ModelPriceSummary row={row} />
        </div>
      ),
    },
    {
      header: t('models.table.provider'),
      key: 'provider',
      render: (row) => (
        <div className="grid gap-0.5">
          <span className="text-xs text-[color:var(--tx2)]">{row.providerDisplayName}</span>
          {hostNote(row)}
        </div>
      ),
      hideWhenNarrow: true,
      width: '10rem',
    },
    {
      header: t('models.table.inUse'),
      key: 'inUse',
      // Nothing is drawn for zero: the column reads as the rows that need care before a switch is flipped.
      render: (row) => inUse(row, ''),
      hideWhenNarrow: true,
      width: '9rem',
    },
    {
      header: t('models.table.test'),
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
            {row.test?.kind === 'testing' ? t('models.testing') : t('models.table.test')}
          </button>
          {row.test?.kind === 'result' ? (
            <span className={`block text-xs leading-4 ${row.test.ok ? 'text-[color:var(--tx3)]' : 'text-[color:var(--danger-text)]'}`}>
              {t(row.test.ok ? 'models.markWorks' : 'models.markFailed')}
            </span>
          ) : null}
        </div>
      ),
      width: '5rem',
    },
    {
      header: t('models.table.on'),
      key: 'on',
      render: (row) => (
        // A row off by region cannot be switched on here; the region can.
        <span title={row.blockedByRegion && row.hostingRegion
          ? t('hosting.blockedSwitch', { region: regionName(row.hostingRegion, t) })
          : undefined}>
          <Switch
            checked={row.enabled}
            disabled={row.blockedByRegion}
            label={t(row.enabled ? 'models.switchOff' : 'models.switchOn', { model: row.displayName })}
            onChange={(next) => onToggle(row, next)}
          />
        </span>
      ),
      width: '4rem',
    },
  ]

  const rail = <ModelsHelpRail onClose={() => help.setOpen(false)} scope={scope} />

  return (
    <HelpRailLayout
      onOpen={() => help.setOpen(true)} onClose={() => help.setOpen(false)}
      open={help.open} rail={rail} wide={help.wide}>
      <ScreenHeader
        subtitle={team ? t('intro.team', { team: scope.teamName }) : t('intro.organisation')}
        tabs={(
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">{scopeStrip}</div>
          </div>
        )}
        title={pagesT('adminPages.models')}
      />
      <div className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0 py-5">
        <PageArrival>
          <div className="admin-content-page-stack grid min-w-0 grid-cols-1 content-start gap-6">
            {notice}

            {/* Set once, revisited rarely: each row says where it stands and opens its own page. */}
            <RowList label={t('rows.label')}>
              <Row
                href={choicesHref}
                leading={<RowIcon name="sliders" />}
                title={t('rows.choices.title')}
                trailing={<Chevron />}
              >
                <RowSentence>{choicesSentence(choices, scope, t)}</RowSentence>
              </Row>
              {profiles ? (
                <Row
                  href={profilesHref}
                  leading={<RowIcon name="bookmark" />}
                  title={t('rows.profiles.title')}
                  trailing={<Chevron />}
                >
                  <RowSentence>{profilesSentence(profiles, t)}</RowSentence>
                </Row>
              ) : null}
              <Row
                className={ownComputers.standing === 'allowed' ? undefined : 'opacity-60'}
                leading={<RowIcon name="computer" />}
                title={t('rows.ownComputers.title')}
                trailing={ownComputers.standing === 'allowed' ? (
                  <Switch
                    checked={ownComputers.enabled}
                    disabled={!ownComputers.canEdit}
                    label={t(ownComputers.enabled ? 'rows.ownComputers.turnOff' : 'rows.ownComputers.turnOn')}
                    onChange={onOwnComputersChange}
                  />
                ) : null}
              >
                <RowSentence>{ownComputersSentence(ownComputers, scope, t)}</RowSentence>
              </Row>
              {/* Its own row, so the two switches line up at the list's edge. */}
              {ownComputers.standing === 'allowed' && !team ? (
                <Row
                  title={t('rows.ownComputers.lock')}
                  trailing={(
                    <Switch
                      checked={ownComputers.lockedForTeams}
                      label={t('rows.ownComputers.lock')}
                      onChange={onOwnComputersLockChange}
                    />
                  )}
                />
              ) : null}
            </RowList>

            <Section
              description={team ? t('models.intro.team') : t('models.intro.organisation')}
              title={t('models.title')}
            >
              {/* Where models may be hosted: three regions, on or off. A team can only narrow the
                  organisation's list, so a region the organisation turned off stays off here. */}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2" role="group" aria-label={t('hosting.label')}>
                <span className="text-sm text-[color:var(--tx2)]">{t('hosting.label')}</span>
                {MODEL_HOSTING_REGIONS.map((region) => {
                  const on = hosting.allowed.includes(region)
                  const offAbove = hosting.organisationAllowed !== null && !hosting.organisationAllowed.includes(region)
                  return (
                    <span className="inline-flex items-center gap-2 text-sm text-[color:var(--tx)]" key={region}
                      title={offAbove ? t('hosting.offForOrganisation') : undefined}>
                      {regionName(region, t)}
                      <Switch
                        checked={on}
                        disabled={!hosting.canEdit || offAbove}
                        label={offAbove
                          ? t('hosting.offForOrganisation')
                          : t(on ? 'hosting.disallow' : 'hosting.allow', { region: regionName(region, t) })}
                        onChange={() => toggleRegion(region)}
                      />
                    </span>
                  )
                })}
              </div>
              <ListToolbar
                count={count}
                search={{
                  label: t('models.find'),
                  onChange: (value) => onFilterChange('model', value),
                  placeholder: t('models.findPlaceholder'),
                  value: filters.model,
                }}
              >
                <div className="w-full sm:max-w-[12rem]">
                  <Input
                    aria-label={t('models.provider')}
                    onChange={(event) => onFilterChange('provider', event.target.value)}
                    placeholder={t('models.providerPlaceholder')}
                    type="search"
                    value={filters.provider}
                  />
                </div>
                {/* Acting on every matching model is offered only once a filter names them. */}
                {filtersActive && catalogue.total ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="admin-button admin-button-secondary admin-button-compact"
                      onClick={() => onBulk(true)}
                      type="button"
                    >
                      {t('models.switchOnThese', { count: catalogue.total })}
                    </button>
                    <button
                      className="admin-button admin-button-danger admin-button-compact"
                      onClick={() => onBulk(false)}
                      type="button"
                    >
                      {t('models.switchOffThese', { count: catalogue.total })}
                    </button>
                  </div>
                ) : null}
              </ListToolbar>
              {testUnavailableReason ? (
                <p className="text-xs text-[color:var(--tx3)]">{testUnavailableReason}</p>
              ) : null}
              {/* A test's answer reads here in full, named by its model; a provider's verbatim refusal
                  wrapped the Model cell to a dozen lines beside the rail. The row keeps a short mark. */}
              {results.map(({ row, test }) => (
                <Notice key={rowId(row)} role="status" size="sm" tone={test.ok ? 'success' : 'danger'}>
                  {testSentence(row, test, t)}
                </Notice>
              ))}
              {catalogue.error ? (
                <Notice role="alert" size="sm" tone="danger">{catalogue.error}</Notice>
              ) : null}
              <p className="text-xs text-[color:var(--tx3)]">{t('pricing.scope')}</p>
              {data.paymentCollectionEnabled === false ? <p className="text-xs text-[color:var(--tx2)]">
                {t('pricing.noCollection')}
              </p> : null}
              {catalogue.error && catalogue.rows.length === 0 ? null : (
                <DataTable
                  columns={columns}
                  empty={
                    <EmptyState>{filtersActive ? t('models.noMatches') : t('models.noModels')}</EmptyState>
                  }
                  expandable={false}
                  label={t('models.table.label')}
                  layout="fixed"
                  loading={catalogue.loading}
                  onRowClick={(row) => setExpandedRows((current) => {
                    const next = new Set(current)
                    if (next.has(rowId(row))) next.delete(rowId(row))
                    else next.add(rowId(row))
                    return next
                  })}
                  rowActionLabel={(row) => t(expandedRows.has(rowId(row)) ? 'pricing.collapse' : 'pricing.expand',
                    { model: row.model })}
                  isRowExpanded={(row) => expandedRows.has(rowId(row))}
                  renderRowDetails={(row) => <ModelPriceDetails row={row} />}
                  rowKey={rowId}
                  rows={catalogue.rows}
                />
              )}
            </Section>
          </div>
        </PageArrival>
      </div>
      <PageFooter>
        <PaginationFooter
          canNext={catalogue.canNext}
          canPrevious={catalogue.canPrevious}
          label={catalogue.label}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          page={catalogue.page}
          pageCount={catalogue.pageCount}
          pageSize={catalogue.pageSize}
        />
      </PageFooter>
    </HelpRailLayout>
  )
}
