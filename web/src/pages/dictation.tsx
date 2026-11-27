import { faArrowRight, faMicrophone, faPenNib } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Frame, Tile, on, useDemoStep } from '../demos/core'
import { Button } from '../home/ui'
import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'

/** An illustrative replay, never a live microphone or a second app UI. */
const DictationDemo = () => {
  const { ref, step } = useDemoStep(4)
  return <Frame demoRef={ref} step={step} tone="green">
    <div className="n-demo-thread">
      <div className={on(true, 'n-demo-working')}>
        <Tile icon={faMicrophone} tone="green" />
        <FontAwesomeIcon icon={faArrowRight} />
        <Tile icon={faPenNib} tone="blue" />
      </div>
      <div className={on(step >= 1, 'n-demo-mail')}>
        {/* The sample stays English because this model supports English only. */}
        <span lang="en">Meet me tomorrow{step >= 2 ? ' at ten.' : '…'}</span>
      </div>
    </div>
  </Frame>
}

export const DictationPage = () => {
  const copy = useCopy('localModelsGuide')
  return <>
    <figure className="n-prose-demo n-doc-figure n-dictation-demo">
      <DictationDemo />
      <figcaption>{copy.article.caption}</figcaption>
    </figure>
    <h2 id="on-this-device">{copy.article.guide}</h2>
    {/* Phone keyboard instructions remain in the guide; promote them here only
        after physical-device handoff and insertion have been qualified. */}
    {[copy.dictation.text[0], copy.dictation.text[1], copy.dictation.text[3]]
      .map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    <p>{copy.dictationAppearance}</p>
    <p>{copy.article.limits}</p>
    <p><LocalLink to="/docs/local-models#local-english-dictation">{copy.article.guide}</LocalLink></p>
    <p><Button href="/download">{copy.article.cta}</Button></p>
  </>
}
