import { teams, teamsIntro } from './teams-content'
import { WorkLine } from './work-line'

/** "What they do all day": one line of work per department, on the homepage. */
export function Departments() {
  return <WorkLine id="departments" kicker={teamsIntro.kicker} lines={teams} tabsLabel="Teams" />
}
