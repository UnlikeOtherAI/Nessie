import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AgentStoreError,
  formatChecklistItemText,
  formatListingItemText,
  formatScheduleItemText,
  parseChecklistItemText,
  parseScheduleItemText,
  preparedItemTitle,
  snapshotDeclarationText,
  type ChecklistItemValue,
} from '../src/index.js'

/**
 * The item text shapes are the seam between collecting a version (the API),
 * preparing it (the worker) and installing it (the API again), so a text the
 * formatter wrote must come back exactly, and a text that is not a checklist
 * must never pass for one.
 */

const isShapeError = (error: unknown): boolean =>
  error instanceof AgentStoreError && error.code === 'AGENT_STORE_ITEM_SHAPE' && error.statusCode === 400

const roundTrips = (value: ChecklistItemValue): string => {
  const text = formatChecklistItemText(value)
  const parsed = parseChecklistItemText(text)
  assert.ok(parsed, `the formatter's own text parses:\n${text}`)
  assert.equal(formatChecklistItemText(parsed), text, 'format(parse(text)) is the text')
  return text
}

test('a checklist is a heading, its description, then one titled section per step', () => {
  const text = roundTrips({
    description: 'Run it every Monday.\nSkip bank holidays.',
    name: 'Weekly close',
    steps: [
      { instructions: 'Export the ledger.', title: 'Export' },
      { instructions: 'Match every line.\n\nFlag what does not match.', title: 'Reconcile' },
    ],
  })
  assert.equal(text, [
    '# Weekly close',
    'Run it every Monday.',
    'Skip bank holidays.',
    '',
    '## Export',
    'Export the ledger.',
    '',
    '## Reconcile',
    'Match every line.',
    '',
    'Flag what does not match.',
  ].join('\n'))
  assert.deepEqual(parseChecklistItemText(text), {
    description: 'Run it every Monday.\nSkip bank holidays.',
    name: 'Weekly close',
    steps: [
      { instructions: 'Export the ledger.', title: 'Export' },
      { instructions: 'Match every line.\n\nFlag what does not match.', title: 'Reconcile' },
    ],
  })
})

test('a checklist without a description has a blank line straight after its name', () => {
  const text = roundTrips({ description: null, name: 'Onboarding', steps: [{ instructions: 'Say hello.', title: 'Greet' }] })
  assert.equal(text, '# Onboarding\n\n## Greet\nSay hello.')
  assert.equal(parseChecklistItemText(text)?.description, null)
  assert.equal(formatChecklistItemText({ description: '  \n ', name: 'Onboarding', steps: [
    { instructions: 'Say hello.', title: 'Greet' },
  ] }), text, 'a blank description is no description')
})

test('a step title may carry #, and a step may have no instructions', () => {
  const value: ChecklistItemValue = {
    description: null,
    name: '#1 priority',
    steps: [
      { instructions: '', title: 'Call #2 back' },
      { instructions: '', title: '#hashtag' },
      { instructions: 'Then breathe.', title: '## nested' },
    ],
  }
  const text = roundTrips(value)
  assert.equal(text, '# #1 priority\n\n## Call #2 back\n\n## #hashtag\n\n## ## nested\nThen breathe.')
  assert.deepEqual(parseChecklistItemText(text), value)
})

test('a line that reads as a step heading inside a block is escaped, not split into a step', () => {
  const value: ChecklistItemValue = {
    description: 'Background.\n## Notes\nNot a step.',
    name: 'Escapes',
    steps: [{
      instructions: 'Before.\n## Also not a step\n\\## Already escaped\n\\\\## Twice\n### A subheading\n##tight',
      title: 'Only step',
    }],
  }
  const text = roundTrips(value)
  assert.ok(text.includes('\n\\## Notes\n'), 'a description line starting "## " gains one backslash')
  assert.ok(text.includes('\n\\\\## Already escaped\n'), 'an escaped line gains one more')
  assert.ok(text.includes('\n\\\\\\## Twice\n'))
  assert.ok(text.includes('\n### A subheading\n'), '### is ordinary text and is left alone')
  assert.ok(text.endsWith('\n##tight'), '##x is ordinary text and is left alone')
  const parsed = parseChecklistItemText(text)
  assert.equal(parsed?.steps.length, 1)
  assert.deepEqual(parsed, value)
})

test('CRLF and lone CR become LF; names and titles fold to one line; blocks lose their outer blank lines', () => {
  const text = formatChecklistItemText({
    description: '\r\n\r\nFirst line\r\nSecond line  \r\n\r\n',
    name: '  Sales\r\nfollow-up ',
    steps: [{ instructions: '\rCall\rthen write.\r\n', title: ' Call\nthem ' }],
  })
  assert.equal(text, '# Sales follow-up\nFirst line\nSecond line\n\n## Call them\nCall\nthen write.')
  assert.deepEqual(parseChecklistItemText(text.replaceAll('\n', '\r\n')), {
    description: 'First line\nSecond line',
    name: 'Sales follow-up',
    steps: [{ instructions: 'Call\nthen write.', title: 'Call them' }],
  }, 'a CRLF copy of the text parses as the LF one does')
})

test('text in any language survives the round trip untouched', () => {
  roundTrips({
    description: 'Připomínka pro účetní oddělení — žádné spěchání.',
    name: 'Měsíční uzávěrka',
    steps: [
      { instructions: 'Rechnungen prüfen, bevor sie rausgehen. Danke!', title: 'Überprüfung' },
      { instructions: 'ok so like jsut send it lol 👍🏽', title: 'yolo step' },
    ],
  })
})

test('the checklist parser refuses anything that is not a name and at least one titled step', () => {
  const refused = [
    '',
    'Weekly close\n\n## Export\nDo it.',
    '#Weekly close\n\n## Export\nDo it.',
    '## Weekly close\n\n## Export\nDo it.',
    '# \n\n## Export\nDo it.',
    '# Weekly close\nJust a description, no steps.',
    '# Weekly close\n\n## \nA step with no title.',
    '# Weekly close\n\n##Export\nNot a heading without its space.',
    '# Weekly close\n\n\\## Export\nAn escaped heading is text.',
    `# Weekly close\n\n## ${'x'.repeat(201)}\nA title past the checklist writer's limit.`,
    `# ${'x'.repeat(121)}\n\n## Export\nA name past the checklist writer's limit.`,
    `# Weekly close\n\n${Array.from({ length: 51 }, (_, index) => `## Step ${index}`).join('\n')}`,
  ]
  for (const text of refused) assert.equal(parseChecklistItemText(text), null, JSON.stringify(text))
})

test('the checklist parser tolerates blank lines around the whole text', () => {
  assert.deepEqual(parseChecklistItemText('\n\n  \n# Name\n\n## Step\nDo it.\n\n\n'), {
    description: null,
    name: 'Name',
    steps: [{ instructions: 'Do it.', title: 'Step' }],
  })
})

test('the checklist formatter refuses what it could not write back', () => {
  const step = { instructions: 'Do it.', title: 'Step' }
  assert.throws(() => formatChecklistItemText({ description: null, name: ' \n ', steps: [step] }), isShapeError)
  assert.throws(() => formatChecklistItemText({ description: null, name: 'Name', steps: [] }), isShapeError)
  assert.throws(() => formatChecklistItemText({
    description: null, name: 'Name', steps: [{ instructions: 'Do it.', title: '  ' }],
  }), isShapeError)
  assert.throws(() => formatChecklistItemText({
    description: 'x'.repeat(501), name: 'Name', steps: [step],
  }), isShapeError)
})

test('a schedule is its name, then its instruction', () => {
  const text = formatScheduleItemText({ name: 'Morning digest', prompt: '\nSummarise yesterday.\n# Not a heading\n\n' })
  assert.equal(text, '# Morning digest\nSummarise yesterday.\n# Not a heading')
  const parsed = parseScheduleItemText(text)
  assert.deepEqual(parsed, { name: 'Morning digest', prompt: 'Summarise yesterday.\n# Not a heading' })
  assert.ok(parsed)
  assert.equal(formatScheduleItemText(parsed), text)
  assert.deepEqual(parseScheduleItemText(text.replaceAll('\n', '\r\n')), parsed)
})

test('the schedule parser refuses a text without a name or without an instruction', () => {
  for (const text of ['', 'Morning digest\nSummarise.', '#Morning\nSummarise.', '# \nSummarise.', '# Morning digest', '# Morning\n \n\t\n']) {
    assert.equal(parseScheduleItemText(text), null, JSON.stringify(text))
  }
  assert.throws(() => formatScheduleItemText({ name: 'Morning', prompt: '  \n' }), isShapeError)
  assert.throws(() => formatScheduleItemText({ name: '', prompt: 'Summarise.' }), isShapeError)
})

test('the listing text is its name and role, its summary, then its description', () => {
  assert.equal(formatListingItemText({
    description: 'Keeps track of who owes what.\n\nPolite, never pushy.',
    name: 'Invoice chaser',
    role: 'Accounts assistant',
    summary: 'Chases unpaid invoices.',
  }), '# Invoice chaser\nAccounts assistant\n\nChases unpaid invoices.\n\nKeeps track of who owes what.\n\nPolite, never pushy.')
  assert.equal(
    formatListingItemText({ description: 'Long words.', name: 'No role', role: ' ', summary: 'Short words.' }),
    '# No role\n\nShort words.\n\nLong words.',
    'an empty role is left out rather than drawn as a blank line',
  )
  assert.throws(() => formatListingItemText({ description: 'd', name: ' ', role: 'r', summary: 's' }), isShapeError)
})

test('public item labels use prepared text and change notes join the checked listing text', () => {
  assert.equal(preparedItemTitle('document', '\n# The customer refund process\n\nSteps.'), 'The customer refund process')
  assert.equal(preparedItemTitle('memory', 'Obtain consent first.\nThen continue.'), 'Obtain consent first.')
  assert.equal(preparedItemTitle('identity', '# Private original name'), 'AGENTS.md')
  const text = formatListingItemText({
    name: 'Refund agent', role: 'Support', summary: 'Handles refunds.', description: 'Checks amounts.',
    changeNote: 'Added contact ops@acme.test',
  })
  assert.ok(text.includes('ops@acme.test'), 'the check receives public version notes too')
})

test('public configuration names and keys join the checked listing text', () => {
  const declaration = snapshotDeclarationText({
    effort: 'medium', todosEnabled: false, voiceName: null, avatarBackgroundColor: null,
    model: { provider: 'openai', model: 'model', displayName: 'Private Label', tierLevel: null },
    apps: [{ catalogueKey: 'custom-app', name: 'ops@acme.test\u200b', toolIds: ['internal_tool'] }],
    tools: [], grants: [], worksWithTeam: false,
  })
  const text = formatListingItemText({ name: 'Agent', role: '', summary: '', description: '', declarations: declaration })
  for (const value of ['Private Label', 'ops@acme.test\u200b', 'custom-app', 'internal_tool']) assert.ok(text.includes(value))
})
