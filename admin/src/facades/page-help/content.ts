import type { PageHelpTopic } from '../../lib/page-help-topics'
import type { HelpIcon, HelpPassage, HelpText, PageHelp } from './model'

const GUIDES = 'https://nessie.works/docs/'
/** What a region adds to the price. `admin/test/page-help.test.ts` holds it to the schemas' own number. */
const REGION_PERCENT = { percent: 10 }
/** Outreach shows how a field looks inside a message (`FIELD_EXAMPLE`). */
const FIELD = { field: '{{first_name}}' }

const passage = (t: HelpText, title: string, ...text: string[]): HelpPassage =>
  ({ title: t(title), text: text.map(key => t(key)) })

/** `<root>.<key>.title` with `<root>.<key>.body` under it. */
const titled = (t: HelpText, root: string, ...keys: string[]): HelpPassage[] =>
  keys.map(key => passage(t, `${root}.${key}.title`, `${root}.${key}.body`))

/** The words of a page, each with what it means: `<root>.<key>.term` and `<root>.<key>.meaning`. */
const words = (t: HelpText, root: string, keys: readonly string[], values?: Record<string, string>) =>
  keys.map(key => ({ term: t(`${root}.${key}.term`), meaning: t(`${root}.${key}.meaning`, values) }))

const templates = (t: HelpText): PageHelp => ({
  passages: [
    ...['what', 'change', 'check', 'package'].map(key =>
      passage(t, `templates.help.${key}Title`, `templates.help.${key}`)),
    { title: t('templates.help.wordsTitle'), terms: [
      { term: t('templates.state.shipped'), meaning: t('templates.help.words.shipped') },
      { term: t('templates.help.words.publishedTerm'), meaning: t('templates.help.words.published') },
      { term: t('templates.state.changes'), meaning: t('templates.help.words.changes') },
      { term: t('templates.state.not_offered'), meaning: t('templates.help.words.notOffered') },
    ] },
  ],
})

// The same capabilities the run launcher offers, in the words a first-time reader used when asked what they
// thought each one meant.
const CAN_DO: readonly [HelpIcon, string][] = [
  ['folder', 'read'], ['pencilLine', 'edit'], ['play', 'run'], ['eye', 'browse'], ['code', 'code'], ['apps', 'apps'],
]
const PRESENCE = ['online', 'ownerPaused', 'offline', 'paused', 'disconnected', 'error']

const computers = (t: HelpText): PageHelp => ({
  passages: [
    { title: t('help.canDo.title'), points: CAN_DO.map(([icon, key]) => ({ icon, text: t(`help.canDo.${key}`) })) },
    ...titled(t, 'help', 'decides', 'connects'),
    { title: t('help.words.title'),
      terms: PRESENCE.map(key => ({ term: t(`presence.${key}.label`), meaning: t(`help.words.${key}`) })) },
  ],
  guide: `${GUIDES}executors`,
})

const MODELS_GUIDE = `${GUIDES}agents#where-models-run`

const models = (t: HelpText): PageHelp => ({
  passages: [
    ...['whoDecides', 'residency', 'require', 'surcharge', 'differences', 'levels', 'access', 'thinking', 'ownComputers']
      .map(key => ({ title: t(`help.home.${key}`), text: [t(`help.home.${key}Text`, REGION_PERCENT)] })),
    { title: t('help.home.words'), terms: ['level', 'runsOn', 'ownModel']
      .map(key => ({ term: t(`help.home.${key}`), meaning: t(`help.home.${key}Meaning`) })) },
  ],
  guide: MODELS_GUIDE,
})

const modelProfiles = (t: HelpText): PageHelp => ({
  passages: [
    ...['what', 'whoDecides'].map(key => passage(t, `help.profiles.${key}`, `help.profiles.${key}Text`)),
    { title: t('help.profiles.words'), terms: ['offered', 'hidden', 'retired']
      .map(key => ({ term: t(`help.profiles.${key}`), meaning: t(`help.profiles.${key}Meaning`) })) },
  ],
  guide: MODELS_GUIDE,
})

const modelPlan = (t: HelpText): PageHelp => ({
  passages: [
    ...['what', 'residency', 'effort', 'surcharge']
      .map(key => ({ title: t(`help.plan.${key}`), text: [t(`help.plan.${key}Text`, REGION_PERCENT)] })),
    { title: t('help.plan.words'), terms: [
      { term: t('plan.notOffered'), meaning: t('help.plan.notOfferedMeaning') },
      { term: t('catalogue.usedBy'), meaning: t('help.plan.usedByMeaning') },
      { term: t('catalogue.regionUnknown'), meaning: t('help.plan.regionUnknownMeaning') },
      { term: t('models.table.test'), meaning: t('help.plan.testMeaning') },
    ] },
  ],
  guide: MODELS_GUIDE,
})

const platformSkills = (t: HelpText): PageHelp =>
  ({ passages: ['guidance', 'authority', 'publish'].map(key => passage(t, `help.${key}Title`, `help.${key}`)) })

const CLIENTS_WORDS = [
  'channel', 'inbox', 'mine', 'unassigned', 'contact', 'records', 'business', 'location', 'lifecycle',
  'mergeSuggestions', 'savedReplies', 'mailboxes',
]
const clients = (t: HelpText): PageHelp => ({
  passages: [
    ...titled(t, 'setup.help', 'what', 'who'),
    { title: t('setup.help.terms.title'), terms: words(t, 'setup.help.terms', CLIENTS_WORDS) },
  ],
})

const CHAT_WORDS = ['bubble', 'panel', 'key', 'domains', 'responder', 'folders', 'handover', 'autoReplies']
const websiteChat = (t: HelpText): PageHelp => ({
  passages: [
    ...titled(t, 'help', 'what', 'who'),
    { title: t('help.terms.title'), terms: words(t, 'help.terms', CHAT_WORDS) },
  ],
})

/** The words of its guide on nessie.works, which `admin/test/team-calendar-help.test.ts` holds to these. */
const calendar = (t: HelpText): PageHelp => ({
  passages: [
    { ...passage(t, 'help.mine.title', 'help.mine.body1', 'help.mine.body2'),
      steps: [1, 2, 3, 4].map(step => t(`help.mine.step${step}`)), after: [t('help.mine.after')] },
    { ...passage(t, 'help.shifts.title', 'help.shifts.body1', 'help.shifts.body2'),
      steps: [1, 2, 3, 4, 5].map(step => t(`help.shifts.step${step}`)),
      after: [1, 2, 3, 4, 5].map(after => t(`help.shifts.after${after}`)) },
    ...titled(t, 'help', 'shows', 'sharing'),
    { title: t('help.steps.title'), steps: [1, 2, 3, 4, 5].map(step => t(`help.steps.step${step}`)) },
    ...titled(t, 'help', 'unknown', 'agents'),
    { ...passage(t, 'help.nessie.title', 'help.nessie.body1', 'help.nessie.body2'),
      steps: [1, 2, 3, 4].map(step => t(`help.nessie.step${step}`)), after: [t('help.nessie.after')] },
  ],
  guide: `${GUIDES}people#plan-your-days`,
})

const NEWSLETTER_WORDS = ['campaign', 'list', 'leftOut', 'sending', 'paused', 'opened', 'unopened', 'clicked', 'bounced',
  'unsubscribedList', 'unsubscribedAll', 'resend', 'followUp', 'template']
const newsletters = (t: HelpText): PageHelp => ({
  passages: [
    ...titled(t, 'help', 'what', 'who', 'agents'),
    { title: t('help.terms.title'), terms: words(t, 'help.terms', NEWSLETTER_WORDS) },
  ],
})

/** The signup forms' own words: the form, the confirmation, and where a person stands on the way into a list. */
const FORM_WORDS = ['form', 'embed', 'hostedLink', 'confirmation', 'pending', 'confirmed', 'added', 'blocked']
const signupForms = (t: HelpText): PageHelp => ({
  passages: [
    ...titled(t, 'forms.help', 'what', 'flow', 'who'),
    { title: t('help.terms.title'), terms: words(t, 'forms.help.terms', FORM_WORDS) },
  ],
})

const OUTREACH_WORDS = ['batch', 'proposed', 'scheduled', 'sending', 'paused', 'sent', 'unknown', 'skipped', 'marketing',
  'service', 'fields']
const outreach = (t: HelpText): PageHelp => ({
  passages: [
    ...titled(t, 'help', 'what', 'who', 'replies'),
    { title: t('help.terms.title'), terms: words(t, 'help.terms', OUTREACH_WORDS, FIELD) },
  ],
})

/** DeepTest's scales. How bad a finding is means something else for a vulnerability than for how code is built. */
const deepTestSeverity = (t: HelpText, words: string): HelpPassage => ({
  title: t(`${words}.title`), terms: ['critical', 'high', 'medium', 'low']
    .map(key => ({ term: t(`severity.${key}`), meaning: t(`${words}.${key}`) })),
})
const deepTestScales = (t: HelpText, severity = 'help.severity'): HelpPassage[] => [
  deepTestSeverity(t, severity),
  { title: t('help.confidence.title'), terms: ['confirmed', 'likely', 'unchecked']
    .map(key => ({ term: t(`confidence.${key}`), meaning: t(`help.confidence.${key}`) })) },
]
const securityFinding = (t: HelpText): PageHelp => ({
  passages: [
    ...deepTestScales(t),
    { title: t('help.scores.title'), terms: ['exploitability', 'impact', 'exposure']
      .map(key => ({ term: t(`finding.score.${key}`), meaning: t(`help.scores.${key}`) })) },
    ...titled(t, 'help', 'who'),
  ],
})

/**
 * Every page's help but Finance's, which `facades/finance-help` writes. Each says what the thing is for, who
 * decides what and what its words mean, and never repeats the page. `words` is the namespace it is written in.
 */
export const PAGE_HELP = {
  templates: { words: 'agentStore', write: templates },
  agent: { words: 'agentPage', write: t => ({
    passages: [passage(t, 'assistant.helpTitle', 'assistant.helpBody')], guide: `${GUIDES}agents#agent-page` }) },
  computers: { words: 'computersHome', write: computers },
  models: { words: 'aiModels', write: models },
  modelProfiles: { words: 'aiModels', write: modelProfiles },
  modelPlan: { words: 'aiModels', write: modelPlan },
  numbers: { words: 'sms', write: t => ({ passages: [passage(t, 'howItWorks', 'help.numbers')] }) },
  callsOnly: { words: 'sms', write: t => ({ passages: [passage(t, 'howItWorks', 'help.callsOnly')] }) },
  numberApplication: { words: 'sms', write: t => ({ passages: [passage(t, 'howItWorks', 'help.wizard')] }) },
  teamNumber: { words: 'sms', write: t => ({ passages: [passage(t, 'howItWorks', 'help.team')] }) },
  personalNumber: { words: 'sms', write: t => ({ passages: [passage(t, 'howItWorks', 'help.personal')] }) },
  emailAddresses: { words: 'settingsConnections', write: t => ({
    passages: [passage(t, 'emailAddresses.helpTitle', 'emailAddresses.help')] }) },
  personalEmail: { words: 'settingsConnections', write: t => ({
    passages: [passage(t, 'emailAddresses.helpTitle', 'emailAddresses.personalHelp')] }) },
  platformSkills: { words: 'platformSkills', write: platformSkills },
  clients: { words: 'comms', write: clients },
  websiteChat: { words: 'websiteChat', write: websiteChat },
  calendar: { words: 'teamCalendar', write: calendar },
  newsletters: { words: 'commsNewsletter', write: newsletters },
  signupForms: { words: 'commsNewsletter', write: signupForms },
  newsletterBuilder: { words: 'commsNewsletter', write: t => ({
    passages: [passage(t, 'builder.help.title', 'builder.help.body')], guide: `${GUIDES}newsletters` }) },
  outreach: { words: 'commsOutreach', write: outreach },
  tables: { words: 'tables', write: t => ({
    passages: titled(t, 'help', 'whatIs', 'spreadsheets', 'who', 'agents', 'kept') }) },
  /** Getting access: the welcome page and the list of projects. */
  deepTest: { words: 'deepTest', write: t => ({ passages: titled(t, 'help', 'does', 'identity', 'signs', 'who') }) },
  securityProject: { words: 'deepTest', write: t => ({
    // A security project's architecture can be reviewed too, and there the same four words mean something else.
    passages: [...titled(t, 'help', 'who'), ...deepTestScales(t), deepTestSeverity(t, 'help.architecture.severity'),
      ...titled(t, 'help', 'progress')] }) },
  securityFinding: { words: 'deepTest', write: securityFinding },
  architectureReview: { words: 'deepTest', write: t => ({
    passages: [...titled(t, 'help.architecture', 'what', 'decide', 'who'), ...deepTestScales(t, 'help.architecture.severity'),
      ...titled(t, 'help', 'progress')] }) },
  mail: { words: 'mailConnections', write: t => ({ passages: [passage(t, 'help.overviewTitle', 'help.overviewBody')] }) },
} as const satisfies Record<PageHelpTopic, { words: string; write(t: HelpText): PageHelp }>

export const isPageHelpTopic = (topic: string): topic is PageHelpTopic => Object.hasOwn(PAGE_HELP, topic)
