import type { AppConnectionSummaryRecord, AppDetailRecord, ConnectionField } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { audienceReady } from '../../../components/features/apps/AppAudienceField'
import { useAppConnectReview } from '../../../components/features/apps/AppConnectDialog'
import { setupKeys } from '../../../components/features/apps/AppConnectionGuide'
import { checkAppClient } from '../../../components/features/apps/AppOwnClientForm'
import { useAppSecret } from '../../../components/features/apps/AppSecretDialog'
import { connectAuthType, ownClientInstructions } from '../../../components/features/apps/app-connect-copy'
import type { AppConnectScopeChoice } from '../../../components/features/apps/app-connect-scope'
import { connectionFieldHelp, connectionFieldLabel } from '../../../components/features/apps/connection-field-copy'
import { connectErrorPresentation } from '../../../facades/apps/connect-error-copy'
import { connectShowsSlowProviderNote, connectSteps } from '../../../facades/apps/connect-flow'
import { appText } from '../../../i18n/apps'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { Audience, Mandatory } from './AppAudience'

type Review = ReturnType<typeof useAppConnectReview>
type Setup = { frame: AccountFrame; review: Review; app: AppDetailRecord }
type Props = Omit<Setup, 'review'> & {
  initialScope: AppConnectScopeChoice; reconnectConnection: AppConnectionSummaryRecord | null; onClose: () => void
  /** The connection is the person's own and nobody else's, so the audience is not asked. */
  personalOnly?: boolean
}

export function appGuide(slug: string | null | undefined, label: string): AdminItem[] {
  const key = slug && Object.hasOwn(setupKeys, slug) && setupKeys[slug]
  if (!key) return []
  return [{ id: 'setup', kind: 'row', label, detail: appText(key),
    run: () => void openExternalUrl('https://nessie.works/docs/mcp#' + slug) }]
}

function fields(app: AppDetailRecord, form: string, list: readonly ConnectionField[],
  values: FormValues, errors: Readonly<Record<string, string | undefined>>, review?: Review): AdminItem[] {
  return list.map(field => {
    const id = form + '-' + field.key
    return { id, form, kind: 'field', label: connectionFieldLabel(field, app.displayName),
      detail: review?.t3 && field.key === 'instanceHost' ? appText('fields.t3Host') : connectionFieldHelp(field, app.displayName),
      required: field.required, limit: field.kind === 'server_url' ? 2048 : 253, error: errors[field.key],
      placeholder: field.example, value: values[field.key] ?? '',
      run: review ? data => review.editField(field.key, data[id] ?? '') : undefined }
  })
}

function addresses(app: AppDetailRecord, form: string, values: FormValues) {
  return Object.fromEntries((app.connectionFields ?? []).map(field => [field.key, values[form + '-' + field.key] ?? '']))
}

export function AppConnect({ frame, app, onClose, initialScope, reconnectConnection, personalOnly }: Props) {
  const { t } = useTranslation('common')
  const { t: dev } = useTranslation('dev')
  const review = useAppConnectReview({ open: true, app, initialScope, reconnectConnection, personalOnly, onClose })
  const { phase, publisher, connect, handleClose, signInFields, fieldValues, audience, t3, host, computers } = review
  const [details, reveal] = useState(false)
  const name = app.displayName
  const title = appText(reconnectConnection ? 'connect.reconnectTitle'
    : phase === 'idle' ? 'connect.reviewTitle' : 'connect.connectTitle', { name })
  const locked = phase === 'probing' || phase === 'verifying'
  const close = () => { if (!locked) handleClose() }
  const show = (items: AdminItem[]) => <AdminContent {...frame} sheet={{ title, close, items }} />
  const items: AdminItem[] = publisher ? [{ id: 'publisher', kind: 'notice', label: publisher }] : []
  const cancel: AdminItem = { id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: locked, run: close }
  if (phase === 'idle' && !reconnectConnection) {
    items.push(...appGuide(app.slug, t('helpRail.guide')))
    if (t3 && computers.length) items.push({ id: 'machine', kind: 'select', label: dev('t3.columns.runsOn'),
      selected: computers.find(row => row.t3ConnectHost === host)?.id ?? '',
      choices: computers.map(row => ({ id: row.id, label: row.label, run: () => review.chooseComputer(row.id) })) })
    items.push(...fields(app, 'review', signInFields, fieldValues, review.fieldErrors, review),
      { id: 'account', kind: 'field', form: 'account', label: appText('nativeTools.account'), value: review.accountLabel,
        limit: 80, run: values => review.setAccountLabel(values.account ?? '') },
      { id: 'auth', kind: 'row', label: appText('connect.authentication'), meta: connectAuthType(app),
        detail: review.expectationFromCatalogue })
    const finish = (rows: AdminItem[]) => show([...items, ...rows, { id: 'connect', kind: 'button', primary: true,
      label: appText('connect.connectTitle', { name }), disabled: !audienceReady(audience), run: review.begin }, cancel])
    if (review.personalOnly) return finish([{ id: 'audience', kind: 'row', label: appText('connect.audience'),
      detail: appText('connect.justYou') }])
    return <Audience draft={audience} set={review.setAudience} render={rows => audience.choice === 'user'
      ? <Mandatory appId={app.id} render={rules => finish([...rows, ...rules])} /> : finish(rows)} />
  }

  const state = connect.state
  if (phase === 'needs_secret' && review.secretConnectionId) return <Secret frame={frame} review={review} app={app} />
  if (phase === 'needs_client') return <Client frame={frame} review={review} app={app} />
  if (phase === 'connected') return show([...items, { id: 'success', kind: 'notice', tone: 'success',
    label: appText('connect.readyToUse', { name }) },
  { id: 'done', kind: 'button', primary: true, label: appText('connect.done'), run: handleClose }])
  if (phase === 'error' && state.error) {
    const error = connectErrorPresentation(state.error.code, { appName: name })
    items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error.message })
    if (error.retryLabel) items.push({ id: 'retry', kind: 'button', primary: true,
      label: error.retryLabel, run: connect.retry })
    items.push({ id: 'technical', kind: 'row', label: appText('connect.technicalDetails'),
      detail: details ? [state.error.code, state.error.detail].filter(Boolean).join(' · ') : undefined,
      run: () => reveal(!details) })
  } else if (phase === 'needs_secret') {
    items.push({ id: 'intro', kind: 'notice', label: appText('connect.keyIntro', { name }) })
    if (state.connectionId) items.push({ id: 'add', kind: 'button', primary: true, label: appText('connect.addKey'),
      run: () => review.setSecretConnectionId(state.connectionId) })
  } else {
    items.push({ id: 'expectation', kind: 'notice', label: phase === 'idle' || phase === 'probing'
      ? appText('connect.startingSignIn', { name }) : review.authExpectation ?? connectAuthType(app) })
    for (const step of connectSteps(state, name)) items.push({ id: 'step-' + step.id,
      kind: step.status === 'active' ? 'loading' : 'notice', label: (step.status === 'done' ? '✓ ' : '') + step.label })
    if (phase === 'awaiting_authorization') {
      items.push({ id: 'waiting', kind: 'row', label: appText('connect.waiting', { provider: name }),
        detail: appText('connect.finishSignIn') })
      if (connectShowsSlowProviderNote(state)) items.push({ id: 'waiting-more', kind: 'notice',
        label: appText('connect.stillWaiting', { provider: name }) })
      items.push({ id: 'reopen', kind: 'button', label: appText('connect.reopenSignIn'), run: connect.reopenAuthorization })
      cancel.run = review.cancelSignIn
    }
  }
  return show([...items, cancel])
}

function Secret({ frame, review, app }: Setup) {
  const { t } = useTranslation('common')
  const key = useAppSecret({ app, connectionId: review.secretConnectionId, canShare: review.canShare,
    initialFieldValues: app.fieldsBeforeConnect ? review.fieldValues : undefined,
    onClose: () => review.setSecretConnectionId(null), onSaved: review.connect.verifyConnection })
  const busy = key.setSecret.isPending
  const shared = review.canShare && key.credentialScope === 'shared'
  const items: AdminItem[] = [
    { id: 'intro', kind: 'notice', label: appText('secret.description') }, ...appGuide(app.slug, t('helpRail.guide')),
    ...fields(app, 'key', key.fields, key.fieldValues, key.errors.fieldErrors),
  ]
  if (review.canShare) items.push({ id: 'audience', kind: 'chips', label: appText('secret.audience'),
    selected: key.credentialScope, choices: (['personal', 'shared'] as const).map(id => ({
      id, label: appText('secret.' + id), run: () => key.setCredentialScope(id),
    })) })
  items.push({ id: 'help', kind: 'notice', label: appText(!review.canShare ? 'secret.personalOnly'
    : shared ? 'secret.sharedHelp' : 'secret.personalHelp') },
  { id: 'private', kind: 'secret', label: appText('secret.keyLabel'), form: 'key', required: true,
    disabled: busy, error: key.errors.fieldErrors.secret })
  if (key.errors.formError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: key.errors.formError })
  items.push({ id: 'save', kind: 'submit', primary: true, form: 'key', label: appText(busy ? 'secret.saving' : 'secret.save'),
    disabled: busy, run: values => void key.save(values.private ?? '', addresses(app, 'key', values)) },
  { id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: busy, run: key.close })
  return <AdminContent {...frame} sheet={{ title: appText('secret.title'), close: key.close, items }} />
}

function Client({ frame, review, app }: Setup) {
  const { t } = useTranslation('common')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const { state, submitClient } = review.connect
  const items: AdminItem[] = [{ id: 'instructions', kind: 'notice',
    label: ownClientInstructions(app.id, state.serviceAccount, app.displayName) }]
  if (state.redirectUri) items.push({ id: 'redirect', kind: 'code', label: appText('ownClient.redirectUri'),
    value: state.redirectUri, copy: t('copy'), copied: t('copied') })
  const list = app.connectionFields ?? []
  items.push(...fields(app, 'client', list, review.fieldValues, errors),
    { id: 'clientId', kind: 'field', label: appText('ownClient.clientId'), value: '', form: 'client',
      required: true, error: errors.clientId },
    { id: 'clientSecret', kind: 'secret', label: appText('ownClient.clientSecret'), form: 'client',
      required: true, detail: appText('ownClient.secretNote'), error: errors.clientSecret },
    { id: 'save', kind: 'submit', primary: true, label: appText('ownClient.save'), form: 'client', run: values => {
      const result = checkAppClient(list, addresses(app, 'client', values), app.displayName,
        values.clientId ?? '', values.clientSecret ?? '', t('required'))
      setErrors(result.errors)
      if (!Object.keys(result.errors).length) submitClient(result.client)
    } },
    { id: 'cancel', kind: 'button', label: appText('connect.cancel'), run: review.handleClose })
  return <AdminContent {...frame} sheet={{ title: appText('connect.connectTitle', { name: app.displayName }),
    close: review.handleClose, items }} />
}
