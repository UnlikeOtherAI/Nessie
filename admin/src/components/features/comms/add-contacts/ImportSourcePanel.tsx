import { COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { TabBar } from '../../../primitives/TabBar'
import { FormError } from '../../../shared/FormActions'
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
const LINKEDIN_EXPORT_URL = 'https://www.linkedin.com/mypreferences/d/download-my-data'
const strong = <strong className="font-medium text-[color:var(--tx)]" />
const quiet = 'text-sm text-[color:var(--tx3)]'

/**
 * Import: where the contacts come from, and what that source needs. A file
 * and LinkedIn both end in a file box — LinkedIn's with the three steps that
 * get the file, since LinkedIn gives apps no other way in. Mailchimp and
 * HubSpot need a connection first, then one choice of what to read.
 */
export const ImportSourcePanel = ({
  choice, connecting, connections, disabled = false, fileError, onChange, onConnectMailchimp,
}: {
  choice: ImportChoice
  /** Mailchimp's sign-in is open in another tab. */
  connecting: boolean
  connections: ImportConnections
  disabled?: boolean
  /** Why the chosen file could not be read, under the file it names. */
  fileError?: string | undefined
  onChange: (next: ImportChoice) => void
  onConnectMailchimp: () => void
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { source } = choice
  const fileBox = (
    <>
      <FileDropField
        accept={source === 'linkedin' ? `${FILE_ACCEPT},.zip` : FILE_ACCEPT}
        disabled={disabled}
        file={choice.file}
        formats={t(source === 'linkedin' ? 'add.linkedin.formats' : 'add.file.formats')}
        label={t('add.file.label')}
        onChange={(file) => onChange({ ...choice, file })}
      />
      <FormError>{fileError}</FormError>
    </>
  )
  const appChoice = (connection: SourceConnection, label: string, first: string, required: boolean) => (
    <FormField label={label} required={required}>
      <Select
        disabled={disabled}
        onChange={(event) => onChange({ ...choice, app: event.target.value })}
        value={choice.app}
      >
        <option value="">{first}</option>
        {connection.choices.map((row) => (
          <option key={row.id} value={row.id}>{t('add.countedChoice', { count: number(row.count), name: row.name })}</option>
        ))}
      </Select>
    </FormField>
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
                <span>
                  <Trans
                    components={{
                      link: <a className="text-[color:var(--lnk)] hover:underline" href={LINKEDIN_EXPORT_URL} rel="noreferrer"
                        target="_blank" />,
                      strong,
                    }}
                    i18nKey={`add.linkedin.steps.${key}`}
                    ns="commsCrm"
                  />
                </span>
              </li>
            ))}
          </ol>
          <p className={quiet}>{t('add.linkedin.emails')}</p>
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
            {appChoice(connections.mailchimp, t('add.mailchimp.audience'), t('add.mailchimp.chooseAudience'), true)}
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
            <p className={quiet}>{t('add.mailchimp.readOnly')}</p>
          </>
        )
      ) : null}
      {source === 'hubspot' ? (
        connections.hubspotIsCrm ? (
          <>
            <Heading text={t('add.hubspot.sameCrm')} title={t('add.hubspot.title')} />
            <Link className="admin-button admin-button-secondary justify-self-start" to="/comms/customers?view=records">
              {t('add.hubspot.openRecords')}
            </Link>
          </>
        ) : connections.hubspot ? (
          <>
            <Heading text={t('add.hubspot.connectedAs', { account: connections.hubspot.account })} title={t('add.hubspot.title')} />
            {appChoice(connections.hubspot, t('add.hubspot.which'), t('add.hubspot.all'), false)}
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

/** A source with nothing to continue to: the team's records are HubSpot's already. */
export const importHasNoContinue = (choice: ImportChoice, connections: ImportConnections): boolean =>
  choice.source === 'hubspot' && connections.hubspotIsCrm
