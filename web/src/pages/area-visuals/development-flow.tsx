// From a plan to reviewed code, five steps on the Software Factory page,
// each numbered and marked with who does it: the person, or the agent the
// team calls CTO. Blue is the agent's step, the sand-coloured ones a person's.
import { useCopy } from '../../i18n/catalog'

/** Who does each step, in order. */
const steps = ['you', 'cto', 'cto', 'you', 'you'] as const

export const DevelopmentFlow = () => {
  const { flow } = useCopy('softwareFactory')
  return (
    <figure aria-label={flow.label} className="n-av n-av-steps">
      <ol>
        {flow.steps.map((step, i) => {
          const by = steps[i] ?? 'you'
          return (
            <li className={`n-av-steps-item n-av-by-${by}`} key={step.title}>
              <span aria-hidden="true" className="n-av-steps-mark">{i + 1}</span>
              <span className="n-av-heading">{step.title}</span>
              <span className="n-av-chip">{flow[by]}</span>
              <span className="n-av-text">{step.text}</span>
            </li>
          )
        })}
      </ol>
    </figure>
  )
}
