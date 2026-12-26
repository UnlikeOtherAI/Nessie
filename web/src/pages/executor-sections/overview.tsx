// What a remote executor is, who owns one and what an agent can do with it.
import { Fragment } from 'react'

import { useCopy } from '../../i18n/catalog'
import { DownloadCard } from '../docs-card'
import { GuideSection } from '../guide-section'
import { Para, Table, tags } from './parts'

/** Operation names are protocol identifiers; the catalog keys the words about each. */
const operations = [
  { key: 'fileRead', guest: false, names: ['file.list', 'file.read'] },
  { key: 'fileWrite', guest: false, names: ['file.write'] },
  { key: 'review', guest: false, names: ['workspace.review'] },
  { key: 'stop', guest: false, names: ['sandbox.stop'] },
  { key: 'run', guest: true, names: ['command.run'] },
  { key: 'browser', guest: true, names: ['browser.open', 'browser.observe', 'browser.act'] },
  { key: 'coding', guest: true, names: ['coding.launch', 'coding.observe'] },
  { key: 'promote', guest: false, names: ['workspace.promote'] },
] as const

export const ExecutorOverview = () => {
  const { what, computers, operations: ops, ownerControl, overview, activity, localApps } = useCopy('executors')
  const { owner } = what
  return (
    <>
      <h2 id="what-it-is">{what.heading}</h2>
      <Para text={what.agentHasNoComputer} />
      <Para text={what.daemon} />
      <DownloadCard />
      <Para text={what.isNot} />
      <Para text={what.development} />

      <h3 id="who-can-use-it">{owner.heading}</h3>
      <Para text={owner.intro} />
      <Table
        headers={[owner.headers.scope, owner.headers.invoke, owner.headers.manage]}
        rows={owner.rows.map((row) => [row.scope, row.invoke, row.manage])}
      />
      <p>{owner.lastAdmin}</p>

      <GuideSection copy={ownerControl} id="stay-in-control" level={3} tags={tags} />

      <GuideSection copy={computers} id="find-your-computers" tags={tags} />
      <GuideSection copy={overview} id="check-and-rename-a-computer" tags={tags} />
      <GuideSection copy={activity} id="see-what-a-computer-has-done" tags={tags} />
      <GuideSection copy={localApps} id="use-local-apps" tags={tags} />

      <h2 id="operations">{ops.heading}</h2>
      <p>{ops.intro}</p>
      <Table
        headers={[ops.headers.operation, ops.headers.does, ops.headers.guest]}
        rows={operations.map(({ guest, key, names }) => [
          names.map((name, index) => (
            <Fragment key={name}>
              {index > 0 ? ', ' : null}
              <code>{name}</code>
            </Fragment>
          )),
          ops.rows[key],
          guest ? ops.yes : ops.no,
        ])}
      />
      <Para text={ops.bundle} />
      <Para text={ops.browserNote} />
      <p>{ops.unavailable}</p>
    </>
  )
}
