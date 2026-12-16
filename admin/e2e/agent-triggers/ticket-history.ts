export const ticketHistory = (taskId: string, triggerId: string, followedAt: string) => {
  const NAMES_NO_EVENT = new Set(['reminder', 'quiet', 'session', 'machine_back_online'])
  const delivery = (n: number, source: string, status: string, payload: Record<string, unknown>) => ({
    createdAt: `2026-09-23T1${n}:00:00.000Z`, id: `60000000-0000-4000-8000-0000000002${n}0`,
    // A reminder names its reminder, a session its session, a quiet wake and a machine back
    // nothing; every other event its TaskEvent.
    payload: {
      taskId,
      ...(NAMES_NO_EVENT.has(String(payload.eventType)) || payload.kind === 'standing_policy_refused'
        ? {}
        : { taskEventId: `60000000-0000-4000-8000-0000000003${n}0` }),
      ...payload,
    },
    source, status, triggerId,
    ...(status === 'skipped' ? { errorMessage: String(payload.skipReason ?? 'Ran without a machine.') } : {}),
  })
  return [
    // T5: a close the agent made itself, which woke nobody.
    delivery(9, 'session', 'skipped', {
      eventType: 'session', originKind: 'system', outcome: 'skipped', skipReason: 'no_longer_applies',
      session: { sessionId: '60000000-0000-4000-8000-000000000710', status: 'closed', turn: 4 },
      workId: '60000000-0000-4000-8000-000000000400',
    }),
    // T5: the ticket's machine came back online, and its coding session ended a turn.
    delivery(8, 'machine', 'delivered', {
      eventType: 'machine_back_online', originKind: 'system', outcome: 'follow', wakeReason: 'machine_back_online',
      workId: '60000000-0000-4000-8000-000000000400',
    }),
    delivery(7, 'session', 'delivered', {
      eventType: 'session', originKind: 'system', outcome: 'follow', wakeReason: 'session_turn_ended',
      session: { sessionId: '60000000-0000-4000-8000-000000000710', status: 'waiting_for_input', turn: 3 },
      workId: '60000000-0000-4000-8000-000000000400',
    }),
    // T4: a run the standing-policy binder bound no machine to.
    delivery(6, 'binding', 'skipped', {
      kind: 'standing_policy_refused', reason: 'machine_unavailable', runId: '60000000-0000-4000-8000-000000000700',
      workId: '60000000-0000-4000-8000-000000000400',
    }),
    // T3: the agent's own reminder, and the platform's quiet wake.
    delivery(5, 'quiet', 'delivered', {
      eventType: 'quiet', originKind: 'system', outcome: 'follow', wakeReason: 'quiet', followedWakeAt: followedAt,
      workId: '60000000-0000-4000-8000-000000000400',
    }),
    delivery(4, 'reminder', 'delivered', {
      eventType: 'reminder', originKind: 'system', outcome: 'follow', wakeReason: 'reminder',
      reminderId: '60000000-0000-4000-8000-000000000500', workId: '60000000-0000-4000-8000-000000000400',
    }),
    delivery(3, 'follow', 'delivered', {
      eventType: 'comment_added', originKind: 'session', outcome: 'follow', wakeReason: 'ticket_commented',
      workId: '60000000-0000-4000-8000-000000000400',
    }),
    delivery(2, 'pickup', 'skipped', {
      eventType: 'column_entered', originKind: 'agent', outcome: 'skipped', skipReason: 'agent_origin',
    }),
    delivery(1, 'pickup', 'delivered', {
      eventType: 'column_entered', originKind: 'session', outcome: 'pickup', wakeReason: 'pickup',
      workId: '60000000-0000-4000-8000-000000000400',
    }),
  ]
}
