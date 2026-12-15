import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { AgentHandoffDoorway } from '../src/components/features/channels/AgentHandoffDoorway.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const channelId = 'e91b8492-e206-47d9-b6ad-3523ee1bb366'
const threadId = 'ea79994c-24e9-464e-b1fb-71812bf4d045'
const render = (thread: string | undefined) => renderToStaticMarkup(
  <MemoryRouter initialEntries={['/channels/another-room']}>
    <AgentHandoffDoorway metadata={{
      agentHandoffDoorway: { channelId, threadId: thread, targetSlug: 'project-manager', targetName: 'Project Manager' },
    }} />
  </MemoryRouter>,
)

test('Continue there opens the conversation that received the brief', () => {
  assert.ok(render(threadId).includes(`href="/channels/${channelId}/threads/${threadId}"`))
})

test('a missing or invalid conversation never links to the specialist’s default chat', () => {
  assert.equal(render(undefined), '')
  assert.equal(render('../'), '')
})
