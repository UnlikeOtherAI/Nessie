import assert from 'node:assert/strict'
import test from 'node:test'
import type { NotificationResponse } from 'expo-notifications'

import { createPushTapConsumer, pathFromNotificationResponse, pushResponseKey } from './push-response'

const responseFor = (input: { data?: unknown; payload?: unknown }): NotificationResponse => ({
  actionIdentifier: 'default',
  notification: {
    request: {
      identifier: 'notification-a',
      content: { data: input.data ?? null },
      trigger: { payload: input.payload, type: 'push' },
    },
  },
} as NotificationResponse)

const exactPath = '/channels/channel-a/threads/thread-a/replies/root-a'

test('reads the direct APNs body envelope Expo exposes as notification data', () => {
  assert.equal(
    pathFromNotificationResponse(responseFor({
      data: { url: exactPath },
      payload: { body: { url: exactPath } },
    })),
    exactPath,
  )
})

test('cold and warm taps share a claim, and a different action can still navigate', () => {
  const response = responseFor({ data: { url: exactPath } })
  let retained: unknown = response
  const clearRetained = (key: string): void => {
    if (pushResponseKey(retained) === key) retained = null
  }
  const consume = createPushTapConsumer(clearRetained)
  assert.equal(consume(response), exactPath)
  assert.equal(retained, null)
  const newerTap = { ...response, actionIdentifier: 'open' }
  retained = newerTap
  assert.equal(consume(response), null)
  assert.equal(retained, newerTap)
  assert.equal(consume(newerTap), exactPath)
  assert.equal(retained, null)
  assert.equal(consume({ actionIdentifier: 'default', notification: {} }), null)
})

test('uses APNs userInfo.body when an iOS response has no serialized content data', () => {
  assert.equal(
    pathFromNotificationResponse(responseFor({ payload: { body: { url: exactPath } } })),
    exactPath,
  )
})

test('keeps an already-delivered legacy APNs card actionable', () => {
  assert.equal(
    pathFromNotificationResponse(responseFor({ payload: { url: exactPath } })),
    exactPath,
  )
})
