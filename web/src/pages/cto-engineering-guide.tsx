import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { FactoryLink } from './factory-link'
import { GuideFigure, GuideSection } from './guide-section'

// /docs/cto-engineering: product & usage guide for CTO and engineering agents —
// skills, team/project development.md playbooks, multi-model reviews, remembered
// mistakes & trace-backed retros, Project Overview signals, and full MCP control.

const media = '/media/cto-engineering'
const tags = linkTags({
  boards: '/docs/boards',
  computers: '/docs/executors',
  dev: '/docs/dev',
  development: '/docs/development',
  documents: '/docs/documents',
  mcp: '/docs/mcp',
  projects: '/docs/projects',
  softwareFactory: '/docs/software-factory',
})

const drawing = (name: string) => ({ height: 1024, src: `${media}/${name}.webp`, width: 1536 })

const Legend = ({ items }: { items: readonly string[] }): ReactNode => (
  <ol>{items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}</ol>
)

const Table = ({ headers, rows }: { headers: readonly string[]; rows: readonly (readonly string[])[] }) => (
  <table>
    <thead>
      <tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr>
    </thead>
    <tbody>
      {rows.map((cells) => (
        <tr key={cells[0]}>
          {cells.map((cell, column): ReactNode => (
            <td key={column}><Rich tags={tags} text={cell} /></td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
)

export const CtoEngineeringGuidePage = () => {
  const copy = useCopy('ctoEngineeringGuide')
  const { figures, learning, lifecycle, mcp, models, overview, playbooks, skills } = copy

  return (
    <>
      <GuideSection copy={copy.purpose} id="what-this-guide-covers" tags={tags} />
      <GuideSection copy={copy.where} id="where-each-part-lives" tags={tags} />

      <GuideSection copy={lifecycle} id="engineering-lifecycle" tags={tags}>
        <GuideFigure copy={figures.lifecycle} picture={drawing('delivery-loop')} />
        <Legend items={lifecycle.legend} />
      </GuideSection>

      <GuideSection copy={{ text: skills.text, title: skills.title }} id="engineering-skills" tags={tags}>
        <Table
          headers={[skills.headers.skill, skills.headers.stage, skills.headers.useWhen]}
          rows={skills.rows}
        />
      </GuideSection>

      <GuideSection copy={{ text: playbooks.text, title: playbooks.title }} id="engineering-playbooks" tags={tags}>
        <GuideFigure copy={figures.playbooks} picture={drawing('playbooks-and-rules')} />
        <Legend items={playbooks.legend} />
      </GuideSection>
      <GuideSection
        copy={{ after: playbooks.after, steps: playbooks.steps, title: playbooks.stepsTitle }}
        id="write-development-md"
        level={3}
        tags={tags}
      />

      <GuideSection copy={models} id="models-and-reviews" tags={tags}>
        <GuideFigure
          copy={figures.models}
          picture={{ height: 1330, src: '/media/software-factory/model-preferences.webp', width: 1920 }}
        />
      </GuideSection>

      <GuideSection copy={{ items: learning.items, text: learning.text, title: learning.title }} id="remembered-mistakes" tags={tags} />
      <GuideSection
        copy={{ text: learning.retroText, title: learning.retroTitle }}
        id="trace-backed-retros"
        level={3}
        tags={tags}
      />

      <GuideSection copy={{ items: overview.items, text: overview.text, title: overview.title }} id="project-overview-health" tags={tags}>
        <GuideFigure copy={figures.overviewHub} picture={drawing('overview-and-mcp')} />
        <GuideFigure
          copy={figures.overviewDesktop}
          picture={{ height: 1680, src: `${media}/overview-signals.webp`, width: 1920 }}
        />
        <GuideFigure
          copy={figures.overviewPhone}
          phone
          picture={{ height: 1688, src: `${media}/overview-signals-phone.webp`, width: 780 }}
        />
      </GuideSection>
      <GuideSection
        copy={{ text: overview.manageText, title: overview.manageTitle }}
        id="manage-quality-checks"
        level={3}
        tags={tags}
      >
        <GuideFigure
          copy={figures.settingsChecks}
          picture={{ height: 1440, src: `${media}/settings-quality-checks.webp`, width: 1920 }}
        />
      </GuideSection>

      <GuideSection copy={{ text: mcp.text, title: mcp.title }} id="control-through-mcp" tags={tags}>
        <Table
          headers={[mcp.headers.area, mcp.headers.tools, mcp.headers.access]}
          rows={mcp.rows}
        />
      </GuideSection>
      <GuideSection
        copy={{ steps: mcp.recipeSteps, title: mcp.recipeTitle }}
        id="mcp-workflow-example"
        level={3}
        tags={tags}
      />

      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
      <FactoryLink />
    </>
  )
}
