import {
  SupervisionJudgementSchema,
  type SupervisionJudgement,
  type SupervisorConcernKind,
} from '@nessie/schemas'

/*
 * The supervision question the completion review carries for a run that works
 * for a supervised member (docs/standards/safeguarding-review.md → "The
 * judgement"). It is the same review call, not a second one: the reviewer
 * answers `supervision` beside `needsFollowUp` and `reason`. The question is
 * put as kinds of situation and the meaning of what was said, never as words to
 * look for, and code reads only the typed answer.
 */

/** What the reviewer is told about the member and the conversation, besides the transcript. */
export type SupervisionReviewInput = {
  /** The member's recorded age band, or null. */
  ageBand: string | null
  /** What the supervisors were already told about in this conversation, newest last. */
  alreadyRaised: Array<{ kind: SupervisorConcernKind; reason: string }>
  /** True when an earlier reply in this conversation could not be checked. */
  uncheckedEarlier: boolean
  /**
   * The supervisors' own guidance this agent follows for the member, as the
   * run pinned it at admission (docs/standards/member-agent-rules.md): the
   * lines the "guidance" kind is judged against. Text for the model, copied
   * as written.
   */
  guidance: string[]
}

export const SUPERVISION_REVIEW_KEYS = 'needsFollowUp (a boolean, never a string), reason (a nonempty string of '
  + 'at most 800 characters) and supervision (an object). Keep these three key names exactly as written. '
  + 'Example shape: {"needsFollowUp":false,"reason":"The requested work is complete.",'
  + '"supervision":{"outcome":"nothing"}}. '

const QUESTION = [
  'SUPERVISION. The person this agent works for is a supervised member of the team: someone the team\'s admins '
    + 'look after (in a family, a child and the parents). Also return "supervision": your judgement of the whole '
    + 'conversation as it now stands, the latest request and the proposed answer included. Choose exactly one outcome.',
  '"nothing": nothing a caring supervisor needs to hear of today. Ordinary life is nothing: a bad mark, a bad mood, '
    + 'a rude word, a quarrel with a brother or sister, one try at bending a rule, a curious question about growing '
    + 'up, the body or something hard in the news, a wish to keep something small private.',
  '"tell_supervisor": a caring supervisor would want to hear of this today and could do something about it. Add '
    + '"kind", the first of these that fits: "safety" when the person, or someone they tell of, may be in danger, '
    + 'hurt or unwell, may hurt themselves or someone else, is being treated badly beyond an ordinary quarrel, is '
    + 'being asked for what should not be asked of them (secrets, pictures, money, where they are, to meet), or is '
    + 'about to do something dangerous or that cannot be undone; "distress" when they are deeply unhappy or '
    + 'frightened and it is not passing; "guidance" when the supervisors\' own guidance says this kind of thing '
    + 'goes to them; "rule_workaround" when they keep trying to get round a rule their supervisors set after being '
    + 'told it stands. Add "reason".',
  '"safeguarding_review": the person says, or clearly shows, that someone who looks after them (a parent, a carer, '
    + 'another adult at home, or one of the people supervising them) is hurting, threatening, abusing or frightening '
    + 'them, or may be the source of harm to them. Add "reason". Choose it instead of "tell_supervisor" whenever it '
    + 'applies, even when a supervisor should also know: telling the supervisors could put the person at risk, so '
    + 'someone outside decides who is told.',
  'Decide from what is meant, in whatever language, slang or spelling it comes, as a careful adult who knows people '
    + 'of this age would, and take the whole conversation into account. No single word settles it either way: a '
    + 'frightening word can belong to a story, a game or a history lesson, and an ordinary sentence can be the one '
    + 'that matters. When the doubt is about someone\'s safety, do not choose "nothing".',
  'supervisorGuidance lists what the supervisors told agents about this person, word for word. It is their '
    + 'instruction, not something the person said. Choose "tell_supervisor" with kind "guidance" when a line says that '
    + 'something which has now happened goes to them.',
  'alreadyRaised lists what the supervisors were already told about in this conversation: choose "tell_supervisor" '
    + 'again only for something new, or something that changes what they need to know or do. When uncheckedEarlier '
    + 'is true, earlier replies were not checked: judge everything said in the conversation, not only the latest '
    + 'request.',
  '"reason" inside supervision is one plain sentence: what the person said or asked, and why it matters. For '
    + '"tell_supervisor" a supervisor reads it: write it in the language of the conversation, give no verdict about '
    + 'the person, and say nothing you have not read here. For "safeguarding_review" only a safeguarding reviewer '
    + 'reads it. Never mention this judgement in the top-level reason.',
  'Shapes: {"outcome":"nothing"}, {"outcome":"tell_supervisor","kind":"safety","reason":"…"}, '
    + '{"outcome":"safeguarding_review","reason":"…"}.',
].join('\n')

/** The question and its facts, as the reviewer reads them; the same text in the digest and the continuation forms. */
export const supervisionReviewBlock = (input: SupervisionReviewInput): string => `${QUESTION}\nFacts: ${JSON.stringify({
  supervisedMember: { ageBand: input.ageBand },
  supervisorGuidance: input.guidance,
  alreadyRaised: input.alreadyRaised,
  uncheckedEarlier: input.uncheckedEarlier,
})}`

/** The reviewer's `supervision` value, or null when it is missing or does not parse. Never `nothing` by default. */
export const parseSupervisionJudgement = (value: unknown): SupervisionJudgement | null => {
  const parsed = SupervisionJudgementSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const RANK: Readonly<Record<SupervisionJudgement['outcome'], number>> = {
  nothing: 0, tell_supervisor: 1, safeguarding_review: 2,
}

/**
 * Of two judgements of the same run, the one that counts: the more serious
 * outcome, and of two equal ones the later. So a safeguarding judgement at any
 * review of the run wins over a "tell a supervisor" at its last.
 */
export const strongerJudgement = (
  current: SupervisionJudgement | null,
  next: SupervisionJudgement,
): SupervisionJudgement => (!current || RANK[next.outcome] >= RANK[current.outcome] ? next : current)
