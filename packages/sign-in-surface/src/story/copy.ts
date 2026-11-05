// Every word the scripted Nessie window shows, as one typed object. The admin
// sign-in page draws the window with the English default; the public site
// passes its own language through `StoryCopyProvider`. Names of people, email
// addresses, times and figures that are data stay in the scenes.

/** The agents the scenes show; their names are words, so they are translatable. */
export type StoryAgentName = 'assistant' | 'compliance' | 'cto' | 'pm' | 'researcher' | 'sales' | 'tester'

/** The tabs a pane can show, by the id the scenes use. */
export type StoryTab = 'messages' | 'files' | 'agent' | 'triggers' | 'board' | 'docs'

export type StoryChromeCopy = {
  /** The badge beside an agent's name in a message. */
  agentBadge: string
  agentNames: Record<StoryAgentName, string>
  /** The title bar's search field. */
  search: string
  rail: { channels: string; clients: string; projects: string; docs: string; admin: string }
  sidebar: { threads: string; unread: string; starred: string; projects: string }
  tabs: Record<StoryTab, string>
  /** `{{from}}` and `{{to}}` are agent names, `{{what}}` is the work handed over. */
  handoff: string
}

export type StoryWidgetsCopy = {
  agentBrowsing: string
  research: {
    title: string
    /** `{{sources}}` is the number of sources read. */
    done: string
    reading: string
  }
  /** The label before the mailbox in an email card. */
  mailTo: string
  draft: { sent: string; draft: string; approveAndSend: string; approveAndSendAll: string; edit: string }
  /** `{{name}}` is the person who decides. */
  approval: { approved: string; waiting: string; approve: string; askForChanges: string }
  board: {
    /** The board's name, also where a sentence names it. */
    name: string
    /** `{{name}}` is the board, `{{count}}` the tickets on it. */
    summary: string
    columns: { todo: string; progress: string; testing: string; done: string }
    /** A ticket's board and column, as the PM lists it. */
    ticketPill: string
  }
  severity: { high: string; medium: string; low: string }
}

/** The three lines most scenes end with. */
type SceneFrame = {
  composer: string
  sub: string
  toast: string
  toastTitle: string
}

export type StoryCtoCopy = {
  request: string
  /** Earlier conversations in the sidebar. */
  history: string[]
  /** What the agent did, one line per step. */
  work: string[]
  reply: string
  action: string
  toast: string
  toastTitle: string
  composer: string
  status: string
  newConversation: string
  newConversationWith: string
  hint: string
  loadMore: string
}

export type StoryComplianceCopy = SceneFrame & {
  ask: string
  /** The titles of the three pages the agent reads. */
  pageTitles: string[]
  /** One line per reading step. */
  reading: string[]
  status: string
  summary: string
  /** Three findings, most important first: high, medium, low. */
  findings: string[]
  saved: string
}

export type StoryGrantsCopy = SceneFrame & {
  ask: string
  /** Three grants found. */
  found: string[]
  /** Five application subjects. */
  applications: string[]
  ack: string
  researchQuestion: string
  researching: string
  writingStatus: string
  /** Three lines of the writing step. */
  writing: string[]
  day: string
  clock: string
  ready: string
  question: string
  yes: string
  no: string
  trigger: string
}

export type StoryGateCopy = {
  composer: string
  sub: string
  /** Five ticket titles, GATE-1 to GATE-5. */
  tickets: string[]
  plan: {
    ask: string
    researching: string
    researchQuestion: string
    /** Two findings. */
    findings: string[]
    /** What the Researcher hands the PM, after "handed this to". */
    handoff: string
    /** `{{count}}` is the number of tickets written so far. */
    wroteOne: string
    wroteOther: string
    approvalTitle: string
    approvalDetail: string
    toast: string
    toastTitle: string
  }
  build: {
    handoff: string
    testing: string
    /** Four lines the Tester's terminal prints. */
    testLines: string[]
    machine: string
    releaseTitle: string
    releaseDetail: string
    released: string
    toast: string
    toastTitle: string
  }
}

/** The sales scene; `sub` has `{{address}}` for the agent's mailbox. */
export type StorySalesCopy = {
  morning: string
  status: string
  mailSubject: string
  mailSnippet: string
  /** Three lines, one per lookup step. */
  lookups: string[]
  verdict: string
  analysis: {
    fit: string
    fitValue: string
    need: string
    needValue: string
    plan: string
    planValue: string
    next: string
    nextValue: string
  }
  draftSubject: string
  replied: string
  composer: string
  sub: string
  toast: { mail: string; ping: string; pingTitle: string }
}

export type StoryCopy = {
  chrome: StoryChromeCopy
  widgets: StoryWidgetsCopy
  cto: StoryCtoCopy
  compliance: StoryComplianceCopy
  grants: StoryGrantsCopy
  gate: StoryGateCopy
  sales: StorySalesCopy
}
