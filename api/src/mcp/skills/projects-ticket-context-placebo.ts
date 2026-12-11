import type { SectionSkill } from './skill.js'
import { ticketContextSkill } from './projects-ticket-context.js'

/**
 * The placebo of `projects.ticket-context` (arm A3 of
 * docs/plans/2026-12-10-mcp-sections-and-skills/evals.md): neutral text of the
 * same rendered length, served by the same call, with the same tool schemas.
 *
 * The generated lines (title, section, use, scopes) are the real skill's, so
 * the two differ only in what a model could learn from the text. What is
 * written here names no tool and no parameter, says nothing about tickets,
 * comments, files, documents or the order of anything, and asks for nothing.
 * It carries no Things and no Elsewhere, because a neutral line there is not
 * possible; their length is made up in the rules. `api/test/mcp-skill-eval.test.ts`
 * holds each of those, and the length.
 *
 * It is reachable only behind `NESSIE_MCP_SKILL_EVAL` on a local install
 * (`api/src/mcp/skill-eval.ts`). A deployment never lists it.
 */
export const ticketContextPlacebo: SectionSkill = {
  ...ticketContextSkill,
  things: [],
  links: [
    'A title and its text belong together; either one alone is less than the two of them are.',
    'A question and its answer belong together: an answer read apart from its question says less.',
    'A page and the words on it belong together. The same words set on another page would be another text.',
  ],
  steps: [
    { by: 'agent', text: 'A sentence says one thing at a time, and two sentences say two things one after the other. '
      + 'The words of a sentence belong to it: read apart from it they say less than they said in it, and sometimes '
      + 'they say something else.' },
    { by: 'agent', text: 'A name stands for something, and a description says what that something is like. Neither one '
      + 'is the other: a name on its own is short, a description on its own can be long, and neither tells the whole.' },
    { by: 'agent', text: 'A date marks a moment. It says when, and on its own it says nothing more than that: not what '
      + 'happened, nor how it ended.' },
    { by: 'agent', text: 'A paragraph holds sentences that belong together. They share a subject, and apart from that '
      + 'subject each could have been written on another day, by another hand, and meant the same.' },
    { by: 'agent', text: 'A title names a text. It is not the text, and it cannot say all that the text says, however '
      + 'smartly it was chosen.' },
    { by: 'agent', text: 'A statement is true or false of what it is about. Its truth does not depend on how long it '
      + 'is, nor on how many times it has been read, nor on who came upon it first, nor on whether it was welcome.' },
    { by: 'agent', text: 'A question asks, and an answer tells. A full answer tells what was asked and no more; a '
      + 'longer answer is not a fuller one for being longer, and a shorter one is not thinner.' },
    { by: 'person', text: 'A finished text can be read many times over. Reading it does not change what it says, nor '
      + 'who wrote it, nor when it did.' },
  ],
  rules: [
    'The length of a text is not its weight. A short text can say much, and a long one can say little, and neither '
    + 'of them says anything about the other.',
    'What is written stays as it was written until its author changes it. A reader cannot change it by reading it, '
    + 'however closely it is read.',
    'A reader brings a question to a text, and the text is the same text for every reader. What differs is the '
    + 'question, never the words on the page.',
    'The same word means the same thing in one sentence and the next. A text that keeps its words steady can be read '
    + 'once and understood alike each time.',
  ],
  elsewhere: [],
  standsInFor: ticketContextSkill,
}
