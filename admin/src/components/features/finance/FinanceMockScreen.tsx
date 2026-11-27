import { withInvoiceRoute, invoiceNavigationPath } from './invoice-identity'
import { reportNavigationPath, withReportRoute } from './report-route'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewport } from '../../../hooks/useViewport'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { Icon } from '../../primitives/icons'
import { Skeleton } from '../../primitives/Skeleton'
import { MockNodes } from './MockNodes'
import { updateFinanceMock, useFinanceMock } from './mock-store'
import { mockText, visibleHeaderControls, type MockAction, type MockScreen, type MockRuntime } from './mock-types'
import manifest from './data/manifest.json'
import navigation from './data/navigation.json'
import { financePresentation } from './mock-presentation'
import { FinanceHelpLayout } from './FinanceHelpLayout'
import { financePresentationText } from './finance-presentation-copy'
import { applyFinanceCommand } from './finance-transition'
import { projectFinanceRecords } from './finance-record-presentation'
import { editReceiptField, receiptFieldValues, receiptViewState } from './receipt-record'
import { receiptSourceScreenId } from './receipt-projection'
import { ReceiptRecordActions } from './ReceiptRecordActions'
import { editReceiptLineField } from './receipt-lines'
import { receiptNavigationPath, withReceiptRoute } from './receipt-route'
import { setFinanceSearch, presentFinanceList, financeSearchFields } from './finance-search'
import { FinanceRecordActions } from './FinanceRecordActions'
import { businessFieldValues, setBusinessField, publishBusinessState } from './business-record'
import { invoiceFieldErrors } from './invoice-editor'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { saveDownloadBlob } from '../../../lib/uploads'
import { readTeamContentContext } from '../../../lib/team-content-context'
import { financeInventory } from './finance-inventory'
import { financePageIcon } from './finance-navigation'
import { IdentityTile } from '../../primitives/IdentityTile'
import { Notice } from '../../primitives/Notice'
import { settingsError, settingsFieldDestination, settingsFieldValues } from './settings-runtime'
import { ledgerFieldValues } from './ledger-record'
import { ledgerMatchingLabel } from './ledger-reconciliation'
import { ledgerMovementForScreen } from './ledger-identity'
import { beginFileSelection, finishFileSelection, fileScreens, inspectReceiptFile } from './receipt-files'
import { editIntakeField, intakeFieldValues } from './intake-rules'
import { isReceiptSourceScreen, receiptOriginal, selectReceiptOriginal } from './receipt-source'
import { FinanceTaskPresentation, type FinanceScreenAddress, type FinanceScreenPresentation } from './FinanceTaskPresentation'
import { FinanceTaskDialog } from './FinanceTaskDialog'
import { financeTaskContent, findFinanceTaskControl, findFinanceTaskDismiss } from './finance-task-content'
import { sharedFinanceFieldErrors } from './finance-field-errors'
import { collectionFieldValues } from './collection-presentation'
import { retailReceiptSession, retainRetailReceipts } from './retail-record'
import { retailNavigationPath, withRetailRoute } from './retail-route'
import { useCashTaskRetirement } from './useCashTaskRetirement'
import { actorForScreen, agentFieldValues } from './agent-model'
import { handleFinanceExportFile } from './agent-file-actions'
import { FinanceMenu } from './FinanceMenu'
import { financeAuthoredMenus } from './finance-menu'
import { financeHeaderAction, financeHeaderAssistant } from './finance-header'
import { FinanceLanguageSettings, type FinanceLanguageSettingsHandle } from './FinanceLanguageSettings'
import { sourceEvidenceLayout } from './source-evidence-presentation'
import { FinanceTags } from './FinanceTags'

type ScreenInventory = Record<string, MockScreen>
let desktopScreens: Promise<ScreenInventory> | undefined
let phoneScreens: Promise<ScreenInventory> | undefined
const loadScreens = async (phone: boolean) => {
  // The source-coverage gate verifies these catalogues. Keep their thousands of literal
  // properties out of the compiler and parse each lazy asset once per session.
  desktopScreens ??= import('./data/desktop.json?raw').then(asset => JSON.parse(asset.default) as ScreenInventory)
    .catch(error => { desktopScreens = undefined; throw error })
  if (phone) phoneScreens ??= import('./data/mobile.json?raw').then(asset => JSON.parse(asset.default) as ScreenInventory)
    .catch(error => { phoneScreens = undefined; throw error })
  const [desktop, mobile] = await Promise.all([desktopScreens, phone ? phoneScreens : undefined])
  return financeInventory(desktop, mobile)
}

/** Native Nessie controls over the complete, authored Finance mock inventory. */
export const FinanceMockScreen = (address: FinanceScreenAddress) => <FinanceTaskPresentation address={address}
  render={props => <FinanceScreenContent {...props} />} />

const FinanceScreenContent = ({ screenId, page, pageSize, receiptId, reportSourceId,
  retailAccountId, retailReceiptId, movementId, scheduleId, sourceId, sourcePage, invoiceId,
  active, task, open }: FinanceScreenPresentation) => {

  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const phone = !useViewport().atLeast.md
  const [loaded, setLoaded] = useState<{ phone: boolean; screens: Record<string, MockScreen> } | null>(null)
  const stored = useFinanceMock()
  const teamContext = readTeamContentContext()
  const snapshot = useMemo(() => {
    const receiptScope = withReceiptRoute(withInvoiceRoute(stored, invoiceId), receiptId, movementId, scheduleId,
      sourceId, sourcePage)
    const scoped = withRetailRoute(withReportRoute(receiptScope, reportSourceId),
      retailAccountId, retailReceiptId)
    return { ...scoped, state: receiptViewState(publishBusinessState(scoped), screenId) }
  }, [stored, receiptId, screenId, reportSourceId, retailAccountId, retailReceiptId,
    movementId, scheduleId, sourceId, sourcePage, invoiceId])

  useCashTaskRetirement(screenId, snapshot, active)
  const { openAttachment, attachmentViewer } = useAttachmentViewer(null, { blocking: Boolean(task) })
  const [downloadFailed, setDownloadFailed] = useState(false)
  const languageEditor = useRef<FinanceLanguageSettingsHandle>(null)
  const exportSurface = useMemo(() => ({ screenId, active, epoch: snapshot.epoch, controller: new AbortController() }),
    [screenId, active, snapshot.epoch])
  useEffect(() => () => exportSurface.controller.abort(), [exportSurface])
  useEffect(() => {
    if (active && Object.hasOwn(navigation.destinations, screenId)) {
      updateFinanceMock(current => current.menuScreen === screenId ? current : { ...current, menuScreen: screenId })
    }
  }, [active, screenId])
  useEffect(() => {
    let current = true
    void loadScreens(phone).then(screens => {
      if (current) setLoaded({ phone, screens })
    })
    return () => { current = false }
  }, [phone])
  const rawScreen = loaded?.phone === phone
    ? loaded.screens[`${phone ? 'm_' : ''}${receiptSourceScreenId(screenId, snapshot)}`] : undefined
  const view = useMemo(() => rawScreen && loaded ? presentFinanceList(
    projectFinanceRecords(rawScreen, screenId, snapshot, loaded.screens), screenId, snapshot, loaded.screens,
    { empty: t('noMatches'), clear: t('clearSearch'), count: count => t('matchingCount', { count }) }, page, pageSize)
    : undefined, [rawScreen, loaded, screenId, snapshot, t, page, pageSize])
  const screen = view?.screen
  const presentation = useMemo(() => screen ? financePresentation(screen) : undefined, [screen])
  const navigate = (route: string) => act([{ type: 'navigation', targetRoute: route }])
  const act = (actions: MockAction[], nodeId?: string, dismiss = false) => {
    if (teamContext.signal.aborted) return
    if (handleFinanceExportFile(snapshot, nodeId, teamContext, openAttachment, updateFinanceMock,
      route => { if (!exportSurface.controller.signal.aborted) {
         const path = reportNavigationPath(receiptNavigationPath(route, snapshot), snapshot)
         void open(invoiceNavigationPath(retailNavigationPath(path, snapshot), snapshot))
      } })) return
    if (phone && nodeId !== 'finance-menu-doorway'
      && (navigation.controls as Record<string, string>)[nodeId ?? ''] === 'financeMenu') {
      void open('/finance')
      return
    }
    const target = actions.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    const retailOriginal = ['retail-original-view', 'retail-original-download'].includes(nodeId ?? '')
    const exactDownload = nodeId?.startsWith('receipt-original-download:') ? nodeId.split(':') : undefined
    if ((target?.endsWith('_download') || ['receipt-original-view', 'receipt-original-download'].includes(nodeId ?? '')
      || retailOriginal || exactDownload)
      && (isReceiptSourceScreen(screenId) || retailOriginal || exactDownload) && loaded) {
      const original = exactDownload ? selectReceiptOriginal(snapshot,
        { receiptId: exactDownload[1]!, sourceId: exactDownload[2]! }, loaded.screens)
        : receiptOriginal(retailOriginal ? retailReceiptSession(snapshot) : snapshot,
          retailOriginal ? 'receipt_source' : screenId, loaded.screens)
      if (original.blob) {
        const { blob, filename } = original
        setDownloadFailed(false)
        if (nodeId === 'receipt-original-view' || nodeId === 'retail-original-view') {
          openAttachment({ id: `finance-${original.source?.id}-${original.page}`, filename,
            mime: original.source?.mime ?? blob.type, localBlob: blob })
        } else void saveDownloadBlob(blob, filename, teamContext).catch(() => {
          if (!teamContext.signal.aborted) setDownloadFailed(true)
        })
      } else setDownloadFailed(true)
      return
    }
    if (nodeId === 'button_1534') {
      const address = snapshot.records.receipts.intake.address
      // The destination always provides a selected address, including when clipboard permission is refused.
      void navigator.clipboard?.writeText(address).catch(() => undefined)
    }
    let destination: string | undefined
    let nextSession = snapshot
    updateFinanceMock(current => {
      const businessListRoute = ['invoices', 'invoices_page_2'].includes(screenId)
        ? `invoices?page=${(page ?? (screenId.endsWith('_page_2') ? 1 : 0)) + 1}&limit=${pageSize ?? 3}` : undefined
      const receiptScope = withReceiptRoute(withInvoiceRoute(current, invoiceId), receiptId, movementId, scheduleId,
        sourceId, sourcePage)

      const scoped = withRetailRoute(withReportRoute(receiptScope, reportSourceId),
        retailAccountId, retailReceiptId)
      const result = applyFinanceCommand(scoped,
        { screen: screenId, nodeId, actions, businessListRoute })
      destination = result.destination
      nextSession = result.session
      return result.session
    })
    if (destination) open(invoiceNavigationPath(retailNavigationPath(
      reportNavigationPath(receiptNavigationPath(destination, nextSession), nextSession), nextSession), nextSession),
      undefined, nodeId, !task?.dismissToDestination && (dismiss || Boolean(task && nodeId === task.dismissId)))
  }
  const runtime: MockRuntime = {
    screenId,
    fieldIdPrefix: active ? undefined : `background-${screenId}-`,
    fieldErrors: { ...sharedFinanceFieldErrors(screenId, snapshot), ...invoiceFieldErrors(screenId, snapshot) },
    state: snapshot.state,
    labels: { 'business-record-invoice-payment': t('recordPayment'), 'business-overage-entry': t('allocateReceipt'),
      'business-supplier-defaults': t('supplierDefaults'), 'business-payment-cash': t('viewAccount'),
      'business-payment-invoice': t('viewInvoice'),
      'business-refund-entry': t('recordRefund'), ...Object.fromEntries(Object.keys(snapshot.records.business.invoices)
        .map(id => [`business-history-${id}`, t('history')])),
      button_2916: t('ledgerControls.reviewCardPayment'), button_2919: t('ledgerControls.recordCardPayment'),
      ...screenId === 'transaction_new' && snapshot.fields['transaction_new:select_617'] === 'Transfer'
        ? { button_634: t('ledgerControls.continueTransfer') }
        : screenId === 'transaction_new' && snapshot.fields['transaction_new:select_617'] === 'Balance adjustment'
          ? { button_634: t('ledgerControls.continueAdjustment') } : {},
      button_2652: t(`ledgerControls.${ledgerMatchingLabel(snapshot)}`),
      button_3237: t('ledgerControls.reopenAndEdit', { name: ledgerMovementForScreen(snapshot,
    screenId)?.payee ?? '' }),
      button_3372: t('ledgerControls.recordPurchase'), button_3379: t('ledgerControls.recordPurchase'),
      ...Object.fromEntries((screen?.context ?? []).flatMap(node => {
      const key = (navigation.controls as Record<string, string>)[node.id]
      return key ? [[node.id, t(key)]] : []
    })) },
    fields: { ...receiptFieldValues(screenId, snapshot), ...businessFieldValues(screenId, snapshot),
      ...ledgerFieldValues(screenId, snapshot),
      ...Object.fromEntries(Object.entries(snapshot.fields).filter(([key]) => key.startsWith(`${screenId}:`))
        .map(([key, value]) => [key.slice(screenId.length + 1), value])), ...settingsFieldValues(snapshot, screenId),
      ...intakeFieldValues(snapshot, screenId), ...collectionFieldValues(snapshot, screenId),
      ...agentFieldValues(snapshot, screenId),
      ...Object.fromEntries(Object.entries(snapshot.fields)
        .filter(([key]) => invoiceId && key.startsWith(invoiceId + ':' + screenId + ':'))
        .map(([key, value]) => [key.slice((invoiceId + ':' + screenId + ':').length), value])) },
    act, navigate,
    files: fileScreens.has(screenId) || screenId === 'retail_capture' ? (_id, files) => {
      const epoch = snapshot.epoch
      let sourceStart = 0
      const scoped = (current: typeof snapshot) => screenId === 'retail_capture'
        ? retailReceiptSession(current)
        : withReceiptRoute(withInvoiceRoute(current, invoiceId), receiptId, movementId, scheduleId,
          sourceId, sourcePage)

      const retain = (current: typeof snapshot, next: typeof snapshot) => screenId === 'retail_capture'
        ? retainRetailReceipts(current, next) : next
      updateFinanceMock(current => {
        sourceStart = scoped(current).records.receipts.intake.nextSource
        return retain(current, beginFileSelection(scoped(current), screenId, files.length))
      })
      void Promise.all(files.map((file, index) => inspectReceiptFile(file, `file-${sourceStart + index}`)))
        .then(choices => {
          if (!teamContext.signal.aborted) updateFinanceMock(current => current.epoch === epoch
            ? retain(current, finishFileSelection(scoped(current), screenId, choices, sourceStart)) : current)
        }).catch(() => {
          if (!teamContext.signal.aborted) updateFinanceMock(current => current.epoch === epoch
            ? retain(current, finishFileSelection(scoped(current), screenId, [], sourceStart)) : current)
        })
    } : undefined,
    field: (id, value) => {
      if (teamContext.signal.aborted) return
      updateFinanceMock(stored => {
        const current = withInvoiceRoute(withRetailRoute(stored, retailAccountId, retailReceiptId), invoiceId)
        return editIntakeField(current, screenId, id, value)
        ?? editReceiptField(withReceiptRoute(current, receiptId, movementId, scheduleId, sourceId, sourcePage),
          screenId, id, value)
        ?? editReceiptLineField(withReceiptRoute(current, receiptId, movementId, scheduleId, sourceId, sourcePage),
          screenId, id, value)

        ?? setBusinessField(current, screenId, id, value)
        ?? setFinanceSearch(current, screenId, id, value)
      })
      const target = settingsFieldDestination(screenId, id, value)
      if (target) void open(receiptNavigationPath(target, snapshot))
      if (financeSearchFields[id] && (page || screenId.endsWith('_page_2'))) {
        void open(reportNavigationPath(receiptNavigationPath(financeSearchFields[id]!, snapshot), snapshot),
          { replace: true })
      }
    },
  }
  const sourceTitle = (manifest.titles as Record<string, string>)[screenId]
  const content = presentation?.content ?? []
  const headingNode = content[0]?.children?.find(node => node.component === 'heading')
  const heading = headingNode?.props?.text
  const headingKey = headingNode?.props?.textKey
  const title = typeof headingKey === 'string' ? t(headingKey, headingNode?.props?.textValues as Record<string, unknown> ?? {})
    : typeof heading === 'string' ? heading
    : sourceTitle ? financePresentationText(sourceTitle) : undefined
  const hasHeader = content[0]?.component === 'row'
  const header = visibleHeaderControls(hasHeader ? content[0]!.children ?? [] : [], snapshot.state)
    .filter(node => !presentation?.helpControlIds.has(node.id) && !financeHeaderAssistant(node))
  const back = header.find(node => node.props?.label === 'Back')
  const actions = header.filter(node => node.component === 'button' && node !== back).map(node => {
    const action = financeHeaderAction(node)
    const label = action.labelKey ? t(`headerActions.${action.labelKey}`) : runtime.labels?.[node.id]
      ?? (node.props?.labelKey ? t(mockText(node.props.labelKey)) : mockText(node.props?.label))
    return { id: node.id, label, title: label, priority: 1, primary: node.props?.variant === 'primary',
      icon: action.icon, compact: phone, onSelect: () => act(node.interaction ?? [], node.id) }
  })
  const actor = actorForScreen(snapshot, screenId)
  const fieldIssueKeys = Object.values(runtime.fieldErrors ?? {}).map(issue => typeof issue === 'string' ? issue : issue.key)
  const settingsNotice = settingsError(snapshot, screenId) && !fieldIssueKeys.some(key => key.startsWith('validation.'))
  const ledgerNotice = snapshot.records.ledger.error?.screen === screenId
    && !fieldIssueKeys.some(key => key.startsWith('ledgerValidation.'))
  const body = hasHeader ? content.slice(content[1]?.component === 'divider' ? 2 : 1) : content
  const sourceLayout = sourceEvidenceLayout(screenId, body)
  const recordActions = <>
    {screen && active ? <FinanceRecordActions screenId={screenId} session={snapshot} field={runtime.field}
      command={(id, targetRoute) => act([{ type: 'navigation', targetRoute }], id)} /> : null}
    {screen && active ? <ReceiptRecordActions screenId={screenId} session={snapshot} blocking={Boolean(task)}
      command={(id, targetRoute) => act([{ type: 'navigation', targetRoute }], id)} /> : null}
  </>
  if (task) {
    const dismiss = findFinanceTaskDismiss(content, snapshot.state)
      ?? findFinanceTaskControl(content, task.dismissId) ?? back
    const close = () => {
      if (screenId === 'account_locale') languageEditor.current?.discard()
      if (task.dismissWithoutCommand) {
        open(`/finance/${task.home}`, undefined, undefined, true)
        return
      }
      act(dismiss?.interaction ?? [{ type: 'navigation', targetRoute: task.home }], dismiss?.id, true)
    }
    const compact = financeTaskContent(body, snapshot.state, dismiss?.id)
    const dismissLabel = task.dismissId || dismiss?.taskDismiss ? runtime.labels?.[dismiss?.id ?? '']
      ?? (dismiss?.props?.labelKey ? t(mockText(dismiss.props.labelKey)) : mockText(dismiss?.props?.label)) : undefined
    const languageFormId = `finance-language-${snapshot.epoch}`
    return <FinanceTaskDialog key={screenId}
      title={screenId === 'account_locale' ? t('languageTitle') : title ?? t('financeMenu')}
      screenId={screenId} onClose={close}
      dismissId={dismiss?.id} dismissLabel={dismissLabel || undefined}
      footer={screenId === 'account_locale'
        ? <button type="submit" form={languageFormId} className="admin-button admin-button-primary">{common('save')}</button>
        : <MockNodes nodes={compact.actions} runtime={runtime} />}
      help={presentation?.help.length ? <MockNodes nodes={presentation.help} runtime={runtime} /> : undefined}>
      {settingsNotice ? <Notice tone="danger" role="alert">
        {t(`validation.${settingsError(snapshot, screenId)}`)}</Notice> : null}
      {ledgerNotice ? <Notice tone="danger" role="alert">
        {t(`ledgerValidation.${snapshot.records.ledger.error!.key}`)}</Notice> : null}
      {downloadFailed ? <Notice tone="danger" role="alert">{t('downloadFailed')}</Notice> : null}
      {screenId === 'account_locale' ? <FinanceLanguageSettings key={snapshot.epoch} editorRef={languageEditor}
        formId={languageFormId} hideActions onReturn={() => act([{ type: 'navigation', targetRoute: task.home }], undefined, true)} />
        : screen ? <MockNodes nodes={compact.nodes} runtime={runtime} /> : <Skeleton label={t('loading')} variant="detail" />}
      {recordActions}{attachmentViewer}
    </FinanceTaskDialog>
  }
  const pageView = <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-screen={screenId}>
    <ScreenHeader active={active} role={active ? 'screen' : 'panel'} title={financeAuthoredMenus.has(screenId) ? t('financeMenu')
      : screenId === 'account_locale' ? t('languageTitle') : title ?? t('notFound')}
      wrapTitle flowOwnsBack={Boolean(back)}
      onBack={back ? () => {
        if (screenId === 'account_locale') languageEditor.current?.discard()
        act(back.interaction ?? [], back.id)
      } : undefined}
      leading={screenId === 'clients_customer' ? <IdentityTile size={24} imageUrl={null}
        label={title ?? t('notFound')} fallback={{ kind: 'initials', text: 'OC' }} />
        : screenId.startsWith('agent_') || screenId === 'readonly_agent' ? <IdentityTile size={24} imageUrl={null}
        label={actor} fallback={{ kind: 'initials', text: actor === 'Personal assistant' ? 'PA' : 'CFO' }} />
        : <Icon name={financePageIcon(screenId,
          mockText(content[0]?.children?.find(node => node.component === 'icon')?.props?.name))} size="lg" />}
      actions={actions} />
    <PageBody>
      <div className="grid min-w-0 gap-3">
      {downloadFailed ? <p role="alert">{t('downloadFailed')}</p> : null}
      {settingsNotice ? <Notice tone="danger" role="alert">
        {t(`validation.${settingsError(snapshot, screenId)}`)}</Notice> : null}
      {ledgerNotice ? <Notice tone="danger" role="alert">{t(`ledgerValidation.${snapshot.records.ledger.error!.key}`)}</Notice>
        : null}
      {!title ? <p role="alert">{t('notFound')}</p> : !screen ? <Skeleton label={t('loading')} variant="detail" />
        : <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <MockNodes nodes={screen.context.filter(node => {
              const control = (navigation.controls as Record<string, string>)[node.id]
              return control !== 'switchTeam' && (!financeAuthoredMenus.has(screenId) || control !== 'financeMenu')
            })}
              runtime={{ ...runtime, compactControls: true }} /></div>
          {financeAuthoredMenus.has(screenId)
            ? <FinanceMenu screen={screenId} menuScreen={snapshot.menuScreen} frame="pane" />
            : screenId === 'account_locale' ? <FinanceLanguageSettings key={snapshot.epoch} editorRef={languageEditor}
              onReturn={() => navigate('reporting_preferences')} />
              : screenId === 'tags' ? <FinanceTags key={snapshot.epoch} nodes={sourceLayout.body} runtime={runtime} />
                : <MockNodes key={snapshot.epoch} nodes={sourceLayout.body} runtime={runtime} />}</div>}
      {recordActions}
      </div>
    </PageBody>
    {sourceLayout.footer.length ? <PageFooter className="grid min-w-0 gap-2 border-t border-[color:var(--line)] py-3">
      <MockNodes nodes={sourceLayout.footer} runtime={runtime} />
    </PageFooter> : null}
    {view?.pagination ? <PageFooter><PaginationFooter canNext={view.pagination.page + 1 < view.pagination.pageCount}
      canPrevious={view.pagination.page > 0} page={view.pagination.page} pageCount={view.pagination.pageCount}
      pageSize={view.pagination.pageSize}
      label={t('list.range', { start: view.pagination.total ? view.pagination.page * view.pagination.pageSize + 1 : 0,
        end: Math.min((view.pagination.page + 1) * view.pagination.pageSize, view.pagination.total),
        total: view.pagination.total })}
      onPageChange={next => { void open(reportNavigationPath(receiptNavigationPath(`${view.pagination!.home}?page=${next + 1}`
        + `&limit=${view.pagination!.pageSize}`, snapshot), snapshot), { replace: true }) }}
      onPageSizeChange={next => { void open(reportNavigationPath(receiptNavigationPath(`${view.pagination!.home}?page=1&limit=${next}`, snapshot), snapshot),
        { replace: true }) }}
    /></PageFooter> : null}
    {attachmentViewer}
  </div>
  return active && presentation?.help.length ? <FinanceHelpLayout screenId={screenId}
    help={<MockNodes nodes={presentation.help} runtime={runtime} />}>{pageView}</FinanceHelpLayout> : pageView
}
