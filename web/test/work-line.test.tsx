// The day's work section as the page first draws it: the tabs are one tab
// list above the line, the first tab plays and wears the bar, and the line's
// title sits in its panel.
import assert from 'node:assert/strict'
import test from 'node:test'

import { faBoxesStacked, faEnvelope, faMagnifyingGlassChart } from '@fortawesome/free-solid-svg-icons'
import { renderToStaticMarkup } from 'react-dom/server'

import type { Team } from '../src/home/teams-content'
import { lineMs, WorkLine } from '../src/home/work-line'

const line = (id: string, label: string): Team => ({
  id,
  label,
  icon: faEnvelope,
  title: `${label} title`,
  summary: `${label} summary`,
  stages: ['one', 'two', 'three', 'four', 'five'].map((stage, i) => ({
    label: `${label} ${stage}`,
    icon: i % 2 ? faBoxesStacked : faMagnifyingGlassChart,
  })),
})

const lines = [line('leads', 'Leads'), line('outreach', 'Outreach'), line('stock', 'Stock')]
const count = (html: string, part: string) => html.split(part).length - 1

test('the tabs come first, the first one plays, and only it wears the bar', () => {
  const html = renderToStaticMarkup(<WorkLine id="day" kicker="A day's work" lines={lines} tabsLabel="Lines" />)
  assert.equal(count(html, 'role="tab"'), 3)
  assert.equal(count(html, 'aria-selected="true"'), 1)
  assert.ok(html.indexOf('role="tablist"') < html.indexOf('role="tabpanel"'))
  const tabs = html.split('role="tab"').slice(1)
  assert.ok(tabs[0]?.includes('tabindex="0"') && tabs[0].includes('n-team-tab-progress'))
  for (const other of tabs.slice(1)) {
    assert.ok(other.includes('tabindex="-1"') && !other.includes('n-team-tab-progress'))
  }
  assert.equal(count(html, 'n-team-tab-progress'), 1)
  // The bar waits, paused, until the section is on screen, and lasts as long as the line.
  assert.ok(html.includes(`animation-duration:${lineMs(5)}ms;animation-play-state:paused`))
  const panel = html.slice(html.indexOf('role="tabpanel"'))
  assert.ok(panel.includes('<h2 class="n-h2" id="day-title">Leads title</h2>'))
  assert.ok(html.includes('aria-labelledby="day-tab-leads"'))
})

test('a single line has no tabs and no bar', () => {
  const html = renderToStaticMarkup(<WorkLine id="day" kicker="A day's work" lines={[lines[0]!]} tabsLabel="Lines" />)
  assert.equal(count(html, 'role="tab'), 0)
  assert.equal(count(html, 'n-team-tab-progress'), 0)
  assert.ok(html.includes('aria-labelledby="day-title"'))
})
