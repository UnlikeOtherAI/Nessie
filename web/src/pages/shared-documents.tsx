// /shared-documents: what Documents does for a business — one place for what a
// team writes down, agents that read and write in it under the same access
// rules, and people in control (skills/product-docs/SKILL.md §4). Not
// `/documents`: the website's nginx hands that path to the admin app. Every
// section ends in the guides under /docs.
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { DocFigure } from './doc-media'

const tags = linkTags({
  documents: '/docs/documents',
  folderSync: '/docs/folder-sync',
  spreadsheets: '/docs/spreadsheets',
})

export const SharedDocumentsPage = () => {
  const copy = useCopy('sharedDocuments')
  const { anywhere, agents, control, one, try: tryIt, watch } = copy.sections
  const figure = (key: keyof typeof copy.figures, src: string, width: number, height: number) => (
    <DocFigure {...copy.figures[key]} height={height} src={`/media/documents/${src}.webp`} width={width} />
  )
  return (
    <>
      <p className="n-prose-fork"><Rich tags={linkTags({ support: '/support' })} text={copy.area} /></p>
      <p>{copy.intro}</p>
      {figure('tree', 'tree', 1280, 800)}

      <h2 id="one-place">{one.title}</h2>
      {one.text.map((text) => <p key={text}><Rich text={text} /></p>)}

      <h2 id="agents">{agents.title}</h2>
      {/* Drawn for the site, no words: an agent answers a customer from a highlighted line in the team's documents. */}
      <img
        alt=""
        className="n-doc-art"
        decoding="async"
        height={540}
        loading="lazy"
        src="/media/documents/team-library.webp"
        width={960}
      />
      <ul>{agents.items.map((item) => <li key={item}><Rich text={item} /></li>)}</ul>
      {figure('spreadsheet', 'spreadsheet', 1280, 800)}

      <h2 id="control">{control.title}</h2>
      {control.text.map((text) => <p key={text}><Rich text={text} /></p>)}
      <ul>{control.items.map((item) => <li key={item}><Rich text={item} /></li>)}</ul>
      <div className="n-guide-narrow">{figure('share', 'share', 912, 1048)}</div>

      <h2 id="keep-watch">{watch.title}</h2>
      {watch.text.map((text) => <p key={text}><Rich text={text} /></p>)}

      <h2 id="anywhere">{anywhere.title}</h2>
      {anywhere.text.map((text) => <p key={text}><Rich text={text} /></p>)}

      <h2 id="try-it">{tryIt.title}</h2>
      <ol>{tryIt.steps.map((step) => <li key={step}><Rich text={step} /></li>)}</ol>
      {tryIt.after.map((text) => <p key={text}><Rich tags={tags} text={text} /></p>)}
      <p><Button href={contactUrl}>{copy.cta}</Button></p>
    </>
  )
}
