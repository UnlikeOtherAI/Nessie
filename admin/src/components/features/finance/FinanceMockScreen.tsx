import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useViewport } from '../../../hooks/useViewport'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { PageBody } from '../../shared/PageBody'
import { Sheet } from '../../overlays/Sheet'
import { Icon } from '../../primitives/icons'
import { MockNodes } from './MockNodes'
import { financeMockPath } from './mock-routes'
import { resetFinanceMock, updateFinanceMock, useFinanceMock } from './mock-store'
import { mockText, visibleHeaderControls, type MockAction, type MockScreen, type MockRuntime } from './mock-types'
import manifest from './data/manifest.json'
import navigation from './data/navigation.json'
import { applyMockFormAction } from './mock-form-state'

const loadScreens = (phone: boolean) => phone ? import('./data/mobile.json') : import('./data/desktop.json')
const messageFields: Record<string, string> = { agent_request: 'textarea_1615', agent_personal: 'textarea_2507' }

/** Native Nessie controls over the complete, authored Finance mock inventory. */
export const FinanceMockScreen = ({ screenId }: { screenId: string }) => {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const phone = !useViewport().atLeast.md
  const [loaded, setLoaded] = useState<{ phone: boolean; screens: Record<string, MockScreen> } | null>(null)
  const [overlay, setOverlay] = useState<string | null>(null)
  const snapshot = useFinanceMock()
  useEffect(() => {
    if (Object.hasOwn(navigation.destinations, screenId)) {
      updateFinanceMock(current => current.menuScreen === screenId ? current : { ...current, menuScreen: screenId })
    }
  }, [screenId])
  useEffect(() => {
    let current = true
    void loadScreens(phone).then(module => {
      if (current) setLoaded({ phone, screens: module.default as unknown as Record<string, MockScreen> })
    })
    return () => { current = false }
  }, [phone])
  const screen = loaded?.phone === phone ? loaded.screens[`${phone ? 'm_' : ''}${screenId}`] : undefined
  const navigate = (route: string) => { setOverlay(null); void open(financeMockPath(route)) }
  const act = (actions: MockAction[], nodeId?: string) => {
    if (phone && nodeId !== 'finance-menu-doorway'
      && (navigation.controls as Record<string, string>)[nodeId ?? ''] === 'financeMenu') {
      setOverlay(null)
      void open('/finance')
      return
    }
    let destination: string | undefined
    updateFinanceMock(current => {
      const state = { ...current.state }
      for (const action of actions) {
        if (action.type === 'set_state' && action.stateKey) state[action.stateKey] = action.value ?? null
        if (action.type === 'toggle' && action.stateKey) state[action.stateKey] = !state[action.stateKey]
        if (action.type === 'navigation') destination = action.targetRoute
        if (action.type === 'open_overlay') setOverlay(action.targetOverlay ?? null)
        if (action.type === 'close_overlay') setOverlay(null)
      }
      const messageField = messageFields[screenId]
      const message = messageField ? current.fields[`${screenId}:${messageField}`] : undefined
      if (destination?.replace(/^m_/, '') === 'agent_received' && message?.trim()) state.finance_task = message
      return { ...current, ...applyMockFormAction(current, nodeId), state }
    })
    if (destination) navigate(destination)
  }
  const runtime: MockRuntime = {
    state: snapshot.state,
    labels: Object.fromEntries((screen?.context ?? []).flatMap(node => {
      const key = (navigation.controls as Record<string, string>)[node.id]
      return key ? [[node.id, t(key)]] : []
    })),
    fields: Object.fromEntries(Object.entries(snapshot.fields).filter(([key]) => key.startsWith(`${screenId}:`))
      .map(([key, value]) => [key.slice(screenId.length + 1), value])),
    act, navigate,
    field: (id, value) => updateFinanceMock(current => ({ ...current, fields: { ...current.fields, [`${screenId}:${id}`]: value } })),
  }
  const title = (manifest.titles as Record<string, string>)[screenId]
  const hasHeader = screen?.content[0]?.component === 'row'
  const header = visibleHeaderControls(hasHeader ? screen.content[0]!.children ?? [] : [], snapshot.state)
  const help = header.find(node => node.interaction?.some(action => action.type === 'toggle' || action.type === 'open_overlay'))
  const back = header.find(node => node.props?.label === 'Back')
  const actions = header.filter(node => node.component === 'button' && node !== help && node !== back).map(node => ({
    id: node.id, label: mockText(node.props?.label), priority: 1, primary: node.props?.variant === 'primary',
    onSelect: () => act(node.interaction ?? [], node.id),
  }))
  const overlayContent = screen?.overlays.find(item => item.id === overlay)
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-screen={screenId}>
    <ScreenHeader title={title ?? t('notFound')} wrapTitle flowOwnsBack={Boolean(back)}
      onBack={back ? () => act(back.interaction ?? [], back.id) : undefined}
      leading={<Icon name={screenId.startsWith('receipt') ? 'fileText' : 'credits'} size="lg" />}
      actions={[...actions, ...(help ? [{ id: 'finance-help', label: t('help'), priority: 0,
        onSelect: () => act(help.interaction ?? []) }] : [])]} />
    <PageBody>
      <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--line)] pb-2 text-sm">
        <p className="text-[color:var(--tx2)]">{t('mockNotice')}</p>
        <div className="flex flex-wrap gap-3">
          <button className="min-h-11 underline" type="button" onClick={() => navigate('review_map')}>{t('allScreens')}</button>
          <button className="min-h-11 underline" type="button" onClick={resetFinanceMock}>{t('reset')}</button>
        </div>
      </div>
      {!title ? <p role="alert">{t('notFound')}</p> : !screen ? <p role="status">{t('loading')}</p>
        : <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <MockNodes nodes={screen.context} runtime={{ ...runtime, compactControls: true }} /></div>
          <MockNodes key={snapshot.epoch}
          nodes={hasHeader ? screen.content.slice(screen.content[1]?.component === 'divider' ? 2 : 1) : screen.content}
          runtime={runtime} /></div>}
      </div>
    </PageBody>
    <Sheet open={Boolean(overlayContent)} onClose={() => setOverlay(null)} title={t('help')} side="right" size="md">
      <div className="grid h-full content-start gap-4 overflow-y-auto bg-[color:var(--main)] p-5">
        <MockNodes key={snapshot.epoch} nodes={overlayContent?.content ?? []} runtime={runtime} />
      </div>
    </Sheet>
  </div>
}
