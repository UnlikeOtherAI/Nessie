import { useState } from 'react'
import { Linking, Text, View } from 'react-native'

import type { ChatSession } from '../session'
import type { Choice } from '../WorkspaceFrame'
import { ChatButton, colors, WorkspaceStatus, WorkspaceText } from '../WorkspacePrimitives'
import {
  availabilityText, dateTime, inUseText, orderedSessions, pullText, recentTime, record, records, sessionLabel,
  sessionMachines, sessionTone, stageReason, stageTone, text, ticketKey, number, usageText, type ChatRecord,
} from './devModel'
import {
  DevCell, DevChoiceRow, DevDoorway, DevLinkRow, DevNote, DevPill, DevScreen, DevSection, DevSegments, devStyles,
  noticeTint, useDevRead, type DevAction, type Palette,
} from './DevPrimitives'
import { devSessionLogPath, devTicketPath } from './devRoutes'
import { devCount, devText, devWord, hasDevText } from './devStrings'
import { AndroidDevLocalT3Sections } from './DevT3Sessions'

type Props = { api: ChatSession; palette: Palette; action: DevAction }
const openLink = (url: string) => { if (url.startsWith('https://')) void Linking.openURL(url).catch(() => undefined) }

/**
 * The tickets being developed, one row each: what stage it is at and why, who
 * and what is working on it, and where. A row opens the ticket's own Dev page.
 */
export function AndroidDevWork({ api, palette, action, done }: Props & { done: boolean }) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const [view, setView] = useState(done ? 'done' : 'open')
  const work = useDevRead(api, '/api/v1/executors/dev/work?view=' + view, () => view === 'open' ? 10_000 : null)
  const items = records(record(work.value).items)
  const other = view === 'open' ? records(record(work.value).other) : []
  const first = view === 'open' && work.loaded && work.value !== undefined && items.length === 0
  // Nothing is being developed: either nothing was assigned, or there is no computer to develop on.
  const machines = useDevRead(api, first ? '/api/v1/executors/dev/machines' : null, () => null)
  const navigate = (path: string) => action('navigate', path)
  return <DevScreen palette={palette} action={action} title={t('work.title')} read={work} loadingProblem={t('work.loadError')}>
    <DevSegments palette={palette} label={t('work.views')} value={view} onChange={setView}
      options={[{ id: 'open', label: t('work.view.open') }, { id: 'done', label: t('work.view.done') }]} />
    {first && !machines.loaded ? <WorkspaceStatus palette={palette} pending />
      : first && records(record(machines.value).machines).length === 0 && machines.value !== undefined
        ? <DevDoorway palette={palette} navigate={navigate} />
        : items.length === 0 ? <WorkspaceText palette={palette} muted>{t('work.empty.' + view)}</WorkspaceText>
          : <DevSection palette={palette}>
            {items.map(item => <DevLinkRow key={text(item.taskId)} palette={palette} testID="nessie.native.dev.ticket"
              onPress={() => navigate(devTicketPath(text(item.taskId)))}>
              <WorkRow palette={palette} item={item} />
            </DevLinkRow>)}
          </DevSection>}
    {view === 'open' ? (
      <AndroidDevLocalT3Sections api={api} palette={palette} other={other} navigate={navigate} />
    ) : null}
  </DevScreen>
}

function WorkRow({ palette, item }: { palette: Palette; item: ChatRecord }) {
  const theme = colors(palette)
  const sessions = records(item.sessions)
  const machines = sessionMachines(sessions)
  const waiting = text(record(sessions.find(session => session.waiting)?.waiting).kind)
  const reason = stageReason(palette, item)
    ?? (item.stage === 'needs_you' && waiting ? devWord(palette, 'sessionWaiting', waiting) : null)
  const working = [
    text(record(item.agent).name) || null,
    sessions.length ? devCount(palette, 'work.sessions', sessions.length) : devText(palette, 'work.notStarted'),
    machines.length ? machines.join(', ') : null,
  ].filter(Boolean).join(' · ')
  return <View style={devStyles.stack}>
    <Text style={[devStyles.meta, { color: theme.muted }]}>
      {[ticketKey(item), text(record(item.project).name), recentTime(item.updatedAt, palette.language)]
        .filter(Boolean).join(' · ')}
    </Text>
    <Text style={[devStyles.title, { color: theme.ink }]}>{text(item.title)}</Text>
    <View style={devStyles.strip}>
      <DevPill palette={palette} text={devWord(palette, 'workStage', text(item.stage))} tone={stageTone(text(item.stage))} />
      {reason ? <Text style={[devStyles.meta, { color: theme.muted }]}>{reason}</Text> : null}
    </View>
    <Text style={[devStyles.meta, { color: theme.muted }]}>{working}</Text>
  </View>
}

/** One coding session: what it is for, how it stands, where it runs and on which model. */
function SessionRow({ palette, session, child, open }: {
  palette: Palette; session: ChatRecord; child: boolean; open?: () => void
}) {
  const theme = colors(palette)
  const waiting = record(session.waiting)
  const place = [text(record(session.machine).label), text(session.model)].filter(Boolean).join(' · ')
  const content = <View style={[devStyles.stack, child && { paddingLeft: 20 }]}>
    <Text style={[devStyles.meta, { color: theme.muted }]}>
      {[devWord(palette, 'sessionRole', text(session.role)), devWord(palette, 'sessionSource', text(session.source)),
        recentTime(session.updatedAt, palette.language)].filter(Boolean).join(' · ')}
    </Text>
    <Text style={[devStyles.title, { color: theme.ink }]}>{text(session.title)}</Text>
    <DevPill palette={palette} text={sessionLabel(palette, session)} tone={sessionTone(text(session.state))} />
    {session.waiting && waiting.answerableHere !== true
      ? <Text style={[devStyles.meta, { color: theme.muted }]}>{devWord(palette, 'sessionAnswerIn', text(session.source))}</Text>
      : null}
    {place ? <Text style={[devStyles.meta, { color: theme.muted }]}>{place}</Text> : null}
  </View>
  return open ? <DevLinkRow palette={palette} onPress={open} testID="nessie.native.dev.session">{content}</DevLinkRow>
    : <DevCell palette={palette}>{content}</DevCell>
}

/**
 * One ticket's development: where it stands, the coding sessions working it,
 * where it may run, and what has happened. The ticket itself stays on its
 * board; this page is how its code is getting written.
 */
export function AndroidDevTicket({ api, palette, action, taskId }: Props & { taskId: string }) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  const ticket = useDevRead(api, '/api/v1/executors/dev/work/' + encodeURIComponent(taskId))
  const data = record(ticket.value)
  const sessions = records(data.sessions)
  const navigate = (path: string) => action('navigate', path)
  const menu: Choice[] = [
    { id: 'ticket', label: t('ticket.openTicket'), path: text(data.ticketPath) },
    { id: 'thread', label: t('ticket.openConversation'), path: text(data.threadPath) },
  ].filter(link => link.path).map(link => ({ id: link.id, label: link.label, run: () => navigate(link.path) }))
  const pull = record(data.pullRequest)
  const reason = stageReason(palette, data)
  const place = [text(record(data.project).name), text(record(data.board).name)].filter(Boolean).join(' · ')
  // The bar is one line; the ticket's full name is the page's first row.
  const title = ticketKey(data) ?? t('ticket.title')
  return <DevScreen palette={palette} action={action} title={title} menu={menu} read={ticket}
    loadingProblem={t('ticket.loadError')}>
      <DevSection palette={palette}>
        <DevCell palette={palette}>
          <Text style={[devStyles.title, { color: theme.ink }]}>{text(data.title)}</Text>
          <View style={devStyles.strip}>
            <DevPill palette={palette} text={devWord(palette, 'workStage', text(data.stage))} tone={stageTone(text(data.stage))} />
            {reason ? <Text style={[devStyles.meta, { color: theme.muted }]}>{reason}</Text> : null}
          </View>
          {place ? <Text style={[devStyles.meta, { color: theme.muted }]}>{place}</Text> : null}
          {text(record(data.agent).name)
            ? <Text style={[devStyles.meta, { color: theme.muted }]}>{t('ticket.workedBy', { name: text(record(data.agent).name) })}</Text>
            : null}
        </DevCell>
        {text(pull.url) ? <ChatButton palette={palette} row icon="open-in-new" onPress={() => openLink(text(pull.url))}
          title={t('ticket.pullRequest', { number: String(number(pull.number)) }) + ' · ' + pullText(palette, pull)} /> : null}
      </DevSection>
      {sessions.filter(session => session.waiting).map(session => <DevSection key={text(session.id)} palette={palette}>
        <DevCell palette={palette} tint={noticeTint(palette)}>
          <Text testID="nessie.native.dev.waiting" style={[devStyles.body, { color: theme.ink }]}>
            {t('ticket.waiting.' + text(record(session.waiting).kind), { title: text(session.title) })}
          </Text>
          {/* A T3 Code thread is answered in T3 Code; Nessie Computer's own session on its own screen. */}
          {session.source === 't3' && text(session.openUrl)
            ? <ChatButton palette={palette} emphasis icon="open-in-new" title={t('ticket.answerInT3')}
              onPress={() => openLink(text(session.openUrl))} />
            : text(session.watchPath)
              ? <ChatButton palette={palette} emphasis title={t('ticket.answerHere')}
                onPress={() => navigate(text(session.watchPath))} /> : null}
        </DevCell>
      </DevSection>)}
      <DevSection palette={palette} title={t('ticket.sessions.title')} description={t('ticket.sessions.description')}>
        {sessions.length === 0 ? <DevNote palette={palette} text={t('ticket.noSessions')} /> : null}
        {orderedSessions(sessions).map(({ session, child }) => {
          // Its log for a T3 Code thread, Nessie's own screen otherwise.
          const target = session.source === 't3' ? devSessionLogPath(taskId, text(session.id)) : text(session.watchPath)
          return <SessionRow key={text(session.source) + text(session.id)} palette={palette} session={session}
            child={child} open={target ? () => navigate(target) : undefined} />
        })}
      </DevSection>
      {data.usage ? <Usage palette={palette} usage={record(data.usage)} /> : null}
      <Placement api={api} palette={palette} taskId={taskId} />
      <DevSection palette={palette} title={t('ticket.events.title')}>
        {records(data.events).length === 0 ? <DevNote palette={palette} text={t('ticket.events.none')} /> : null}
        {records(data.events).map(event => {
          const key = 'ticket.events.kind.' + text(event.kind)
          return <DevCell key={text(event.id)} palette={palette}>
            <Text style={[devStyles.meta, { color: theme.muted }]}>{dateTime(event.at, palette.language)}</Text>
            <Text style={[devStyles.body, { color: theme.ink }]}>
              {[hasDevText(key) ? t(key) : null, text(event.detail) || null].filter(Boolean).join(': ')}
            </Text>
          </DevCell>
        })}
      </DevSection>
  </DevScreen>
}

/** What the ticket's T3 Code sessions used, by role, model and effort. */
function Usage({ palette, usage }: { palette: Palette; usage: ChatRecord }) {
  const theme = colors(palette)
  const rows = records(usage.rows)
  return <DevSection palette={palette} title={devText(palette, 'ticket.usage.title')}
    description={devText(palette, 'ticket.usage.description')}>
    {rows.length === 0 ? <DevNote palette={palette} text={devText(palette, 'ticket.usage.none')} /> : null}
    {rows.map((row, index) => {
      const words = usageText(palette, row)
      return <DevCell key={index} palette={palette}>
        <Text style={[devStyles.title, { color: theme.ink }]}>{words.title}</Text>
        <Text style={[devStyles.meta, { color: theme.muted }]}>{words.runs}</Text>
        <Text style={[devStyles.meta, { color: theme.muted }]}>{words.tokens}</Text>
      </DevCell>
    })}
    {number(usage.missingRuns) > 0 ? <DevNote palette={palette}
      text={devText(palette, 'ticket.usage.missing', { amount: String(number(usage.missingRuns)) })} /> : null}
  </DevSection>
}

/**
 * Where a ticket's work may run: the platform it needs and, when a person
 * wants one in particular, the machine. Every machine is listed with whether
 * it can take the work now and, if not, the one reason why. A choice is saved
 * when it is made.
 */
function Placement({ api, palette, taskId }: { api: ChatSession; palette: Palette; taskId: string }) {
  const t = (key: string, values?: Record<string, string>) => devText(palette, key, values)
  const theme = colors(palette)
  const path = '/api/v1/executors/dev/placement/' + encodeURIComponent(taskId)
  const read = useDevRead(api, path, () => null)
  const [saved, setSaved] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const view = record(saved ?? read.value)
  const placement = record(view.placement)
  const options = records(view.options)
  const disabled = view.canEdit !== true || pending
  const save = (platform: string, machine: string) => {
    if (pending) return
    setPending(true)
    setFailed(false)
    void api.request(path, 'PUT', { platform: platform || null, pinnedMachineId: machine || null })
      .then(setSaved, () => setFailed(true)).finally(() => setPending(false))
  }
  return <DevSection palette={palette} title={t('placement.title')} description={t('placement.description')}>
    {read.problem !== undefined && read.value === undefined
      ? <WorkspaceStatus palette={palette} problem={new Error(t('placement.loadError'))} retry={read.reload} />
      : !read.loaded ? <WorkspaceStatus palette={palette} pending /> : <>
        {/* A chosen machine overrides the platform, so the platform has nothing left to say. */}
        <DevChoiceRow palette={palette} label={t('placement.platform')} value={text(placement.platform)}
          disabled={disabled || Boolean(text(placement.pinnedMachineId))}
          onChange={platform => save(platform, text(placement.pinnedMachineId))}
          options={[{ id: '', label: t('placement.anyPlatform') },
            ...['macos', 'windows', 'linux'].map(id => ({ id, label: devWord(palette, 'platform', id) }))]} />
        <DevChoiceRow palette={palette} label={t('placement.machine')} value={text(placement.pinnedMachineId)}
          disabled={disabled} onChange={machine => save(text(placement.platform), machine)}
          options={[{ id: '', label: t('placement.agentChooses') },
            ...options.map(option => ({ id: text(option.machineId), label: text(option.label) }))]} />
        {view.canEdit !== true ? <DevNote palette={palette} text={t('placement.readOnly')} /> : null}
        {failed ? <DevNote palette={palette} danger text={t('placement.saveError')} /> : null}
        {options.length === 0 ? <DevNote palette={palette} text={t('placement.noMachines')} /> : null}
        {options.map(option => <DevCell key={text(option.machineId)} palette={palette}>
          <View style={devStyles.strip}>
            <Text style={[devStyles.title, { color: theme.ink }]}>{text(option.label)}</Text>
            {placement.pinnedMachineId === option.machineId
              ? <DevPill palette={palette} text={t('placement.chosen')} tone="accent" /> : null}
          </View>
          <Text style={[devStyles.meta, { color: theme.muted }]}>
            {[devWord(palette, 'machineKind', text(option.kind)),
              text(option.os) ? devWord(palette, 'platform', text(option.os)) : null,
              inUseText(palette, option.sessions)].filter(Boolean).join(' · ')}
          </Text>
          <View style={devStyles.strip}>
            <DevPill palette={palette} text={t(option.eligible === true ? 'placement.yes' : 'placement.no')}
              tone={option.eligible === true ? 'success' : 'muted'} />
            <Text style={[devStyles.meta, { color: theme.muted }]}>
              {availabilityText(palette, option, t('placement.free'))}
            </Text>
          </View>
        </DevCell>)}
      </>}
  </DevSection>
}
