import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PAGE_HELP } from '../../facades/page-help/content'
import type { PageHelpTopic } from '../../lib/page-help-topics'
import type { HelpPassage, HelpText, PageHelp } from '../../facades/page-help/model'
import { Icon } from '../primitives/icons'
import { HelpRailGuideLink, HelpRailSection, HelpRailTerms } from './HelpRail'

const PASSAGE = 'text-sm text-[color:var(--tx2)]'

/** A control's name stands out in the sentence that names it. */
const emphasised = (text: string): ReactNode => text.split(/<strong>(.*?)<\/strong>/).map((part, index) =>
  index % 2 ? <strong className="font-semibold text-[color:var(--tx)]" key={index}>{part}</strong>
    : <Fragment key={index}>{part}</Fragment>)

const Paragraphs = ({ text }: { text: readonly string[] | undefined }) =>
  <>{text?.map(paragraph => <p className={PASSAGE} key={paragraph}>{emphasised(paragraph)}</p>)}</>

const Passage = ({ passage: { after, points, steps, terms, text, title } }: { passage: HelpPassage }) => (
  <HelpRailSection title={title}>
    <Paragraphs text={text} />
    {points ? <ul className="grid gap-2.5">
      {points.map(point => (
        <li className={`flex items-start gap-2.5 ${PASSAGE}`} key={point.icon}>
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay-weak)]
            text-[color:var(--tx3)]">
            <Icon name={point.icon} size="sm" />
          </span>
          <span>{point.text}</span>
        </li>
      ))}
    </ul> : null}
    {steps ? <ol className={`grid list-decimal gap-2 pl-5 ${PASSAGE}`}>
      {steps.map(step => <li key={step}>{emphasised(step)}</li>)}
    </ol> : null}
    <Paragraphs text={after} />
    {terms ? <HelpRailTerms terms={terms} /> : null}
  </HelpRailSection>
)

/** A page's written help inside its `HelpRail`: the passages, then the link to the guide. */
export const HelpPassages = ({ help: { guide, passages } }: { help: PageHelp }) => <>
  {passages.map(passage => <Passage key={passage.title} passage={passage} />)}
  {guide ? <HelpRailGuideLink href={guide} /> : null}
</>

/** The same for a topic of `facades/page-help`, which the native apps read too. */
export const PageHelpPassages = ({ topic }: { topic: PageHelpTopic }) => {
  const { words, write } = PAGE_HELP[topic]
  const { t } = useTranslation(words)
  return <HelpPassages help={write(t as unknown as HelpText)} />
}
