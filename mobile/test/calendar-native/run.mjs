// Compiles the rules of the native calendar, a person's days, a team's shifts and the event form, from the
// production files and runs them. The screens are compiled by ios-module/run.mjs.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const source = name => here('../../modules/nessie-chat/ios/' + name + '.swift')
const dir = mkdtempSync(join(tmpdir(), 'calendar-native-'))
try {
  const executable = join(dir, 'calendar')
  execFileSync('swiftc', ['-swift-version', '5', ...[
    'ChatWire', 'ChatPath', 'ChatAlertRoute', 'Clients/ClientsRoute', 'ClientsRecordsScope', 'ClientsCalendarAddress',
    'Calendar/CalendarPlanModel', 'Calendar/CalendarShiftRows', 'Calendar/CalendarPlanForm', 'Calendar/CalendarSaveFailures',
    'Calendar/CalendarPlanAround', 'Calendar/CalendarPlanDays', 'Calendar/CalendarTeamMonth', 'Calendar/CalendarProjects',
    'Calendar/CalendarWeekCopy', 'ClientsConnections',
  ].map(source), here('main.swift'), '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
