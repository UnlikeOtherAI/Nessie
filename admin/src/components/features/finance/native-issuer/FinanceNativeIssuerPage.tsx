import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useIssuerEditor } from '../../../../facades/finance-native-issuer/useIssuerEditor'
import type { FinanceNativeIssuerGateway } from '../../../../facades/finance-native-issuer/gateway'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { IssuerIdentityFields } from './IssuerFields'
import { IssuerTaxFields } from './IssuerTaxFields'
import { IssuerSeries } from './IssuerSeries'

const tabs = ['identity', 'tax', 'series'] as const
const secondary = 'admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start'
const IssuerEditorPage = ({ gateway }: { gateway: FinanceNativeIssuerGateway }) => {
  const { t } = useTranslation('financeNativeIssuer')
  const editor = useIssuerEditor(gateway)
  const open = useOpenRoute()
  const [tab, setTab] = useTabParam('tab', tabs, 'identity')
  const [history, setHistory] = useState(false)
  const buffer = editor.draft.draft
  const pending = Boolean(buffer.attempt)
  const canRetry = buffer.attempt?.action === 'issuer.configure' ? editor.discovery.data?.actions.configure
    : editor.discovery.data?.actions.createSeries
  const status = buffer.receipt ? editor.receiptVerified ? 'accepted' : 'unavailable' : !pending && buffer.touched.length
    && ['', 'saved', 'local'].includes(editor.state) ? 'local' : editor.state
  const failure = editor.discovery.isError || editor.record.isError
  const showCurrent = editor.canDisplay && buffer.initialized
  const retryReads = <button type="button" className={secondary} onClick={editor.refresh}>{t('refresh')}</button>
  const help = <div className="grid gap-4"><p>{t('help.identity')}</p><p>{t('help.series')}</p>
    <p>{t('help.recovery')}</p><p>{t('supportedBounds')}</p></div>
  return <FinanceHelpLayout screenId="native-issuer" help={help}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-native-issuer>
      <ScreenHeader title={t('title')} leading={<Icon name="organisation" size="lg" />} wrapTitle
        onBack={() => { void open('/finance/live') }} />
      <PageBody>
        <div className="grid min-w-0 gap-6" data-nessie-private>
          {!editor.active ? <><p role={failure ? 'alert' : 'status'}>{t(failure ? 'unavailable' : 'loading')}</p>{retryReads}</>
            : <>
              <p>{t('intro')}</p>
              <p className="text-sm text-[color:var(--tx2)]">{t('issuanceUnavailable')}</p>
              {status ? <p role={['invalid', 'conflict', 'collision', 'storage', 'unavailable', 'denied'].includes(status)
                ? 'alert' : 'status'}>{t('status.' + status)}</p> : null}
              {pending ? <div className="grid gap-3">
                <p>{t('pendingHint')}</p>
                <div className="flex flex-wrap gap-2">
                  {editor.discovery.data?.actions.view ? <button type="button" className={secondary}
                    disabled={editor.busy} onClick={() => { void editor.perform('check') }}>{t('check')}</button> : null}
                  {canRetry && !editor.receiptVerified && status !== 'collision' ? <button type="button" className={secondary}
                    disabled={editor.busy} onClick={() => { void editor.perform('retry') }}>{t('retryExact')}</button> : null}
                  {buffer.receipt ? retryReads : null}
                </div>
              </div> : null}
              {status === 'storage' ? <button type="button" className={secondary} disabled={editor.busy}
                onClick={() => { void editor.retryStorage() }}>{t('retryStorage')}</button> : null}
              {editor.canRebaseSetup ? <Section title={t('changedTitle')} description={t('changedHint')}>
                <button type="button" className={secondary} disabled={editor.busy}
                  onClick={() => { void editor.continueCurrent() }}>{t('reviewLatest')}</button>
              </Section> : null}
              {showCurrent ? <>
                {!editor.canConfigure ? <p>{t('viewOnly')}</p> : null}
                <TabBar ariaLabel={t('title')} touchTarget value={tab} onChange={setTab}
                  items={tabs.map(value => ({ value, label: t('tabs.' + value) }))} />
                {editor.conflict || pending && ['conflict', 'invalid'].includes(editor.state) ? <Section title={t('changedTitle')} description={t('changedHint')}>
                  <p>{editor.record.data?.issuer?.configuration.business.legalName || t('missing')}</p>
                  {!pending || editor.absent && ['conflict', 'invalid'].includes(editor.state) ? <button type="button" className={secondary}
                    disabled={editor.busy} onClick={() => { void editor.continueCurrent() }}>{t('reviewLatest')}</button> : null}
                </Section> : null}
                {tab === 'series' ? <IssuerSeries editor={editor} /> : <form noValidate className="grid min-w-0 gap-6"
                  onSubmit={event => { event.preventDefault(); void editor.perform('configure') }}>
                  {tab === 'identity' ? <IssuerIdentityFields editor={editor} /> : <IssuerTaxFields editor={editor} />}
                  {editor.errors[''] ? <p role="alert">{t('invalidField')}</p> : null}
                  {Object.keys(editor.errors).length ? <button type="button" className={secondary} onClick={() => {
                    const identity = ['legalName', 'address1', 'locality', 'region', 'postalCode', 'addressCountry',
                      'registrations', 'taxRegistrations', 'contact', 'registerEntry', 'legalForm']
                    setTab(Object.keys(editor.errors).some(field => identity.includes(field)) ? 'identity' : 'tax')
                  }}>{t('showErrors')}</button> : null}
                  {editor.canConfigure ? <button type="submit"
                    className="admin-button admin-button-primary admin-button-wrap min-h-11 justify-self-start"
                    disabled={editor.busy || pending || editor.conflict}>{t('save')}</button> : null}
                  {editor.canConfigure ? <p className="text-sm text-[color:var(--tx2)]">{t('localHint')}</p> : null}
                </form>}
                {buffer.history.length ? <>
                  <button type="button" className={secondary} aria-expanded={history}
                    onClick={() => setHistory(value => !value)}>{t('previousAttempts')}</button>
                  {history ? <Section title={t('previousAttempts')}>
                    {buffer.history.map(row => <div key={row.attempt.command.key} className="grid gap-1 break-words">
                      <p>{t(row.attempt.action === 'issuer.configure' ? 'savedIssuer' : 'savedSeries')}</p>
                      <p>{row.attempt.action === 'issuer.configure'
                        ? row.attempt.command.configuration.business.legalName || t('missing') : row.attempt.command.prefix || t('noPrefix')}</p>
                      <p>{t(row.receipt ? 'historyAccepted' : 'historyRefused')}</p>
                    </div>)}
                  </Section> : null}
                </> : null}
              </> : <><p role="status">{t(editor.discovery.data?.actions.view ? 'unavailable' : 'readDenied')}</p>{retryReads}</>}
            </>}
        </div>
      </PageBody>
    </div>
  </FinanceHelpLayout>
}
/** Parent 13 owns /finance/live/issuer; parent 14 supplies the authenticated strict transport adapter. */
export const FinanceNativeIssuerPage = ({ gateway }: { gateway?: FinanceNativeIssuerGateway } = {}) => {
  const { t } = useTranslation('financeNativeIssuer')
  const admission = useFinancePageAdmission()
  const open = useOpenRoute()
  if (!gateway || !admission.enabled) return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('title')} leading={<Icon name="organisation" size="lg" />}
      onBack={() => { void open('/finance/live') }} />
    <PageBody><p role="status">{t('unavailable')}</p></PageBody>
  </div>
  return <IssuerEditorPage key={admission.identity} gateway={gateway} />
}
