// Opt-in journeys for the bundled Android app against the loopback service.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

function proofPdf() {
  const page = id => '<< /Type /Page /Parent 1 0 R /MediaBox [0 0 420 500] /Resources ' +
    '<< /Font << /F 4 0 R >> >> /Contents ' + id + ' 0 R >>'
  const content = label => {
    const stream = 'BT /F 20 Tf 40 400 Td (' + label + ') Tj ET\n'
    return '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream'
  }
  const records = ['<< /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >>', page(5), page(6),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    content('Front cover - November'), content('Back cover - Studio'), '<< /Type /Catalog /Pages 1 0 R >>']
  let pdf = '%PDF-1.4\n'
  let xref = 'xref\n0 8\n0000000000 65535 f \n'
  for (const [index, object] of records.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += String(index + 1) + ' 0 obj\n' + object + '\nendobj\n'
  }
  return Buffer.from(pdf + xref + 'trailer\n<< /Size 8 /Root 7 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n')
}

function proofFiles() {
  return [
    ['proof.pdf', 'application/pdf', proofPdf()],
    ['print-mark.png', 'image/png', readFileSync(new URL('../../assets/icon.png', import.meta.url))],
    ['sample.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      readFileSync(new URL('proof.docx', import.meta.url))],
    ['proof.txt', 'text/plain', Buffer.from('Compare the colour proof with the original.')],
    ['proof.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      readFileSync(new URL('proof.pptx', import.meta.url))],
    ['proof.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      readFileSync(new URL('proof.xlsx', import.meta.url))],
  ]
}

export const studioChat = { id: 'd9000000-0000-4000-8000-000000000001', label: 'Studio chat',
  provider: 'web', canRead: true, canManage: true, status: 'connected' }

export function androidWork(form) {
  form.counts = { total: 1, unread: 1 }
  const attachments = proofFiles()
  const project = { id: randomUUID(), name: 'Studio' }
  const done = { taskId: randomUUID(), title: 'Approve the colour proof', project, stage: 'done' }
  const open = { taskId: randomUUID(), title: 'Check the print layout', project, key: 'ST-1', stage: 'working' }
  const waiting = { taskId: randomUUID(), title: 'Review the paper stock', project, key: 'ST-2', stage: 'needs_you' }
  const machine = { id: randomUUID(), label: 'Studio computer', viewer: { owns: true, canManage: true },
    settings: { kind: 'personal', maxSessions: 2, sessions: { enabled: true, hours: { mode: 'within',
      hours: { timeZone: 'Europe/London', days: { mon: { start: '09:00', end: '17:00' } } } } },
    builds: { enabled: false } } }
  const widget = { id: studioChat.id, label: studioChat.label, key: 'studio-chat',
    scriptUrl: 'https://studio.invalid/widget.js', revision: 1 }
  const signup = { ...form, id: randomUUID(), name: 'Studio news', title: 'Subscribe to Studio news',
    buttonLabel: 'Subscribe', description: 'Monthly print tips' }
  const formPath = '/api/v1/comms/contact-forms/' + form.id
  const message = { id: randomUUID(), email: 'sofia@studio.invalid', values: {}, readAt: null,
    createdAt: new Date().toISOString() }
  const guest = 'sofia@studio.invalid'
  const me = 'Alex Example'
  const colleague = 'Sofia Rossi'
  const calendars = [
    { id: randomUUID(), kind: 'team', name: 'Studio holidays', projectId: null, mine: false, canChange: false, events: [] },
    { id: randomUUID(), kind: 'person', name: null, projectId: null, mine: true, canChange: true, events: [] },
    { id: randomUUID(), kind: 'team', name: 'Studio reviews', projectId: null, mine: false, canChange: false, events: [] },
  ]
  const reviewId = randomUUID()
  const personalId = randomUUID()
  const log = { id: randomUUID(), source: 't3', title: 'Check paper samples', role: 'reviewer', state: 'waiting',
    waiting: { kind: 'approval' }, machine: { label: machine.label }, model: 'Studio model' }
  const accounts = [{ id: randomUUID(), provider: 'google', account: 'alex@studio.invalid', state: 'connected' }]
  const meetings = []
  const statusId = randomUUID()
  const scheduled = process.env.ANDROID_WORK_SCHEDULED_STATUS === '1'
  let manualState = null
  let active = false
  let attempts = 0
  let reads = 0
  return (route, request, ids, loseMeetingReceipt) => {
    const { pathname, searchParams } = new URL(request.url())
    const post = request.method() === 'POST'
    const reply = (data, status = 200) => {
      void route.fulfill({ status, json: status === 200 ? { data } : { error: { code: 'NOT_AVAILABLE' } } })
      return true
    }
    const identity = '/api/v1/identity/'
    const presence = () => ({ userId: ids.user, state: manualState === 'away' ? 'away' : 'online',
      manualState, since: null, statusId: active || scheduled ? statusId : null,
      statusEmoji: active || scheduled ? '🎨' : null, statusLabel: active || scheduled ? 'In the studio' : null })
    if (pathname === identity + 'presence' && request.method() === 'GET') return reply({ users: [presence()] })
    if (pathname === identity + 'presence/me' && request.method() === 'PUT') {
      const { state } = request.postDataJSON()
      if (![null, 'active', 'away'].includes(state)) return reply(null, 400)
      manualState = state
      return reply(presence())
    }
    if (pathname === identity + 'statuses' && request.method() === 'GET') {
      return reply([{ id: statusId, emoji: '🎨', label: 'In the studio', activeNow: active || scheduled, isActive: active }])
    }
    if (pathname === identity + 'statuses/' + statusId + '/activate' && post) {
      active = true
      return reply(presence())
    }
    if (pathname === identity + 'statuses/active' && request.method() === 'DELETE') {
      active = false
      return reply(presence())
    }
    if (pathname === '/api/v1/tasks/projects' && !post) return reply([project])
    const dev = '/api/v1/executors/dev/work'
    if (pathname === dev) return reply({ items: searchParams.get('view') === 'done' ? [done] : [open, waiting] })
    for (const item of [open, waiting, done]) {
      if (pathname === dev + '/' + item.taskId) return reply({ ...item, sessions: item === waiting ? [log] : [] })
    }
    if (pathname === '/api/v1/executors/dev/sessions/' + log.id + '/log') {
      if (searchParams.get('before') === 'first') return reply({
        session: log, olderCursor: null, entries: [{ id: 'initial', at: log.startedAt, kind: 'status', text: 'Preparing paper' }],
      })
      return reply({
        olderCursor: 'first',
        session: log, entries: [{ id: log.id, at: new Date().toISOString(), kind: 'tool',
          tool: { name: 'Paper check', status: 'succeeded', output: 'Sheet   Copies\nProof        2\nCover       10' } },
          { id: 'trim', at: new Date().toISOString(), kind: 'tool', tool: { name: 'Check trim', status: 'failed' } }],
      })
    }
    if (pathname === '/api/v1/executors/dev/features') return reply({ otherSessions: false })
    if (pathname === '/api/v1/executors/dev/machines/t3-sessions') return reply([])
    if (pathname === '/api/v1/executors/dev/machines') return reply({ machines: [machine] })
    if (pathname === '/api/v1/executors/' + machine.id + '/dev-settings' && request.method() === 'PUT') {
      const update = request.postDataJSON()
      if (!update.sessions?.hours?.hours?.timeZone) return reply(null, 400)
      machine.settings.sessions = update.sessions
      return reply(machine.settings)
    }
    if (pathname === '/api/v1/comms/newsletter/forms' && request.method() === 'GET') return reply({ forms: [signup] })
    if (pathname === '/api/v1/comms/newsletter/forms/' + signup.id) return reply(signup)
    if (pathname === '/api/v1/comms/website-chat/' + widget.id) return reply(widget)
    if (pathname === '/api/v1/comms/calendars') return reply({ accounts, calendars })
    if (pathname === '/api/v1/identity/team/members' && searchParams.get('status') === 'ACTIVE') {
      return reply({ items: [{ userId: ids.colleague, displayName: colleague, email: guest }] })
    }
    if (pathname === '/api/v1/comms/calendar/meetings' && post) {
      const input = request.postDataJSON()
      if (!input.title || !Array.isArray(input.guests) || Date.parse(input.start) >= Date.parse(input.end)) {
        return reply(null, 400)
      }
      meetings.push({ ...input, id: randomUUID(), online: true, allDay: false })
      if (loseMeetingReceipt?.()) return reply(null, 502)
      return reply({ id: meetings.at(-1).id, invited: input.guests.length })
    }
    if (pathname === '/api/v1/comms/calendar/team-week') {
      const from = searchParams.get('from')
      const to = searchParams.get('to')
      const at = h => new Date(Date.parse(from) + h * 3600000).toISOString()
      const review = {
        id: reviewId, title: 'Print review', start: at(11), end: at(12), allDay: false,
        everyone: false, attendees: [ids.colleague],
      }
      const roster = [{ userId: ids.user, self: true, displayName: me, colour: null },
        { userId: ids.colleague, self: false, displayName: colleague, colour: null }]
      const workingHours = { timeZone: 'UTC', days: Object.fromEntries(
        ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(key => [key, { start: '08:00', end: '20:00' }])) }
      const people = roster.filter(person => !searchParams.has('people') ||
        searchParams.get('people').split(',').includes(person.userId)).map(person => ({
        ...person, sharing: person.self ? 'everything' : 'busy', calendar: 'connected', workingHours, timeOff: [],
        ...(person.self ? { connections: accounts } : {}),
        events: person.self ? [{ id: 'proof', title: 'Review colour proof', online: true, allDay: false,
          start: at(9), end: at(11), guests: [guest], guestReplies: ['accepted'] },
        { id: 'design', title: 'Cover design', start: at(10), end: at(11.5), allDay: false }, ...meetings]
          : [{ id: 'busy', start: at(8), end: at(10), allDay: false },
            { id: 'n0', title: review.title, start: review.start, end: review.end, allDay: false,
              people: review.attendees }],
      }))
      const personal = { id: personalId, title: 'Check ink samples', start: at(13), end: at(14), allDay: false,
        everyone: false, attendees: [ids.user] }
      const weekCalendars = calendars.map(calendar => {
        if (calendar.kind === 'person') return { ...calendar, events: [personal] }
        return calendar.name === 'Studio reviews' ? { ...calendar, events: [review] } : calendar
      })
      return reply({ from, to, roster, people, calendars: weekCalendars, items: [] })
    }
    if (pathname === formPath) return reply(form)
    if (pathname === formPath + '/submissions') return reply({ submissions: [message] })
    if (pathname === formPath + '/submissions/' + message.id && request.method() === 'PATCH') {
      if (!request.postDataJSON().read) return reply(null, 400)
      if (!attempts++) return reply(null, 503)
      message.readAt = new Date().toISOString()
      form.counts.unread = 0
      return reply(message)
    }
    if (pathname.endsWith('/outbox/items/a0000000-0000-4000-8000-000000000001') &&
        request.method() === 'GET' && ++reads === 2) return reply(null, 503)
    const match = /\/threads\/thread-1\/messages\/[^/]+\/attachments\/(\d+)$/.exec(pathname)
    if (match && attachments[Number(match[1])]) {
      const [, contentType, body] = attachments[Number(match[1])]
      void route.fulfill({ contentType, body })
      return true
    }
    return false
  }
}

export function proofAttachments(path, message) {
  return proofFiles().map(([filename, contentType, bytes], index) =>
    ({ filename, contentType, sizeBytes: bytes.length,
      downloadPath: path + '/messages/' + encodeURIComponent(message) + '/attachments/' + index }))
}
