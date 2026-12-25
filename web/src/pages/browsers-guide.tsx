import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { RichItems, RichSteps } from './agent-docs'
import { DocFigure, DocVideo } from './doc-media'
import { GuideSection } from './guide-section'

// /docs/browsers: working alongside an agent's browser — the miniature in the
// conversation, a window of its own, and taking over. The behaviour it
// describes is docs/standards/browser-watching.md; the pictures come from
// admin/e2e/browser-pip (docs-media.mjs and video/record.mjs).

const MEDIA = '/media/browsers'

export const BrowsersGuidePage = () => {
  const copy = useCopy('browsersGuide')
  return (
    <>
      <p>{copy.intro}</p>

      <h2 id="where">{copy.where.title}</h2>
      <ul>
        {copy.where.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <h2 id="desktop">{copy.desktop.title}</h2>
      <p>{copy.desktop.text}</p>
      <RichSteps items={copy.computer.steps} />

      <GuideSection copy={copy.manage} id="manage-browsers" />

      <h2 id="before">{copy.before.title}</h2>
      <ol>
        {copy.before.steps.map((step) => (
          <li key={step}><Rich tags={linkTags({ signIn: '/docs/browsers#sign-in' })} text={step} /></li>
        ))}
      </ol>

      <h2 id="watch">{copy.watch.title}</h2>
      <p><Rich text={copy.watch.text} /></p>
      <DocFigure alt={copy.watch.alt} caption={copy.watch.caption} height={1600} src={`${MEDIA}/corner.webp`} width={2080} />

      <h2 id="dot">{copy.dot.title}</h2>
      <p>{copy.dot.text}</p>
      <DocFigure alt={copy.dot.alt} caption={copy.dot.caption} height={514} src={`${MEDIA}/lights.webp`} width={632} />
      <ul>
        {copy.dot.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <h2 id="window">{copy.window.title}</h2>
      <p>{copy.window.text}</p>
      <DocVideo
        caption={copy.window.videoCaption}
        height={1000}
        label={copy.window.videoLabel}
        poster={`${MEDIA}/browser-pip-poster.webp`}
        src={`${MEDIA}/browser-pip.mp4`}
        width={1600}
      />
      <h3 id="sizes">{copy.window.sizesTitle}</h3>
      <ul>
        {copy.window.sizes.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>
      <DocFigure alt={copy.window.sizesAlt} height={1440} src={`${MEDIA}/sizes.webp`} width={2560} />

      <h2 id="take-control">{copy.take.title}</h2>
      <ol>
        {copy.take.steps.map((step) => <li key={step}><Rich text={step} /></li>)}
      </ol>
      <DocFigure alt={copy.take.alt} height={1080} src={`${MEDIA}/take-control.webp`} width={1720} />
      <p><Rich text={copy.take.someone} /></p>

      <h3 id="recover-browser-control">{copy.recovery.title}</h3>
      <RichItems items={copy.recovery.items} />

      <GuideSection copy={copy.controls} id="browser-controls" level={3} />

      <h2 id="sign-in">{copy.signIn.title}</h2>
      <ul>
        {copy.signIn.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>

      <GuideSection copy={copy.which} id="which-browser" level={3} />

      <h3 id="sign-in-handoff">{copy.handoff.title}</h3>
      <RichSteps items={copy.handoff.steps} />

      <GuideSection copy={copy.reset} id="reset-browser" />

      <h2 id="words">{copy.words.title}</h2>
      <p>{copy.words.note}</p>
      <dl className="n-doc-terms">
        {copy.words.items.map((item) => (
          <div key={item.term}>
            <dt>{item.term}</dt>
            <dd><Rich text={item.meaning} /></dd>
          </div>
        ))}
      </dl>

      <h2 id="good-to-know">{copy.good.title}</h2>
      <ul>
        {copy.good.items.map((item) => <li key={item}><Rich text={item} /></li>)}
      </ul>
    </>
  )
}
