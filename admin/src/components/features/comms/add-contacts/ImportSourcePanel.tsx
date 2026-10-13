import { COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { TabBar } from '../../../primitives/TabBar'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Heading } from '../../executors/home/AddComputerConnectSteps'
import { IMPORT_SOURCES, type ImportSource } from './add-contacts-model'
import { FileDropField } from './FileDropField'

/** An app the team or the person has connected, with what it offers to import. */
export type SourceConnection = {
  account: string
  choices: ReadonlyArray<{ count: number; id: string; name: string }>
}

export type ImportConnections = {
  /** The team's HubSpot, connected in Clients › Settings; null until it is. */
  hubspot: SourceConnection | null
  /** The team's records already live in HubSpot, so there is nothing to bring from it. */
  hubspotIsCrm: boolean
  /** The person's Mailchimp; null until they connect it. */
  mailchimp: SourceConnection | null
}

export type ImportChoice = {
  /** Which audience (Mailchimp) or list (HubSpot) to read; '' for HubSpot's everyone. */
  app: string
  file: File | null
  source: ImportSource
}

const FILE_ACCEPT = '.csv,.tsv,.txt,.xlsx,.xls,.xlsm,.xlsb,.ods'
const strong = <strong className="font-medium text-[color:var(--tx)]" />

/**
 * Import: where the contacts come from, and what that source needs. A file
 * and LinkedIn both end in a file box — LinkedIn's with the three steps that
 * get the file, since LinkedIn gives apps no other way in. Mailchimp and
 * HubSpot need a connection first, then one choice of what to read.
 */
export const ImportSourcePanel = ({
  choice, connecting, connections, disabled = false, onChange, onConnectMailchimp,
}: {
  choice: ImportChoice
  /** Mailchimp's sign-in is open in another tab. */
  connecting: boolean
  connections: ImportConnections
  disabled?: boolean
  onChange: (next: ImportChoice) => void
  onConnectMailchimp: () => void
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { source } = choice
  const fileBox = (
    <FileDropField
      accept={source === 'linkedin' ? `${FILE_ACCEPT},.zip` : FILE_ACCEPT}
      disabled={disabled}
      file={choice.file}
      formats={t(source === 'linkedin' ? 'add.linkedin.formats' : 'add.file.formats')}
      label={t('add.file.label')}
      onChange={(file) => onChange({ ...choice, file })}
    />
  )
  return (
    <div className="grid gap-4">
      <TabBar
        ariaLabel={t('add.sources.label')}
        items={IMPORT_SOURCES.map((value) => ({ disabled, label: t(`add.sources.${value}`), value }))}
        onChange={(next) => onChange({ app: '', file: null, source: next })}
        role="radiogroup"
        size="sm"
        touchTarget
        value={source}
      />
      {source === 'file' ? (
        <>
          <Heading text={t('add.file.text', { rows: number(COMMS_CUSTOMER_IMPORT_LIMITS.rows) })} title={t('add.file.title')} />
          {fileBox}
        </>
      ) : null}
      {source === 'linkedin' ? (
        <>
          <Heading text={t('add.linkedin.text')} title={t('add.linkedin.title')} />
          <ol className="grid gap-2 text-sm text-[color:var(--tx2)]">
            {(['open', 'request', 'drop'] as const).map((key, index) => (
              <li className="flex gap-2" key={key}>
                <span className="font-semibold text-[color:var(--tx)]">{index + 1}.</span>
                <span><Trans components={{ strong }} i18nKey={`add.linkedin.steps.${key}`} ns="commsCrm" /></span>
              </li>
            ))}
          </ol>
          {fileBox}
        </>
      ) : null}
      {source === 'mailchimp' ? (
        connections.mailchimp ? (
          <>
            <Heading
              text={t('add.mailchimp.connectedAs', { account: connections.mailchimp.account })}
              title={t('add.mailchimp.title')}
            />
            <FormField label={t('add.mailchimp.audience')} required>
              <Select
                disabled={disabled}
                onChange={(event) => onChange({ ...choice, app: event.target.value })}
                value={choice.app}
              >
                <option value="">{t('add.mailchimp.chooseAudience')}</option>
                {connections.mailchimp.choices.map((audience) => (
                  <option key={audience.id} value={audience.id}>
                    {t('add.countedChoice', { count: audience.count, name: audience.name })}
                  </option>
                ))}
              </Select>
            </FormField>
          </>
        ) : (
          <>
            <Heading text={t('add.mailchimp.text')} title={t('add.mailchimp.title')} />
            <button
              className="admin-button admin-button-secondary justify-self-start"
              disabled={disabled || connecting}
              onClick={onConnectMailchimp}
              type="button"
            >
              {t(connecting ? 'add.mailchimp.connecting' : 'add.mailchimp.connect')}
            </button>
          </>
        )
      ) : null}
      {source === 'hubspot' ? (
        connections.hubspotIsCrm ? (
          <Heading text={t('add.hubspot.sameCrm')} title={t('add.hubspot.title')} />
        ) : connections.hubspot ? (
          <>
            <Heading text={t('add.hubspot.connectedAs', { account: connections.hubspot.account })} title={t('add.hubspot.title')} />
            <FormField label={t('add.hubspot.which')}>
              <Select
                disabled={disabled}
                onChange={(event) => onChange({ ...choice, app: event.target.value })}
                value={choice.app}
              >
                <option value="">{t('add.hubspot.all')}</option>
                {connections.hubspot.choices.map((list) => (
                  <option key={list.id} value={list.id}>{t('add.countedChoice', { count: list.count, name: list.name })}</option>
                ))}
              </Select>
            </FormField>
          </>
        ) : (
          <>
            <Heading text={t('add.hubspot.notConnected')} title={t('add.hubspot.title')} />
            <Link className="admin-button admin-button-secondary justify-self-start" to="/comms/crm-settings">
              {t('add.hubspot.connect')}
            </Link>
          </>
        )
      ) : null}
    </div>
  )
}

/** Whether the chosen source has what it needs for Continue. */
export const importChoiceReady = (choice: ImportChoice, connections: ImportConnections): boolean =>
  choice.source === 'file' || choice.source === 'linkedin'
    ? choice.file !== null
    : choice.source === 'mailchimp'
      ? Boolean(connections.mailchimp) && choice.app !== ''
      : Boolean(connections.hubspot) && !connections.hubspotIsCrm
