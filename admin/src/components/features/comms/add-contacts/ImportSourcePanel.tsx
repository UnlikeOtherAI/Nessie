import { COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { importErrorKey } from '../../../../facades/comms-customer-imports/errors'
import type { CommsImportSourceChoice, ImportSignIn } from '../../../../facades/comms-import-sources/hooks'
import { TabBar } from '../../../primitives/TabBar'
import { FormError } from '../../../shared/FormActions'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { StepHeading } from '../../../shared/StepHeading'
import { FileDropField } from './FileDropField'
import { SavedSpreadsheetPicker } from './SavedSpreadsheetPicker'
import type { ImportChoiceState } from './useImportChoice'

const FILE_ACCEPT = '.csv,.tsv,.txt,.xlsx,.xls,.xlsm,.xlsb,.ods'
const LINKEDIN_EXPORT_URL = 'https://www.linkedin.com/mypreferences/d/download-my-data'
const strong = <strong className="font-medium text-[color:var(--tx)]" />
const quiet = 'text-sm text-[color:var(--tx3)]'
const linkButton = 'justify-self-start text-sm text-[color:var(--lnk)] hover:underline'
const secondary = 'admin-button admin-button-secondary justify-self-start'

/**
 * A sign-in to another service, wherever it stands: the button that starts
 * it, the wait while the service's own window is open — with the same address
 * as a link when the browser kept that window shut — and why it did not work.
 * Once it has worked the panel draws what the sign-in is for instead.
 */
const SignIn = ({ disabled, service, signIn }: { disabled: boolean; service: string; signIn: ImportSignIn }) => {
  const { t } = useTranslation('commsCrm')
  const waiting = signIn.status === 'starting' || signIn.status === 'waiting'
  return (
    <>
      <FormError>{signIn.failure ? t(`add.signIn.failed.${signIn.failure}`, { service }) : undefined}</FormError>
      <button className={secondary} disabled={disabled || waiting} onClick={signIn.connect} type="button">
        {t(waiting ? 'add.signIn.waiting' : signIn.failure ? 'add.signIn.again' : 'add.signIn.connect', { service })}
      </button>
      {signIn.blockedUrl ? (
        <p className={quiet}>
          {t('add.signIn.blocked')}{' '}
          <a className="text-[color:var(--lnk)] hover:underline" href={signIn.blockedUrl} rel="noreferrer" target="_blank">
            {t('add.signIn.open', { service })}
          </a>
        </p>
      ) : null}
    </>
  )
}

/**
 * Import: where the contacts come from, and what that source needs. A file
 * is dropped or picked from Documents. LinkedIn is its own export file, or a
 * sign-in where LinkedIn allows one. Mailchimp is a sign-in and then an
 * audience. HubSpot is the team's own connection and, at most, one list.
 */
export const ImportSourcePanel = ({ choice, disabled = false, fileError, onLeave, scope, teamId }: {
  choice: ImportChoiceState
  disabled?: boolean
  /** Why the chosen file could not be read, under the file it names. */
  fileError?: string | undefined
  /** The dialog closes when the person follows a link out of it. */
  onLeave: () => void
  scope: string
  teamId: string
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { source } = choice
  const counted = (row: CommsImportSourceChoice) =>
    row.count === null ? row.name : t('add.countedChoice', { count: number(row.count), name: row.name })
  const fileBox = (linkedin: boolean) => (
    <>
      <FileDropField
        accept={linkedin ? `${FILE_ACCEPT},.zip` : FILE_ACCEPT}
        disabled={disabled}
        file={choice.file}
        formats={t(linkedin ? 'add.linkedin.formats' : 'add.file.formats')}
        label={t('add.file.label')}
        onChange={choice.setFile}
      />
      <FormError>{fileError}</FormError>
    </>
  )
  const appChoice = (input: {
    choices: CommsImportSourceChoice[]; first: string; label: string; onChange: (id: string) => void
    required: boolean; value: string; waiting: boolean
  }) => (
    <FormField label={input.label} required={input.required}>
      <Select disabled={disabled || input.waiting} onChange={(event) => input.onChange(event.target.value)}
        value={input.value}>
        <option value="">{input.first}</option>
        {input.choices.map((row) => <option key={row.id} value={row.id}>{counted(row)}</option>)}
      </Select>
    </FormField>
  )
  const linkedinSteps = (
    <ol className="grid gap-2 text-sm text-[color:var(--tx2)]">
      {(['open', 'request', 'drop'] as const).map((key, index) => (
        <li className="flex gap-2" key={key}>
          <span className="font-semibold text-[color:var(--tx)]">{index + 1}.</span>
          <span>
            <Trans
              components={{
                // Not "link": the translation parser reads that as the empty HTML element and drops what it wraps.
                page: <a className="text-[color:var(--lnk)] hover:underline" href={LINKEDIN_EXPORT_URL} rel="noreferrer"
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
  )
  const panel = (): ReactNode => {
    if (source === 'file') {
      return (
        <>
          <StepHeading
            text={t('add.file.text', { rows: number(COMMS_CUSTOMER_IMPORT_LIMITS.rows) })}
            title={t('add.file.title')}
          />
          {choice.fromDocuments ? (
            <>
              <SavedSpreadsheetPicker disabled={disabled} onChange={choice.setSaved} scope={scope}
                value={choice.saved} />
              <FormError>{fileError}</FormError>
            </>
          ) : fileBox(false)}
          <button className={linkButton} disabled={disabled}
            onClick={() => choice.setFromDocuments(!choice.fromDocuments)} type="button">
            {t(choice.fromDocuments ? 'add.file.upload' : 'add.file.fromDocuments')}
          </button>
        </>
      )
    }
    if (source === 'linkedin') {
      return (
        <>
          {choice.linkedinAvailable ? (
            <>
              <StepHeading text={t('add.linkedin.signInText')} title={t('add.linkedin.title')} />
              {choice.linkedin.status === 'authorized'
                ? <p className="text-sm text-[color:var(--tx2)]">{t('add.linkedin.connected')}</p>
                : <SignIn disabled={disabled} service="LinkedIn" signIn={choice.linkedin} />}
              <p className="text-sm text-[color:var(--tx2)]">{t('add.linkedin.elsewhere')}</p>
            </>
          ) : <StepHeading text={t('add.linkedin.text')} title={t('add.linkedin.title')} />}
          {linkedinSteps}
          <p className={quiet}>{t('add.linkedin.emails')}</p>
          {fileBox(true)}
        </>
      )
    }
    if (source === 'mailchimp') {
      const { audiences, mailchimp } = choice
      if (mailchimp.status !== 'authorized') {
        return (
          <>
            <StepHeading text={t('add.mailchimp.text')} title={t('add.mailchimp.title')} />
            <SignIn disabled={disabled} service="Mailchimp" signIn={mailchimp} />
            <p className={quiet}>{t('add.mailchimp.readOnly')}</p>
          </>
        )
      }
      return (
        <>
          <StepHeading
            text={mailchimp.account ? t('add.mailchimp.connectedAs', { account: mailchimp.account }) : t('add.mailchimp.connected')}
            title={t('add.mailchimp.title')}
          />
          {audiences.isError ? (
            <>
              <FormError>{t(importErrorKey(audiences.error))}</FormError>
              <button className={secondary} onClick={choice.resetSignIns} type="button">
                {t('add.signIn.again', { service: 'Mailchimp' })}
              </button>
            </>
          ) : audiences.data && audiences.data.length === 0 ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('add.mailchimp.noAudiences')}</p>
          ) : appChoice({
            choices: audiences.data ?? [], first: t(audiences.isLoading ? 'add.loadingChoices' : 'add.mailchimp.chooseAudience'),
            label: t('add.mailchimp.audience'), onChange: choice.setAudience, required: true, value: choice.audience,
            waiting: audiences.isLoading,
          })}
        </>
      )
    }
    const { hubspot, hubspotLists } = choice
    if (hubspot?.state === 'is_crm') {
      return (
        <>
          <StepHeading text={t('add.hubspot.sameCrm')} title={t('add.hubspot.title')} />
          <Link className={secondary} onClick={onLeave} to="/comms/customers?view=records">{t('add.hubspot.openRecords')}</Link>
        </>
      )
    }
    if (hubspot?.state === 'ready') {
      return (
        <>
          <StepHeading
            text={hubspot.account ? t('add.hubspot.connectedAs', { account: hubspot.account }) : t('add.hubspot.connected')}
            title={t('add.hubspot.title')}
          />
          {appChoice({
            choices: hubspotLists.data ?? [], first: t('add.hubspot.all'), label: t('add.hubspot.which'),
            onChange: choice.setHubspotList, required: false, value: choice.hubspotList, waiting: false,
          })}
          <FormError>{hubspotLists.isError ? t(importErrorKey(hubspotLists.error)) : undefined}</FormError>
        </>
      )
    }
    if (hubspot?.state === 'forbidden') {
      return <StepHeading text={t('add.hubspot.forbidden')} title={t('add.hubspot.title')} />
    }
    return (
      <>
        <StepHeading text={t('add.hubspot.notConnected')} title={t('add.hubspot.title')} />
        <Link className={secondary} onClick={onLeave} to={`/settings/hubspot?team=${encodeURIComponent(teamId)}`}>
          {t('add.hubspot.connect')}
        </Link>
      </>
    )
  }
  return (
    <div className="grid gap-4">
      {/* One source is a statement, not a choice: the strip is drawn when there is something to pick between. */}
      {choice.offered.length > 1 ? (
        <TabBar
          ariaLabel={t('add.sources.label')}
          items={choice.offered.map((value) => ({ disabled, label: t(`add.sources.${value}`), value }))}
          onChange={choice.setSource}
          role="radiogroup"
          size="sm"
          touchTarget
          value={source}
        />
      ) : null}
      {panel()}
    </div>
  )
}
