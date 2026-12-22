import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useIssuerEditor } from '../../../../facades/finance-native-issuer/useIssuerEditor'
import { issuerFormPresentation, issuerPagePresentation, issuerTabs } from '../../../../facades/finance-native-issuer/presentation'
import { issuerFailure, type FinanceNativeIssuerGateway } from '../../../../facades/finance-native-issuer/gateway'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { IssuerAppearancePanel } from './IssuerAppearancePanel'
import { IssuerEntityBar } from './IssuerEntityBar'
import { IssuerIdentityFields, IssuerTaxFields } from './IssuerFields'
import { IssuerSeries } from './IssuerSeries'
import { IssuerProposals } from './IssuerProposals'

const secondary = 'admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start'

export function useIssuerSettings(gateway: FinanceNativeIssuerGateway, entityId: string | null,
  lockedCountry: string | null, entityReady: boolean, entitySelectionInvalid: boolean) {
  const { t } = useTranslation('financeNativeIssuer')
  const editor = useIssuerEditor(gateway, entityId, entityReady)
  const open = useOpenRoute()
  const [tab, setTab] = useTabParam('tab', issuerTabs, 'identity')
  const [history, setHistory] = useState(false)
  const buffer = editor.draft.draft
  const actions = editor.discovery.data?.actions
  const model = issuerPagePresentation({
    buffer, tab, history, state: editor.state, active: editor.active,
    failure: entitySelectionInvalid ? 'unavailable'
      : editor.discovery.isError ? issuerFailure(editor.discovery.error)
      : editor.record.isError ? issuerFailure(editor.record.error) : null,
    loadingRecord: Boolean(editor.discovery.data?.ledgerId && editor.record.isLoading),
    canDisplay: Boolean(editor.canDisplay), canConfigure: Boolean(editor.canConfigure),
    canRebase: editor.canRebaseSetup,
    canView: Boolean(actions?.view),
    canRetry: Boolean(buffer.attempt?.action === 'issuer.configure' ? actions?.configure : actions?.createSeries),
    receiptVerified: editor.receiptVerified, conflict: editor.conflict, absent: editor.absent,
    busy: editor.busy, errors: editor.errors,
    currentName: editor.record.data?.issuer?.configuration.business.legalName,
  }, t)
  const form = issuerFormPresentation(buffer.form, editor.errors, Boolean(editor.canConfigure),
    Boolean(buffer.base?.commercialProfile?.ukTaxPointBasis?.evidenceReference), t, lockedCountry)
  const canPrefill = Boolean(editor.canConfigure && !buffer.base && !buffer.attempt && !buffer.form.legalName.trim())
  return { t, editor, model, form, open, setTab, setHistory, actions, canPrefill }
}

const IssuerEditorPage = ({
  gateway,
  embedded,
  entityId,
  lockedCountry,
  entityReady,
  entitySelectionInvalid,
}: {
  gateway: FinanceNativeIssuerGateway
  embedded?: boolean
  entityId: string | null
  lockedCountry: string | null
  entityReady: boolean
  entitySelectionInvalid: boolean
}) => {
  const { editor, model, form, open, setTab, setHistory, actions, canPrefill } =
    useIssuerSettings(gateway, entityId, lockedCountry, entityReady, entitySelectionInvalid)
  const { readNotice, intro, status, pending, retryStorage, rebase, current } = model
  const refresh = <button type="button" className={secondary} onClick={editor.refresh}>{model.refresh.label}</button>
  const content = <div className="grid min-w-0 gap-6" data-nessie-private data-finance-native-issuer>
        <IssuerEntityBar canPrefill={canPrefill} onPrefill={editor.prefillFromEntity} />
        {actions?.view ? <IssuerProposals canConfigure={Boolean(editor.canConfigure)}
          canCreateSeries={Boolean(editor.canCreateSeries)} refresh={editor.refresh} /> : null}
        {intro ? <>
          <p>{intro}</p>
          {status ? <p role={status.alert ? 'alert' : 'status'}>{status.message}</p> : null}
          {pending ? <div className="grid gap-3">
            <p>{pending.hint}</p>
            <div className="flex flex-wrap gap-2">
              {pending.actions.map(action => <button key={action.id} type="button" className={secondary}
                disabled={action.disabled} onClick={() => {
                  if (action.id === 'refresh') editor.refresh()
                  else void editor.perform(action.id)
                }}>{action.label}</button>)}
            </div>
          </div> : null}
          {retryStorage ? <button type="button" className={secondary} disabled={retryStorage.disabled}
            onClick={() => { void editor.retryStorage() }}>{retryStorage.label}</button> : null}
          {rebase ? <Section title={rebase.title} description={rebase.description}>
            <button type="button" className={secondary} disabled={rebase.action.disabled}
              onClick={() => { void editor.continueCurrent() }}>{rebase.action.label}</button>
          </Section> : null}
          {current ? <>
            {current.notice ? <p>{current.notice}</p> : null}
            <TabBar ariaLabel={model.title} touchTarget value={current.tab} onChange={setTab} items={current.tabs} />
            {current.conflict ? <Section title={current.conflict.title} description={current.conflict.description}>
              <p>{current.conflict.name}</p>
              {current.conflict.action ? <button type="button" className={secondary} disabled={current.conflict.action.disabled}
                onClick={() => { void editor.continueCurrent() }}>{current.conflict.action.label}</button> : null}
            </Section> : null}
            {current.tab === 'series' ? <IssuerSeries editor={editor} /> : <form noValidate className="grid min-w-0 gap-6"
              onSubmit={event => { event.preventDefault(); void editor.perform('configure') }}>
              {current.tab === 'identity' ? <IssuerIdentityFields editor={editor} model={form} />
                : current.tab === 'appearance' ? <IssuerAppearancePanel editor={editor} entityId={entityId} />
                  : <IssuerTaxFields editor={editor} model={form} />}
              {current.formError ? <p role="alert">{current.formError}</p> : null}
              {current.showErrors ? <button type="button" className={secondary}
                onClick={() => { if (current.showErrors) setTab(current.showErrors.tab) }}>
                {current.showErrors.label}</button> : null}
              {current.submit ? <button type="submit"
                className="admin-button admin-button-primary admin-button-wrap min-h-11 justify-self-start"
                disabled={current.submit.disabled}>{current.submit.label}</button> : null}
              {current.localHint ? <p className="text-sm text-[color:var(--tx2)]">{current.localHint}</p> : null}
            </form>}
            {model.history ? <>
              <button type="button" className={secondary} aria-expanded={model.history.expanded}
                onClick={() => setHistory(value => !value)}>{model.history.title}</button>
              {model.history.expanded ? <Section title={model.history.title}>
                {model.history.rows.map(row => <div key={row.id} className="grid gap-1 break-words">
                  <p>{row.label}</p><p>{row.value}</p><p>{row.status}</p>
                </div>)}
              </Section> : null}
            </> : null}
          </> : null}
        </> : null}
        {readNotice ? <><p role={readNotice.alert ? 'alert' : 'status'}>{readNotice.message}</p>{readNotice.retry && refresh}</> : null}
      </div>
  return embedded ? content : <div className="flex h-full min-h-0 min-w-0 flex-col">
    <ScreenHeader title={model.title} leading={<Icon name="organisation" size="lg" />} wrapTitle
      onBack={() => { void open(model.back.path) }} />
    <PageBody>{content}</PageBody>
  </div>
}

type IssuerPageProps = { gateway?: FinanceNativeIssuerGateway; embedded?: boolean }
export const FinanceNativeIssuerPage = ({ gateway, embedded }: IssuerPageProps = {}) => {
  const { t } = useTranslation('financeNativeIssuer')
  const admission = useFinancePageAdmission()
  const { activeEntity, activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  const open = useOpenRoute()
  if (!gateway || !admission.enabled) return embedded ? <p role="status">{t('unavailable')}</p> : <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('title')} leading={<Icon name="organisation" size="lg" />}
      onBack={() => { void open('/finance/live') }} />
    <PageBody><p role="status">{t('unavailable')}</p></PageBody>
  </div>
  return (
    <IssuerEditorPage
      key={`${admission.identity}:${entitySelectionInvalid ? 'invalid' : (activeEntityId ?? 'default')}`}
      gateway={gateway}
      embedded={embedded}
      entityId={activeEntityId}
      lockedCountry={activeEntity?.countryCode ?? null}
      entityReady={!entityLoading && !entitySelectionInvalid}
      entitySelectionInvalid={entitySelectionInvalid}
    />
  )
}
