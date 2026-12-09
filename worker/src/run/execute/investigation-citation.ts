import type { InvestigationCitation } from './conversation-types.js'

/** Keep the source a person selected on the answer even if the model omitted its link. */
export const citeInvestigatedEvidence = (answer: string, citations?: readonly Pick<InvestigationCitation, 'url' | 'label'>[]): string => {
  if (!answer.trim() || !citations?.length) return answer
  const links = new Set<string>()
  for (const { url, label } of citations) {
    const href = url.replace(/[\s<>\\]/gu, char => encodeURIComponent(char))
    if (answer.includes('](' + href + ')') || answer.includes('](<' + href + '>)')) continue
    const text = label.replace(/\s+/gu, ' ').replace(/[\\[\]*_<>]/gu, '\\$&')
    links.add('[' + text + '](<' + href + '>)')
  }
  return links.size ? [answer.trimEnd(), ...links].join('\n\n') : answer
}
