import { useCopy } from '../i18n/catalog'
import { useTeams } from './teams-content'
import { WorkLine } from './work-line'

/** "What they do all day": one line of work per department, on the homepage. */
export function Departments() {
  const copy = useCopy('hero').departments
  return <WorkLine id="departments" kicker={copy.kicker} lines={useTeams()} tabsLabel={copy.tabsLabel} />
}
