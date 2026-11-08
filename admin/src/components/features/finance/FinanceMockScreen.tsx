import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useViewport } from '../../../hooks/useViewport'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { Icon } from '../../primitives/icons'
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
import { businessFieldValues, setBusinessField } from './business-record'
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
import { isReceiptSourceScreen, receiptOriginal } from './receipt-source'
import { FinanceMenu } from './FinanceMenu'
import { financeAuthoredMenus } from './finance-menu'
import { financeHeaderAction, financeHeaderAssistant } from './finance-header'
import { FinanceLanguageSettings, type FinanceLanguageSettingsHandle } from './FinanceLanguageSettings'

const loadScreens = async (phone: boolean) => {
  const [desktop, mobile] = await Promise.all([import('./data/desktop.json'),
    phone ? import('./data/mobile.json') : Promise.resolve(undefined)])
  return financeInventory(desktop.default as unknown as Record<string, MockScreen>,
    mobile?.default as unknown as Record<string, MockScreen> | undefined)
}

/** Native Nessie controls over the complete, authored Finance mock inventory. */
export const FinanceMockScreen = ({ screenId, page, pageSize, receiptId }: {
  screenId: string; page?: number; pageSize?: number; receiptId?: string
}) => {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const phone = !useViewport().atLeast.md
  const [loaded, setLoaded] = useState<{ phone: boolean; screens: Record<string, MockScreen> } | null>(null)
  const stored = useFinanceMock()
  const teamContext = readTeamContentContext()
  const snapshot = useMemo(() => {
    const scoped = withReceiptRoute(stored, receiptId)
    return { ...scoped, state: receiptViewState(scoped, screenId) }
  }, [stored, receiptId, screenId])
  const { openAttachment, attachmentViewer } = useAttachmentViewer(null)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const languageEditor = useRef<FinanceLanguageSettingsHandle>(null)
  useEffect(() => {
    if (Object.hasOwn(navigation.destinations, screenId)) {
      updateFinanceMock(current => current.menuScreen === screenId ? current : { ...current, menuScreen: screenId })
    }
  }, [screenId])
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
  const act = (actions: MockAction[], nodeId?: string) => {
    if (teamContext.signal.aborted) return
    if (phone && nodeId !== 'finance-menu-doorway'
      && (navigation.controls as Record<string, string>)[nodeId ?? ''] === 'financeMenu') {
      void open('/finance')
      return
    }
    const target = actions.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if ((target?.endsWith('_download') || ['receipt-original-view', 'receipt-original-download'].includes(nodeId ?? ''))
      && isReceiptSourceScreen(screenId) && loaded) {
      const original = receiptOriginal(snapshot, screenId, loaded.screens)
      if (original.blob) {
        const { blob, filename } = original
        setDownloadFailed(false)
        if (nodeId === 'receipt-original-view') {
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
      const result = applyFinanceCommand(withReceiptRoute(current, receiptId),
        { screen: screenId, nodeId, actions, businessListRoute })
      destination = result.destination
      nextSession = result.session
      return result.session
    })
    if (destination) void open(receiptNavigationPath(destination, nextSession))
  }
  const runtime: MockRuntime = {
    screenId,
    fieldErrors: invoiceFieldErrors(screenId, snapshot),
    state: snapshot.state,
    labels: { 'business-record-invoice-payment': t('recordPayment'), 'business-overage-entry': t('allocateReceipt'),
      'business-supplier-defaults': t('supplierDefaults'), 'business-payment-cash': t('viewAccount'),
      'business-payment-invoice': t('viewInvoice'),
      'business-refund-entry': t('recordRefund'), ...Object.fromEntries(['inv012', 'inv013', 'inv014', 'inv015']
        .map(id => [`business-history-${id}`, t('history')])),
      button_2916: t('ledgerControls.reviewCardPayment'), button_2919: t('ledgerControls.recordCardPayment'),
      ...screenId === 'transaction_new' && snapshot.fields['transaction_new:select_617'] === 'Transfer'
        ? { button_634: t('ledgerControls.continueTransfer') }
        : screenId === 'transaction_new' && snapshot.fields['transaction_new:select_617'] === 'Balance adjustment'
          ? { button_634: t('ledgerControls.continueAdjustment') } : {},
      button_2652: t(`ledgerControls.${ledgerMatchingLabel(snapshot)}`),
      button_3237: t('ledgerControls.reopenAndEdit', { name: ledgerMovementForScreen(snapshot, screenId)?.payee ?? '' }),
      button_3372: t('ledgerControls.recordPurchase'), button_3379: t('ledgerControls.recordPurchase'),
      ...Object.fromEntries((screen?.context ?? []).flatMap(node => {
      const key = (navigation.controls as Record<string, string>)[node.id]
      return key ? [[node.id, t(key)]] : []
    })) },
    fields: { ...receiptFieldValues(screenId, snapshot), ...businessFieldValues(screenId, snapshot),
      ...ledgerFieldValues(screenId, snapshot),
      ...Object.fromEntries(Object.entries(snapshot.fields).filter(([key]) => key.startsWith(`${screenId}:`))
        .map(([key, value]) => [key.slice(screenId.length + 1), value])), ...settingsFieldValues(snapshot, screenId),
      ...intakeFieldValues(snapshot, screenId) },
    act, navigate,
    files: fileScreens.has(screenId) ? (_id, files) => {
      const epoch = snapshot.epoch
      let sourceStart = 0
      updateFinanceMock(current => {
        sourceStart = current.records.receipts.intake.nextSource
        return beginFileSelection(withReceiptRoute(current, receiptId), screenId, files.length)
      })
      void Promise.all(files.map((file, index) => inspectReceiptFile(file, `file-${sourceStart + index}`)))
        .then(choices => {
          if (!teamContext.signal.aborted) updateFinanceMock(current => current.epoch === epoch
            ? finishFileSelection(withReceiptRoute(current, receiptId), screenId, choices, sourceStart) : current)
        }).catch(() => {
          if (!teamContext.signal.aborted) updateFinanceMock(current => current.epoch === epoch
            ? finishFileSelection(withReceiptRoute(current, receiptId), screenId, [], sourceStart) : current)
        })
    } : undefined,
    field: (id, value) => {
      updateFinanceMock(current => editIntakeField(current, screenId, id, value)
        ?? editReceiptField(withReceiptRoute(current, receiptId), screenId, id, value)
        ?? editReceiptLineField(withReceiptRoute(current, receiptId), screenId, id, value)
        ?? setBusinessField(current, screenId, id, value)
        ?? setFinanceSearch(current, screenId, id, value))
      const target = settingsFieldDestination(screenId, id, value)
      if (target) void open(receiptNavigationPath(target, snapshot))
      if (financeSearchFields[id] && (page || screenId.endsWith('_page_2'))) {
        void open(`/finance/${financeSearchFields[id]}`, { replace: true })
      }
    },
  }
  const sourceTitle = (manifest.titles as Record<string, string>)[screenId]
  const content = presentation?.content ?? []
  const heading = content[0]?.children?.find(node => node.component === 'heading')?.props?.text
  const headingKey = content[0]?.children?.find(node => node.component === 'heading')?.props?.textKey
  const title = typeof headingKey === 'string' ? t(headingKey)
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
  const actor = screenId === 'agent_personal' ? 'Personal assistant' : String(snapshot.state.finance_actor ?? 'CFO')
  const pageView = <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-screen={screenId}>
    <ScreenHeader title={financeAuthoredMenus.has(screenId) ? t('financeMenu')
      : screenId === 'account_locale' ? t('languageTitle') : title ?? t('notFound')}
      wrapTitle flowOwnsBack={Boolean(back)}
      onBack={back ? () => {
        if (screenId === 'account_locale') languageEditor.current?.discard()
        act(back.interaction ?? [], back.id)
      } : undefined}
      leading={screenId === 'clients_customer' ? <IdentityTile size={24} imageUrl={null}
        label="Oak & Co" fallback={{ kind: 'initials', text: 'OC' }} />
        : screenId.startsWith('agent_') || screenId === 'readonly_agent' ? <IdentityTile size={24} imageUrl={null}
        label={actor} fallback={{ kind: 'initials', text: actor === 'Personal assistant' ? 'PA' : 'CFO' }} />
        : <Icon name={financePageIcon(screenId,
          mockText(content[0]?.children?.find(node => node.component === 'icon')?.props?.name))} size="lg" />}
      actions={actions} />
    <PageBody>
      <div className="grid min-w-0 gap-3">
      {downloadFailed ? <p role="alert">{t('downloadFailed')}</p> : null}
      {settingsError(snapshot, screenId) ? <Notice tone="danger" role="alert">
        {t(`validation.${settingsError(snapshot, screenId)}`)}</Notice> : null}
      {snapshot.records.ledger.error?.screen === screenId
        ? <Notice tone="danger" role="alert">{t(`ledgerValidation.${snapshot.records.ledger.error.key}`)}</Notice> : null}
      {!title ? <p role="alert">{t('notFound')}</p> : !screen ? <p role="status">{t('loading')}</p>
        : <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <MockNodes nodes={screen.context.filter(node => !financeAuthoredMenus.has(screenId)
              || (navigation.controls as Record<string, string>)[node.id] !== 'financeMenu')}
              runtime={{ ...runtime, compactControls: true }} /></div>
          {financeAuthoredMenus.has(screenId)
            ? <FinanceMenu screen={screenId} menuScreen={snapshot.menuScreen} frame="pane" />
            : screenId === 'account_locale'
              ? <FinanceLanguageSettings key={snapshot.epoch} editorRef={languageEditor}
                onReturn={() => navigate('reporting_preferences')} />
              : <MockNodes key={snapshot.epoch}
          nodes={hasHeader ? content.slice(content[1]?.component === 'divider' ? 2 : 1) : content}
          runtime={runtime} />}</div>}
      {screen ? <FinanceRecordActions screenId={screenId} session={snapshot} field={runtime.field}
        command={(id, targetRoute) => act([{ type: 'navigation', targetRoute }], id)} /> : null}
      {screen ? <ReceiptRecordActions screenId={screenId} session={snapshot}
        command={(id, targetRoute) => act([{ type: 'navigation', targetRoute }], id)} /> : null}
      </div>
    </PageBody>
    {view?.pagination ? <PageFooter><PaginationFooter canNext={view.pagination.page + 1 < view.pagination.pageCount}
      canPrevious={view.pagination.page > 0} page={view.pagination.page} pageCount={view.pagination.pageCount}
      pageSize={view.pagination.pageSize}
      label={t('list.range', { start: view.pagination.total ? view.pagination.page * view.pagination.pageSize + 1 : 0,
        end: Math.min((view.pagination.page + 1) * view.pagination.pageSize, view.pagination.total),
        total: view.pagination.total })}
      onPageChange={next => { void open(`/finance/${view.pagination!.home}?page=${next + 1}`
        + `&limit=${view.pagination!.pageSize}`, { replace: true }) }}
      onPageSizeChange={next => { void open(`/finance/${view.pagination!.home}?page=1&limit=${next}`, { replace: true }) }}
    /></PageFooter> : null}
    {attachmentViewer}
  </div>
  return presentation?.help.length ? <FinanceHelpLayout screenId={screenId}
    help={<MockNodes nodes={presentation.help} runtime={runtime} />}>{pageView}</FinanceHelpLayout> : pageView
}
