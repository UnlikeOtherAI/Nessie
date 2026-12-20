import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { BuilderellaRequestSchema, type BuilderellaComputer } from '@nessie/schemas'
import { useBuilderellaComputers, useBuilderellaExchange } from '../facades/dev/builderella'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { useTabParam } from '../navigation/useTabParam'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { Icon } from '../components/primitives/icons'
import { TabBar } from '../components/primitives/TabBar'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { QueryState } from '../components/shared/QueryState'
import { GuideLink } from '../components/shared/GuideLink'
import { PageBody } from '../components/shared/PageBody'

function Dashboard({ host }: { host: BuilderellaComputer }) {
  const { t } = useTranslation('dev')
  const { mutateAsync } = useBuilderellaExchange()
  const port = useRef<MessagePort | null>(null)
  useEffect(() => () => port.current?.close(), [])
  const { executorId, fleetId, publicKey } = host
  return <iframe title={t('builderella.title')} className="min-h-0 w-full flex-1 border-0"
    src="/builderella.html" referrerPolicy="no-referrer" onLoad={event => {
      port.current?.close()
      const { port1, port2 } = new MessageChannel()
      port.current = port1
      port1.onmessage = message => {
        const response = message.ports[0]
        const parsed = BuilderellaRequestSchema.safeParse(message.data)
        if (!response) return
        if (!parsed.success || parsed.data.publicKey !== publicKey || parsed.data.fleetId !== fleetId) {
          response.postMessage(null)
          response.close()
          return
        }
        void mutateAsync({ ...parsed.data, executorId }).then(
          reply => response.postMessage(reply), () => response.postMessage(null),
        ).finally(() => response.close())
      }
      event.currentTarget.contentWindow?.postMessage({ type: 'builderella', host: { fleetId, publicKey } },
        window.location.origin, [port2])
    }} />
}

function Controllers({ computers }: { computers: BuilderellaComputer[] }) {
  const { t } = useTranslation('dev')
  const open = useOpenRoute()
  // Never silently move an open dashboard to a newly arrived fleet.
  const initial = useRef(computers[0]?.fleetId)
  const groups = new Map<string, BuilderellaComputer[]>()
  for (const host of computers) {
    const group = groups.get(host.fleetId) ?? []
    group.push(host)
    groups.set(host.fleetId, group)
  }
  const [selected, setSelected, raw] = useTabParam('fleet', [...groups.keys()], initial.current ?? '')
  const selectedId = raw ?? selected
  const host = groups.get(selectedId)?.[0]
  return <>
    {!!groups.size && <div className="flex min-w-0 items-center px-[var(--page-gutter)] py-2">
      <TabBar ariaLabel={t('builderella.fleets')} touchTarget value={selectedId} onChange={setSelected}
        items={Array.from(groups, ([id, owners]) => ({
          value: id, label: owners.map(item => item.label).join(', ') + ' · ' + id.slice(-8), title: id,
        }))} />
    </div>}
    {host ? <Dashboard key={host.executorId + host.publicKey} host={host} /> : <PageBody>
      <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-12 text-center">
        <h2 className="text-xl font-semibold">{t('builderella.empty')}</h2>
        <p className="text-[color:var(--tx2)]">{t('builderella.setup')}</p>
        <button type="button" className="min-h-11 font-medium underline" onClick={() => open('/dev/machines')}>
          {t('machines.title')}
        </button>
        <GuideLink href="https://nessie.works/docs/dev#builderella" testId="builderella-guide" />
      </div>
    </PageBody>}
  </>
}

export function DevBuilderellaPage() {
  const { t } = useTranslation('dev')
  const covered = useOverlayLayerCovered()
  const context = useTeamContentContext()
  const query = useBuilderellaComputers(!covered)
  return <div className="flex h-full min-h-0 flex-col" data-testid="dev-builderella-page">
    <ScreenHeader title={t('builderella.title')} leading={<Icon name="code" />} />
    {!covered && <QueryState query={query} loadingLabel={t('machines.loading')} errorLabel={t('build.unavailable')}>
      {() => query.data && !query.isError ? <Controllers key={context.generation} computers={query.data} /> : null}
    </QueryState>}
  </div>
}
