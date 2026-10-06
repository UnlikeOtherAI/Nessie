import type { HelpRailContent, HelpRailSection } from '../../../shared/help-rail-model'
import { STEP_KINDS } from './automations-home-model'

// What each Automations screen's help rail says. Each section answers a
// question the screen itself does not: who decides, what happens when it
// runs, what the status words mean. Nothing here repeats the page — the page
// subtitle already says what each of the three things is, and the first-time
// page lists what can start an automation and the steps a workflow can have.

const GUIDE = { href: 'https://nessie.works/docs/automations', label: 'Read the full guide' }

/** One page id for the whole home, so folding help on one tab folds it on the other two. */
export const HOME_HELP_ID = 'admin.automations'

export const automationsHelp: HelpRailContent = {
  guide: GUIDE,
  pageId: HOME_HELP_ID,
  sections: [
    {
      heading: 'What happens when it runs',
      paragraphs: [
        'The agent works in the channel you choose, so everyone in that channel sees what it did.',
        'Each run is listed on the automation’s own page, with what started it and how it ended.',
      ],
    },
    {
      heading: 'Who decides',
      paragraphs: [
        'Organisation owners and admins create and change automations.',
        'Each one uses the access of the person who set it up: the agent can only open channels, files and apps '
          + 'that both that person and the agent may open. If that person leaves or loses access, it stops and '
          + 'says why.',
        'On a board, only moves made by people count. If an agent or another app moves a ticket, nothing starts.',
      ],
    },
    {
      glossary: [
        { meaning: 'runs at its times, or when its event happens.', term: 'On' },
        { meaning: 'kept, but does not run until someone turns it on.', term: 'Turned off' },
        { meaning: 'something it needs changed — a sign-in, a channel, someone’s access — so it stopped. '
          + 'Its page says how to fix it.', term: 'Needs fixing' },
        { meaning: 'it was due, but something stopped it from starting; the line says what.', term: 'Missed' },
        { meaning: 'whose access it uses: the person who set it up.', term: 'Uses the access of' },
      ],
      heading: 'What the words mean',
    },
  ],
}

export const listJobsHelp: HelpRailContent = {
  guide: GUIDE,
  pageId: HOME_HELP_ID,
  sections: [
    {
      heading: 'What goes in and comes out',
      items: [
        { icon: 'fileSpreadsheet', text: 'In: an Excel, CSV or data (JSON) file from Documents, or items you type' },
        { icon: 'aiModels', text: 'Each item is answered by an AI model you choose directly, not by one of your '
          + 'agents' },
        { icon: 'folder', text: 'Out: every answer is kept with the job, and can be saved as a new file in '
          + 'Documents. Your original file is never changed.' },
        { icon: 'bot', text: 'Then, if you like: an agent picks up the answers in a channel and carries on' },
      ],
    },
    {
      heading: 'Who decides',
      paragraphs: [
        'The person who starts it. It reads only files that person may open.',
        'It keeps working from the file as it was when the job started, even if someone edits the file later.',
      ],
    },
    {
      glossary: [
        { meaning: 'an item is being done now.', term: 'Working' },
        { meaning: 'for the AI model to be free, or for its computer to come online. Nothing is lost.',
          term: 'Waiting' },
        { meaning: 'an item could not be done. Retry it or skip it; the rest waits.', term: 'Needs you' },
        { meaning: 'every item has an answer or was skipped.', term: 'Done' },
      ],
      heading: 'What the words mean',
    },
  ],
}

export const workflowsHelp = (firstTime: boolean): HelpRailContent => ({
  guide: GUIDE,
  pageId: HOME_HELP_ID,
  sections: [
    ...(firstTime ? [] : [{
      heading: 'Steps it can have',
      items: (['agent', 'app', 'reshape', 'message'] as const).map((kind) => ({ icon: STEP_KINDS[kind].icon,
        text: STEP_KINDS[kind].label })),
    }]),
    {
      heading: 'Who decides',
      paragraphs: ['Organisation owners and admins build, change and run workflows. A change applies from the '
        + 'next run.'],
    },
    {
      glossary: [
        { meaning: 'saved, but nothing starts it yet. Turn it on to run it.', term: 'Draft' },
        { meaning: 'can be run now, by a person or by an automation.', term: 'In use' },
        { meaning: 'the step a run stopped at. Its run shows what it got and what went wrong.', term: 'Failed at' },
      ],
      heading: 'What the words mean',
    },
  ],
})

/** One automation's page: who decides about this one, and the words its history uses. */
export const automationPageHelp: HelpRailContent = {
  guide: GUIDE,
  pageId: 'admin.automations.automation',
  sections: [
    {
      heading: 'Changing it',
      paragraphs: [
        'A change applies from its next run. A run already going finishes as it started.',
        'Turning it off keeps everything, history included. Deleting it cannot be undone.',
      ],
    },
    {
      glossary: [
        { meaning: 'it ran and finished.', term: 'Done' },
        { meaning: 'it started but could not finish; the line says why.', term: 'Failed' },
        { meaning: 'it was due, but something stopped it from starting; the line says what.', term: 'Missed' },
        { meaning: 'what made it start: its time, a person’s move, a save, a message.', term: 'Started by' },
      ],
      heading: 'What the words mean',
    },
  ],
}

export const listJobPageHelp: HelpRailContent = {
  guide: GUIDE,
  pageId: 'admin.automations.list-job',
  sections: [
    {
      heading: 'Pausing and stopping',
      paragraphs: [
        'Pause lets the item being done finish, then waits. Resume carries on from the next item.',
        'Cancel stops for good. Every answer so far is kept.',
      ],
    },
    {
      glossary: [
        { meaning: 'waiting its turn.', term: 'Not yet' },
        { meaning: 'could not be done. Retry it, or skip it to move on.', term: 'Needs you' },
        { meaning: 'left out by a person; it gets no answer.', term: 'Skipped' },
        { meaning: 'how many times an item is tried before it waits for you.', term: 'Tries' },
      ],
      heading: 'What the words mean',
    },
  ],
}

export const workflowPageHelp: HelpRailContent = {
  guide: GUIDE,
  pageId: 'admin.automations.workflow',
  sections: [
    {
      heading: 'Changing it',
      paragraphs: ['Change the steps in the designer. A change applies from the next run; runs already going finish '
        + 'as they started.'],
    },
    {
      glossary: [
        { meaning: 'it ran every step.', term: 'Done' },
        { meaning: 'it stopped at a step; the run says which and why.', term: 'Failed' },
        { meaning: 'a person, with Run now, or one of its automations.', term: 'Started by' },
      ],
      heading: 'What the words mean',
    },
  ],
}
