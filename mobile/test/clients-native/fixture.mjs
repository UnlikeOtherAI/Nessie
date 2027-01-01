import { draftRecovery } from '../android-pages/mail-recovery.mjs'
import { randomUUID } from 'node:crypto'
import { androidRecovery } from '../android-pages/review-recovery.mjs'
import { androidChannels } from '../android-pages/channels.mjs'
import { androidWork, studioChat, proofAttachments } from '../android-pages/work.mjs'
import { createFirstEmail } from './first-email.mjs'
import { createClientJourneys, mailAccountIds } from './journeys.mjs'
import { createSender } from './sender.mjs'

const timestamp = '2026-11-04T10:30:00.000Z'
const sampleForm = {
  blocked: null, buttonLabel: 'Send', challenge: false, channel: true, counts: { total: 0, unread: 0 },
  createdAt: timestamp, description: 'Contact our studio', id: 'c0000000-0000-4000-8000-000000000001',
  fields: [{ help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'email', required: true, tag: 'EMAIL' }],
  installation: null, language: 'en-GB', listId: '50000000-0000-4000-8000-000000000001',
  name: 'Studio enquiries', notify: null, recordIpAddress: false, recordLocation: false, redirectUrl: null, style: 'classic', successMessage: '',
  title: 'Contact the studio', updatedAt: timestamp,
}

export function createNativeClientsFixture() {
  const form = { ...sampleForm }
  let channels = process.env.ANDROID_CHANNELS_FIXTURE === '1' ? androidChannels() : null
  let work = channels && process.env.ANDROID_WORK_FIXTURE === '1' ? androidWork(form) : null
  let drafts = work && draftRecovery(mailAccountIds.gmail)
  let journeys = createClientJourneys()
  const openSender = () => process.env.CLIENTS_SENDER_FIXTURE === '1' ? createSender(journeys.base.ids) : null
  let sender = openSender()
  let recoveryCases
  let marker = randomUUID()
  let firstEmail = createFirstEmail(marker, journeys.base.ids)
  /** The addresses of Clients data the app read, each once and with its words readable. */
  const reads = new Set()
  const removedThreads = new Set()
  const mailFlags = new Map()
  const notes = new Map()
  let loseNoteReceipt = false
  let pagedMail = false
  let disabledMail = false
  let partialMail = false
  let rsvp = 'needs_action'
  let loseRsvp = false
  let direct
  let roomRole = 'member'
  let loseMeetingReceipt = false
  let researchCase = 'budget'
  const researchRuns = new Map()
  let denied = false
  let replies = 0
  let dashboardQueueReads = 0
  let failNextDashboardQueue = false
  const control = (method, action) => {
    if (method === 'POST' && action === 'reset') {
      journeys = createClientJourneys()
      sender = openSender()
      recoveryCases = undefined
      if (channels) channels = androidChannels()
      if (work) {
        work = androidWork(form)
        drafts = draftRecovery(mailAccountIds.gmail)
      }
      marker = randomUUID()
      firstEmail = createFirstEmail(marker, journeys.base.ids)
      reads.clear()
      removedThreads.clear()
      mailFlags.clear()
      notes.clear()
      loseNoteReceipt = false
      pagedMail = false
      disabledMail = false
      partialMail = false
      rsvp = 'needs_action'
      loseRsvp = false
      direct = undefined
      roomRole = 'member'
      loseMeetingReceipt = false
      researchCase = 'budget'
      researchRuns.clear()
      denied = false
      replies = 0
      dashboardQueueReads = 0
      failNextDashboardQueue = false
    } else if (work && method === 'POST' && action === 'android-recovery') {
      recoveryCases = androidRecovery(journeys.base.ids, mailAccountIds.operations)
    } else if (method === 'POST' && action === 'fail-next-dashboard-queue') {
      failNextDashboardQueue = true
    } else if (method === 'POST' && ['deny-forms', 'allow-forms'].includes(action)) {
      denied = action === 'deny-forms'
    } else if (method === 'POST' && action === 'advance-outbox') {
      journeys.advance()
    } else if (method === 'POST' && action === 'lose-outbox-receipt') {
      journeys.loseReceipt()
    } else if (method === 'POST' && action === 'race-outbox-patch') {
      journeys.raceEdit()
    } else if (method === 'POST' && action === 'lose-direct-receipt') {
      direct = { outsider: { id: randomUUID(), displayName: 'Taylor' }, thread: randomUUID(), copies: new Map(), requests: 0, posts: 0 }
    } else if (method === 'POST' && action === 'lose-note-receipt') {
      loseNoteReceipt = true
    } else if (method === 'POST' && action === 'partial-mail') {
      partialMail = true
    } else if (method === 'POST' && action === 'page-mail') {
      pagedMail = true
    } else if (method === 'POST' && ['disable-mail', 'enable-mail'].includes(action)) {
      disabledMail = action === 'disable-mail'
    } else if (method === 'POST' && action === 'fail-rsvp') {
      loseRsvp = true
    } else if (method === 'POST' && ['room-member', 'room-team', 'room-org'].includes(action)) {
      roomRole = action.slice(5)
    } else if (method === 'POST' && action === 'lose-meeting-receipt') {
      loseMeetingReceipt = true
    } else if (method === 'POST' && ['research-budget', 'research-identity', 'research-readonly', 'research-finished'].includes(action)) {
      researchCase = action.slice(9)
    } else if (method !== 'GET' && !(method === 'POST' && (drafts?.control(action) || firstEmail.control(action)))) return { status: 400, data: {} }
    return { status: 200, data: { marker, replies, notes: notes.size, denied, dashboardQueueReads, reads: [...reads],
      direct: direct && { copies: direct.copies.size, requests: direct.requests, posts: direct.posts },
      firstEmail: firstEmail.state(), mailDraft: drafts?.state(), recovery: recoveryCases?.status(), ...journeys.state() } }
  }
  const respond = async (route, request) => {
    const { pathname, search, searchParams } = new URL(request.url())
    const method = request.method()
    const { base } = journeys
    const { ids } = base
    const json = data => route.fulfill({ json: { data } })
    const error = (status, code, message) => route.fulfill({ status, json: { error: { code, message } } })
    const isProtected = pathname === '/api/auth/me' || /^\/api\/v1\/(?:identity\/accounts|comms|messaging\/threads)(\/|$)/.test(pathname)
    if (isProtected && request.headers().authorization !== 'Bearer connected-mail-e2e-token') {
      return error(401, 'UNAUTHORIZED', 'Fixture sign-in required')
    }
    if (method === 'GET' && pathname.startsWith('/api/v1/comms/')) {
      reads.add(decodeURIComponent(pathname + search.replaceAll('+', ' ')))
    }
    const shared = async transform => base.respond({ fulfill: options => {
      const { data } = JSON.parse(options.body)
      return json(transform(data))
    } }, request)
    if (sender) {
      const conversation = transform => base.respond({ fulfill: options => json(transform(JSON.parse(options.body).data)) },
        { ...request, method: () => 'GET', url: () => request.url().replace(/\/sender(?=\?|$)/, '') })
      const outcome = sender(pathname, method, json, shared, conversation)
      if (outcome !== false) return outcome
    }
    if (recoveryCases) {
      const outcome = recoveryCases.handle(pathname, method, searchParams, request, route, json, shared)
      if (outcome !== false) return outcome
    }
    if (drafts) {
      const recovery = drafts.handle(pathname, method, request, json, error)
      if (recovery !== false) return recovery
    }
    if (channels?.(route, request, ids, roomRole, direct, recoveryCases?.room())) return
    const products = '/api/v1/integrations/products'
    const runs = products + '/deep-water/research-runs'
    if (work && method === 'GET' && pathname === products) {
      return json([{ id: '90000000-0000-4000-8000-000000000001', slug: 'deep-water', name: 'DeepWater',
        category: 'research', summary: 'Compare paper stocks.', capabilities: [], surfaces: [],
        teamEnablement: { enabled: true, teamId: ids.team }, research: { state: 'ready', viewerCanChangeTeam: false } }])
    }
    if (work && method === 'POST' && pathname === runs) {
      const { topic, actionId } = request.postDataJSON()
      if (!topic || !actionId) return error(400, 'INVALID_BRIEF', 'Missing topic')
      const id = randomUUID()
      const editable = ['budget', 'identity'].includes(researchCase)
      researchRuns.set(runs + '/' + id + '/brief', {
        id, topic, revision: 3, status: researchCase === 'finished' ? 'completed' : 'drafting',
        viewer: { canEdit: editable, canStart: editable }, pillars: ['Paper quality', 'Proofing costs'],
        settings: { depth: 'standard', chapterDepth: 'detailed', languages: ['en'], outputLanguage: 'en' },
        messages: [{ author: { kind: 'planner' }, content: 'Compare **two** paper stocks.\n\n- Matte\n- Gloss' }],
        pendingAction: editable ? { kind: 'start', actionId,
          error: { code: researchCase === 'budget' ? 'budget_exceeded' : 'identity_required' } } : null,
      })
      return json({ id })
    }
    if (work && method === 'GET' && researchRuns.has(pathname)) return json(researchRuns.get(pathname))
    if (work?.(route, request, ids, () => {
      const drop = loseMeetingReceipt
      loseMeetingReceipt = false
      return drop
    })) return
    if (method === 'GET' && pathname === '/api/v1/comms/overview/queue' && searchParams.get('teamId') === ids.team) {
      dashboardQueueReads++
      if (failNextDashboardQueue) {
        failNextDashboardQueue = false
        return error(503, 'DASHBOARD_QUEUE_UNAVAILABLE', 'The queue is temporarily unavailable')
      }
    }
    if (pathname === '/api/v1/comms/email/conversations') return method === 'POST'
      ? firstEmail.post(request.postDataJSON(), json, error) : error(405, 'METHOD_NOT_ALLOWED', 'POST required')
    if (firstEmail.active() && pathname === '/api/v1/comms/endpoints' && method === 'GET') return shared(firstEmail.endpoints)
    if (work && method === 'GET' && pathname === '/api/v1/comms/endpoints') {
      return shared(data => ({ ...data, endpoints: [...data.endpoints, studioChat] }))
    }
    if (disabledMail && method === 'GET' && pathname === '/api/v1/comms/mail/accounts') {
      return shared(rows => rows.map(row => row.id === mailAccountIds.gmail
        ? { ...row, canRead: false, canCompose: false, status: 'disabled' } : row))
    }
    const inbox = '/api/v1/comms/mail/accounts/gmail/' + mailAccountIds.gmail + '/threads'
    if (work && method === 'GET' && pathname === inbox) return shared(data => {
      const subject = searchParams.get('subject')?.toLowerCase() ?? ''
      const items = data.items.filter(row => !removedThreads.has(row.id) && row.subject.toLowerCase().includes(subject))
        .map(row => ({ ...row, ...mailFlags.get(row.id), hasAttachments: row.id === 'thread-1', replied: row.id === 'thread-2' }))
      const second = searchParams.get('cursor') === 'budget'
      const page = pagedMail ? items.filter(row => row.id === (second ? 'thread-2' : 'thread-1')) : items
      return { ...data, items: page, estimate: items.length, nextCursor: pagedMail && !second ? 'budget' : null }
    })
    if (work && method === 'POST' && pathname.startsWith(inbox + '/')) {
      const body = request.postDataJSON()
      if (pathname === inbox + '/thread-1/calendar-rsvp') {
        const status = { accept: 'accepted', tentative: 'tentative', decline: 'declined' }[body.response]
        if (body.messageId !== 'message-1' || body.inviteUid !== 'print-review' || !status) {
          return error(400, 'INVALID_RSVP', 'Check the invitation')
        }
        if (loseRsvp) {
          loseRsvp = false
          return error(503, 'CALENDAR_UNAVAILABLE', 'Calendar unavailable')
        }
        rsvp = status
        return json({ status, conflicts: status === 'declined' ? [] : [{ title: 'Paper samples',
          start: '2026-11-05T11:00:00.000Z', end: '2026-11-05T11:15:00.000Z' }] })
      }
      if (pathname === inbox + '/organise') {
        const failedThreadIds = partialMail && body.threadIds.includes('thread-2') ? ['thread-2'] : []
        const threadIds = body.threadIds.filter(id => !failedThreadIds.includes(id))
        if (failedThreadIds.length) partialMail = false
        if (['archive', 'move', 'trash'].includes(body.action)) {
          for (const id of threadIds) removedThreads.add(id)
        } else {
          for (const id of threadIds) {
            const change = body.action.startsWith('mark_') ? { unread: body.action === 'mark_unread' } : { flagged: body.action === 'flag' }
            mailFlags.set(id, { ...mailFlags.get(id), ...change })
          }
        }
        return json({ updatedCount: threadIds.length, threadIds, failedThreadIds })
      }
      if (pathname === inbox + '/thread-1/create-ticket') return body.confirmSharedProject && body.projectId
        ? json({ title: body.title }) : error(409, 'CONFIRM_SHARED_PROJECT_REQUIRED', 'Confirm ticket')
      if (pathname === inbox + '/thread-1/send-to-finance') {
        if (body.messageId !== 'message-1' || ![0, 1].includes(body.attachmentIndex)) {
          return error(400, 'INVALID_ATTACHMENT', 'Choose a PDF or picture')
        }
        if (!body.confirmSharedFinance) return error(409, 'CONFIRM_SHARED_FINANCE_REQUIRED', 'Confirm attachment')
        return json({ filename: proofAttachments(pathname, body.messageId)[body.attachmentIndex].filename })
      }
      if (pathname === inbox + '/thread-1/share-channel') return body.channelId && (!body.includeExcerpt || body.confirmSharedChannel)
        ? json({ path: '/channels/' + body.channelId }) : error(409, 'CONFIRM_SHARED_CHANNEL_REQUIRED', 'Confirm excerpt')
    }
    if (channels && method === 'GET' && pathname.startsWith('/api/v1/comms/mail/accounts/')
        && /\/threads\/thread-[12]$/.test(pathname)) return shared(data => ({
      ...data, messages: data.messages.map(row => ({ ...row,
        ...(work && pathname === inbox + '/thread-1' ? { calendarInvite: {
          uid: 'print-review', summary: 'Print review', startsAt: '2026-11-05T10:30:00.000Z',
          endsAt: '2026-11-05T11:30:00.000Z', location: 'Studio 3', organizer: 'casey@example.invalid', status: rsvp,
        } } : {}),
        ...(work && pathname === inbox + '/thread-2' ? { deliveryReport: {
          action: 'failed', status: '5.1.1', finalRecipient: 'proofs@example.invalid', diagnostic: 'Unknown mailbox',
        } } : {}),
        ...(work && pathname.endsWith('thread-1') ? { cc: ['studio@example.invalid'],
          replyTo: 'proofs@example.invalid', attachments: proofAttachments(pathname, row.id) } : {}),
        body: row.body + (row.bodyFormat === 'html'
        ? '<p><a href="mailto:proof+print@studio.invalid?subject=Colour%20proof&amp;body=Hello%20Casey">Email the studio</a></p>'
        : '\r\nhttps://example.invalid/proof or +1 202-555-0123\r\n> Please check the print budget. https://example.invalid/quote') })),
    }))
    if (await journeys.handle(route, request, shared) !== false) return
    if (pathname === '/api/auth/me') return shared(me => {
      const { teamId, organizationId, projectId } = me.context
      const navigation = work ? ['comms', 'channels', 'dev', 'admin'] : ['comms', 'channels', 'admin']
      return { ...me, context: { ...me.context, teamInterface: 'work' },
        user: { ...me.user, preferences: { navigationSections: { [teamId]: navigation } } },
        memberships: [{ organizationId, organizationName: 'Example Studio', role: 'owner',
          projects: [{ projectId, projectName: 'Launch', teams: [
            { teamId, teamName: 'Support and Studio Operations', interface: 'work' },
          ] }] }] }
    })
    if (pathname === '/api/v1/identity/statuses') return json([])
    if (pathname === '/api/v1/comms/outbox/lifecycle' && method === 'GET') return json({
      canManage: true, version: 1, stages: [
        { key: 'uncontacted', label: 'New enquiry', instruction: 'The team has not reached out.',
          mark: 'uncontacted', color: '#829b9e' },
        { key: 'cold', label: 'Waiting for a reply', instruction: 'The team has sent an introduction.',
          mark: 'cold', color: '#598ead' },
      ],
    })
    if (pathname === '/api/v1/comms/calendar/team-week' && method === 'GET') {
      const roster = [{ userId: ids.user, displayName: 'Alex Example', self: true, colour: null },
        { userId: ids.colleague, displayName: 'Sofia Rossi', self: false, colour: null }]
      return json({ from: searchParams.get('from'), to: searchParams.get('to'), roster,
        people: roster.map(person => ({ ...person, sharing: 'busy', calendar: 'not_connected', events: [],
          workingHours: null, timeOff: [] })), items: [], calendars: [] })
    }
    if (pathname === '/api/v1/comms/contact-forms' && method === 'GET') return denied
      ? error(403, 'FORBIDDEN', 'Access to contact forms was denied') : json({ forms: [form] })
    if (pathname === '/api/v1/comms/contact-lists' && method === 'GET') return json({
      lists: [{ id: form.listId, name: form.name, count: 0, consentRequired: true, createdAt: timestamp }],
    })
    if (pathname === '/api/v1/comms/newsletter/settings' && method === 'GET') return json({
      brand: { industry: null, ownPictures: {}, socialLinks: [] }, challenge: null, followUp: { byList: {}, defaultAgentId: null },
      picturesFolder: null, postalAddress: 'Studio House',
    })
    if (method === 'GET' && ['/api/v1/comms/newsletter/agents', '/api/v1/comms/newsletter/subscriber-alerts/agents'].includes(pathname)) return json({ agents: [] })
    if (method === 'GET' && pathname === '/api/v1/comms/newsletter/senders') return json({ senders: [] })
    if (method === 'GET' && pathname === '/api/v1/comms/newsletter/forms/properties') return json({ properties: [] })
    if (method === 'GET' && pathname === '/api/v1/comms/newsletter/subscriber-alerts') return json({
      agentId: null, channel: 'off', cadence: 'daily', timezone: 'Europe/London', agentUnavailable: false, emailUnavailable: false,
    })
    const reader = '/api/v1/comms/conversations/' + ids.conversation
    if (pathname === reader && method === 'GET') return shared(data => ({
      ...data, messages: [...data.messages.map(row => row.id === ids.inbound
        ? { ...row, body: 'Fixture receipt ' + marker } : row), ...notes.values()],
    }))
    if (pathname === reader + '/notes' && method === 'POST') {
      const { body, idempotencyKey } = request.postDataJSON()
      if (!body || !idempotencyKey) return error(400, 'INVALID_NOTE', 'Missing note or key')
      const existing = notes.get(idempotencyKey)
      if (existing && existing.body !== body) return error(409, 'NOTE_KEY_REUSED', 'Note changed')
      const note = existing ?? { id: randomUUID(), body, kind: 'note', occurredAt: new Date().toISOString() }
      notes.set(idempotencyKey, note)
      if (loseNoteReceipt) {
        loseNoteReceipt = false
        return error(502, 'UNKNOWN', 'Missing receipt')
      }
      return json({ id: note.id })
    }
    if (pathname === reader + '/replies' && method === 'POST') {
      const body = request.postDataJSON()
      if (body.streamId !== ids.stream || body.inReplyToMessageId !== ids.inbound
        || body.expectedSendFenceRevision !== 1 || body.expectedRevision !== 1 + replies
        || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(body.idempotencyKey ?? '')
        || body.body !== 'Fixture reply ' + marker) return error(409, 'STALE_REPLY', 'Reply does not match this fixture')
      replies++
    }
    return base.respond(route, request)
  }
  return { control, respond }
}
