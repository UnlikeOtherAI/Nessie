import type { ExecutorSessionChanged } from '@nessie/schemas/executor-realtime'
import {
  heardOf, isSessionPage, sessionNotice, type SessionHeard,
} from '../../../../admin/src/facades/executors/session-notices'
import type { CoreService, CoreServiceContext } from '../contract'
import { pathnameOf } from '../navigation/address'
import type { AppCore } from '../navigation/app-core'
import { fill } from '../navigation/copy'
import { fieldsOf, readData, rowsOf, textOf } from '../navigation/read'
import { activeVisit } from '../navigation/scene'
import type { ActivityFeed } from './activity'

export type SessionCore = {
  adminShell: Pick<AppCore['adminShell'], 'notice'>
  navigation: Pick<AppCore['navigation'], 'copy' | 'getView' | 'open'>
}

const SESSIONS = '/api/v1/executors/executor-sessions?limit=100'
/** The coding agents the built-in bridge runs, as a person names them. */
const PROGRAMS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', terminal: 'Terminal' }

/**
 * Tells a person, wherever they are in the app, when one of their own coding
 * sessions starts waiting on them or finishes what it was doing
 * (`admin/src/components/features/dev/DevSessionNotifier.tsx`). Nothing is said
 * about the session in front, one somebody shared with them, or in focus mode.
 */
export class SessionWatch {
  private core: SessionCore | null = null

  constructor(
    private readonly feed: Pick<ActivityFeed, 'follow'>,
    private readonly report: (error: unknown) => void,
  ) {}

  attach(core: SessionCore): void { this.core = core }

  readonly service: CoreService = { name: 'dev-sessions', start: context => {
    const { core } = this
    if (!core) throw new Error('Sessions are watched before the core that says so.')
    /** What was last heard of each session, so each wait is told once. */
    const heard = new Map<string, SessionHeard>()
    let live = true
    let stop: (() => void) | undefined
    const listen = (front: boolean): void => {
      if (front === (stop !== undefined)) return
      stop?.()
      stop = front ? this.feed.follow(context, {
        event: (name, data) => {
          if (name !== 'executor.session.changed') return
          this.hear(core, context, heard, data, () => live).catch(this.report)
        },
      }) : undefined
    }
    listen(true)
    const unwatch = context.onForeground(listen)
    return () => {
      live = false
      unwatch()
      listen(false)
    }
  } }

  private async hear(
    core: SessionCore, context: CoreServiceContext, heard: Map<string, SessionHeard>,
    data: Record<string, unknown>, live: () => boolean,
  ): Promise<void> {
    const executorId = textOf(data.executorId)
    const sessionId = textOf(data.sessionId)
    if (!executorId || !sessionId) return
    // The server's own event; the decision reads only its status and its wait.
    const change = data as ExecutorSessionChanged
    const key = `${executorId}:${sessionId}`
    const notice = sessionNotice(heard.get(key), change)
    heard.set(key, heardOf(change))
    if (!notice || context.session().me.user.preferences?.focusModeEnabled === true) return
    const visit = activeVisit(core.navigation.getView().state)
    if (visit && isSessionPage(pathnameOf(visit.address), executorId, sessionId)) return
    // A session this reader can no longer read says nothing.
    const row = rowsOf(await readData(context.request, SESSIONS).catch(() => null)).map(fieldsOf)
      .find(one => textOf(one.executorId) === executorId && textOf(one.sessionId) === sessionId)
    if (!live() || !row || row.shared === true) return
    const copy = core.navigation.copy().sessionNotice
    const agent = textOf(row.agent)
    core.adminShell.notice({
      title: fill(copy[notice], { program: PROGRAMS[agent] ?? (agent || 'T3') }),
      body: fill(copy.body, { title: textOf(row.title), computer: textOf(row.executorLabel) }),
      actionLabel: copy.open,
      open: () => core.navigation.open(`/dev/${encodeURIComponent(executorId)}/${encodeURIComponent(sessionId)}`),
    })
  }
}
