import {
  faBuildingColumns,
  faCalendarCheck,
  faCalendarDays,
  faCheck,
  faClipboardList,
  faCommentDots,
  faEnvelope,
  faFileInvoice,
  faFileLines,
  faHandHoldingHeart,
  faMagnifyingGlassChart,
  faMobileScreen,
  faPhone,
  faShieldHalved,
  faUserCheck,
  faUserPlus,
} from '@fortawesome/free-solid-svg-icons'
import type { Industry } from './types'

// Businesses that run on appointments, documents and people: a clinic's
// diary, an accountant's deadlines, a recruiter's candidates, a charity's
// grants and donors.

export const clinics: Industry = {
  id: 'clinics',
  label: 'Clinics, salons and studios',
  subtitle: 'The diary full, reminders sent, no-shows refilled.',
  title: 'A diary that fills itself and stays full',
  summary: 'Agents that book appointments from any channel, send the reminders, refill a cancelled slot from the waiting list and answer the questions you get every day.',
  intro: [
    'Anyone who runs on appointments knows the cost of a quiet phone: the booking that went to the salon down the road because nobody picked up, the slot that stayed empty because the cancellation came at eight in the morning.',
    'Nessie’s agents answer the phone, the website chat, WhatsApp and email. They book into your diary, send the reminder two days before, and when someone cancels they offer the slot to the waiting list before the receptionist has her coat off. The questions you answer twenty times a day are answered from your own notes.',
  ],
  lines: [
    {
      id: 'booking',
      label: 'Bookings',
      icon: faCalendarCheck,
      title: 'Booked on whichever channel they used.',
      summary: 'A text, a call, a message on Instagram: the agent reads the diary, offers the slots and confirms the one they choose.',
      stages: [
        { label: 'Client writes or calls', icon: faPhone },
        { label: 'Reads the diary', icon: faCalendarDays },
        { label: 'Offers free slots', icon: faClipboardList },
        { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
        { label: 'Booked and reminded', icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'cancellation',
      label: 'Cancellations',
      icon: faMobileScreen,
      title: 'A cancelled slot is refilled before it costs you.',
      summary: 'The 10:00 cancels at 08:10. By 08:20 the agent has offered it to the three people waiting, and the first to say yes has it.',
      stages: [
        { label: 'Cancellation at 08:10', icon: faMobileScreen },
        { label: 'Reads the waiting list', icon: faClipboardList },
        { label: 'Offers the slot', icon: faEnvelope },
        { label: 'First yes wins', icon: faCheck },
        { label: 'Diary full again', icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'questions',
      label: 'Questions',
      icon: faCommentDots,
      title: 'The twenty daily questions, answered from your notes.',
      summary: 'Parking, prices, what to bring, how long it takes: the agent answers from what you wrote once. Anything medical or unusual goes to a person.',
      stages: [
        { label: 'Question arrives', icon: faCommentDots },
        { label: 'Checks your notes', icon: faFileLines },
        { label: 'Answers plainly', icon: faEnvelope },
        { label: 'Unusual → a person', icon: faUserCheck, kind: 'approve' },
        { label: 'Answered', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Books from a text',
      text: 'The client texts the studio’s number. The agent reads the diary and offers the free slots; the booking and the reminder are set in one go.',
      demo: {
        kind: 'booking',
        from: 'Sofia Rossi',
        ask: 'Any chance of a cut and colour on Thursday afternoon?',
        slots: ['Thu 13:00', 'Thu 14:30', 'Thu 16:00', 'Fri 10:00'],
        chip: 'Booked Thu 16:00 with Leah · reminder Tue',
      },
    },
    {
      title: 'Refills a cancellation',
      text: 'The slot is offered to the waiting list the minute it opens, each person messaged in their own language.',
      demo: {
        kind: 'broadcast',
        channel: 'Text · waiting list, 3 people',
        message: 'A 10:00 slot has just opened today. First to reply gets it.',
        languages: ['English', 'Romanian', 'Spanish'],
        chip: 'Filled in 6 minutes',
      },
    },
    {
      title: 'Sends the reminders every day',
      text: 'Two days before, every appointment gets a reminder. Replies that need a change are rebooked; the rest are confirmed on the diary.',
      demo: {
        kind: 'repeat',
        when: 'Every day · 09:00',
        chores: ['Remind Thursday’s 14 clients', 'Rebook 2 who replied', 'Confirm the rest on the diary'],
        chip: 'Done · 1 no-show risk flagged',
      },
    },
  ],
  together: {
    title: 'Your front desk, with the busywork taken off it',
    text: 'The receptionist and the agents work in the same channel. The agent books and reminds; the receptionist handles the client who wants to talk, and tells the agent once when something should be done differently. Anything medical, personal or unusual is for a person.',
    points: [
      'Prices and cancellation fees change only when you say so.',
      'Anything medical or personal is handed to a person, every time.',
      'Staff see every booking the agent made, in the diary and in the channel.',
    ],
  },
  suite: ['phone', 'support', 'browser', 'crm', 'translation', 'employees'],
}

export const accountants: Industry = {
  id: 'accountants',
  label: 'Accountants and advisers',
  subtitle: 'Documents chased, deadlines kept, clients onboarded.',
  title: 'A practice where every deadline is chased before it is late',
  summary: 'Agents that chase clients for the documents you are waiting on, keep every filing deadline on the board, onboard a new client, and answer the questions clients ask every quarter.',
  intro: [
    'A practice’s time disappears into chasing: the bank statements that have not come, the receipts a client keeps forgetting, the VAT return that is due in nine days and still has no numbers. The partner who should be advising is sending reminder emails.',
    'Nessie’s agents know every client’s deadlines and what is missing for each. They chase politely, in your tone, on the channel the client answers, and tell you which clients are still behind. A new client is onboarded by the agent: the engagement letter, the questionnaire, the access to the accounting system. Your people do the advising.',
  ],
  lines: [
    {
      id: 'chase',
      label: 'Chasing',
      icon: faEnvelope,
      title: 'The missing documents are chased every week, in your tone.',
      summary: 'The agent knows what is missing for each client and asks for it. When it arrives, it files it and ticks the list. You see who is still behind.',
      stages: [
        { label: 'Monday check', icon: faCalendarDays },
        { label: 'Finds what is missing', icon: faClipboardList },
        { label: 'Chases each client', icon: faEnvelope },
        { label: 'Files what arrives', icon: faFileLines },
        { label: 'You see who is behind', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'deadlines',
      label: 'Deadlines',
      icon: faFileInvoice,
      title: 'Every filing is on the board with its date.',
      summary: 'VAT, year ends, confirmation statements: the agent keeps them on the board, moves them as work is done, and warns you two weeks out.',
      stages: [
        { label: 'Deadline set', icon: faFileInvoice },
        { label: 'Tracks the work', icon: faClipboardList },
        { label: 'Warns two weeks out', icon: faCommentDots },
        { label: 'Partner reviews', icon: faUserCheck, kind: 'approve' },
        { label: 'Filed', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'onboarding',
      label: 'New clients',
      icon: faUserPlus,
      title: 'A new client is set up before the first meeting.',
      summary: 'Engagement letter sent, questionnaire answered, access to the accounting system requested: the agent does the setup and tells you what it learned.',
      stages: [
        { label: 'Client signs up', icon: faUserPlus },
        { label: 'Sends the letter', icon: faEnvelope },
        { label: 'Collects the answers', icon: faClipboardList },
        { label: 'Partner confirms', icon: faUserCheck, kind: 'approve' },
        { label: 'Ready to advise', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Chases what is missing',
      text: 'Each Monday the agent writes to the clients still owing documents, in your tone, and reports who is behind.',
      demo: {
        kind: 'repeat',
        when: 'Every Monday · 08:00',
        chores: ['Chase 9 clients for statements', 'File 4 that arrived', 'Report who is still behind'],
        chip: '3 clients still behind · partner told',
      },
    },
    {
      title: 'Answers the quarterly questions',
      text: '“Can I claim this?” “When is VAT due?” The agent answers from your own guidance; anything that is advice waits for an accountant.',
      demo: {
        kind: 'mail',
        to: 'hello@ashdownaccounts.example',
        from: 'Tom Barker',
        ask: 'When is our VAT return due and what do you still need from me?',
        working: 'Checking Tom’s deadlines and the document list…',
        checked: 'Due 7 Feb · 2 bank statements missing',
        agent: 'Ashdown',
        subject: 'VAT return',
        reply: 'Due 7 February. We still need October and November statements.',
        chip: 'Answered in 1 minute · nothing advised',
      },
    },
    {
      title: 'Keeps the board true',
      text: 'Every deadline is a ticket. The agent moves it as the work happens and asks the partner to review before filing.',
      demo: { kind: 'approval', ask: 'File the VAT return for Barker Ltd · £4,120 due', chip: 'Reviewed and filed by Priya' },
    },
  ],
  together: {
    title: 'The agents chase; the accountants advise',
    text: 'The practice and its agents share a channel per client. The agent does the chasing, filing and setup; a partner reviews every filing and gives every piece of advice. The agent never advises, and when it is unsure it asks in the channel.',
    points: [
      'A partner reviews every filing before it goes.',
      'Advice comes from a person; the agent only answers facts from your guidance.',
      'Clients can always reach their accountant, not just the agent.',
    ],
  },
  suite: ['mailboxes', 'documents', 'browser', 'crm', 'support', 'employees'],
}

export const recruiters: Industry = {
  id: 'recruiters',
  label: 'Recruitment agencies',
  subtitle: 'Candidates sourced, screened and scheduled; clients kept warm.',
  title: 'A recruitment desk that sources while you place',
  summary: 'Agents that find candidates, run the first screen, book the interviews and keep every client and candidate followed up, so consultants spend their day placing.',
  intro: [
    'A consultant’s billable hour is the one spent with a candidate who is right for a role, or with a client who is about to hire. The rest of the day is sourcing, first screens, diary tennis and the follow-up that did not happen.',
    'Nessie’s agents search the job boards and your own database for each role, send the first message, run the screening questions your consultant wrote, and book the interview into both diaries. Every candidate and client gets the follow-up on time. The consultant sees a shortlist, not a pile.',
  ],
  lines: [
    {
      id: 'sourcing',
      label: 'Sourcing',
      icon: faMagnifyingGlassChart,
      title: 'A shortlist for every role by the morning.',
      summary: 'The agent searches the boards and your database overnight, scores each candidate against the brief, and the consultant starts the day with ten names.',
      stages: [
        { label: 'Role opened', icon: faFileLines },
        { label: 'Searches overnight', icon: faMagnifyingGlassChart },
        { label: 'Scores the fit', icon: faClipboardList },
        { label: 'Consultant picks', icon: faUserCheck, kind: 'approve' },
        { label: 'Shortlist of 10', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'screening',
      label: 'Screening',
      icon: faCommentDots,
      title: 'The first screen runs itself, with your questions.',
      summary: 'The agent writes to each candidate, asks the consultant’s questions, and records the answers on the record. Salary, notice period, right to work: done before the call.',
      stages: [
        { label: 'Writes to candidate', icon: faEnvelope },
        { label: 'Asks your questions', icon: faCommentDots },
        { label: 'Records the answers', icon: faClipboardList },
        { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
        { label: 'Ready for a call', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'interviews',
      label: 'Interviews',
      icon: faCalendarCheck,
      title: 'Interviews booked without the diary tennis.',
      summary: 'The agent finds a time that suits client and candidate, sends the invitations and the prep notes, and chases the feedback afterwards.',
      stages: [
        { label: 'Client says yes', icon: faUserCheck, kind: 'approve' },
        { label: 'Finds a slot', icon: faCalendarDays },
        { label: 'Sends invitations', icon: faEnvelope },
        { label: 'Chases feedback', icon: faCommentDots },
        { label: 'Offer stage', icon: faCalendarCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Sources overnight',
      text: 'The boards and your own database, read every night for every open role. What fits is scored and waiting in the morning.',
      demo: {
        kind: 'watch',
        source: 'Boards + database · 6 open roles',
        query: 'Senior QS, Manchester',
        found: ['J. Okafor · QS, 7 yrs, notice 4 wks', 'M. Lindqvist · senior QS, contract', 'A. Byrne · QS, moving to Manchester'],
        chip: '10 on the shortlist for Dan',
      },
    },
    {
      title: 'Runs the first screen',
      text: 'Your questions, asked by the agent, answered on the candidate’s record before the consultant picks up the phone.',
      demo: {
        kind: 'handoff',
        agents: ['Sources', 'Screens', 'Books'],
        chip: 'Screened and booked · one thread per candidate',
      },
    },
    {
      title: 'Books the interview',
      text: 'The agent finds the slot both sides can do and sends the invitations, the address and the prep notes.',
      demo: {
        kind: 'booking',
        from: 'Hiring manager, Fairbank',
        ask: 'Can we see J. Okafor this week?',
        slots: ['Tue 10:00', 'Wed 14:00', 'Thu 11:00', 'Fri 09:30'],
        chip: 'Booked Thu 11:00 · both sides invited',
      },
    },
  ],
  together: {
    title: 'Consultants place; the agents keep the pipeline moving',
    text: 'The desk and the agents share a channel per role. The agent brings the shortlist and its reasons; the consultant picks who to call and tells the agent what to look for next time. Offers, rates and anything a client would mind are made by people.',
    points: [
      'A consultant approves every shortlist and every client message.',
      'The agent learns the desk’s rules once and keeps them.',
      'Candidates and clients can always reach the consultant, not only the agent.',
    ],
  },
  suite: ['research', 'browser', 'crm', 'phone', 'mailboxes', 'documents'],
}

export const charities: Industry = {
  id: 'charities',
  label: 'Charities and non-profits',
  subtitle: 'Grants found and drafted, donors thanked, volunteers organised.',
  title: 'A charity with five grant applications ready by morning',
  summary: 'Agents that find every grant you are eligible for, draft the application from your own documents, thank every donor and keep volunteers informed.',
  intro: [
    'A small charity has one person doing fundraising, communications and the volunteer rota, usually at the same time. Grants go unapplied for because nobody saw them; donors are thanked late; volunteers find out about Saturday on Friday night.',
    'Nessie’s agents research the grants you are eligible for, overnight, and draft the applications from your own annual report, policies and past bids. Five are ready for your approval in the morning, and the agent offers to look again every two weeks. Every donation gets a thank-you in your voice, and the volunteers hear about Saturday on Monday.',
  ],
  lines: [
    {
      id: 'grants',
      label: 'Grants',
      icon: faBuildingColumns,
      title: 'Every grant you qualify for, found and drafted.',
      summary: 'Foundations, councils, lottery funds: the agent reads the criteria against what you do and drafts the ones that fit, from your own documents.',
      stages: [
        { label: 'Searches overnight', icon: faMagnifyingGlassChart },
        { label: 'Checks eligibility', icon: faClipboardList },
        { label: 'Drafts from your docs', icon: faFileLines },
        { label: 'You approve', icon: faUserCheck, kind: 'approve' },
        { label: 'Submitted', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'donors',
      label: 'Donors',
      icon: faHandHoldingHeart,
      title: 'Every donor thanked the same day.',
      summary: 'A donation lands; the agent writes the thank-you the way your director would, adds the donor to the right list and notes what they care about.',
      stages: [
        { label: 'Donation arrives', icon: faHandHoldingHeart },
        { label: 'Drafts the thank-you', icon: faEnvelope },
        { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
        { label: 'Adds to the CRM', icon: faClipboardList },
        { label: 'Thanked', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'volunteers',
      label: 'Volunteers',
      icon: faMobileScreen,
      title: 'Saturday is organised on Monday.',
      summary: 'The agent asks who can make it, fills the rota, sends the details by WhatsApp in each volunteer’s language, and tells the coordinator who is short.',
      stages: [
        { label: 'Event on the board', icon: faCalendarDays },
        { label: 'Asks who can come', icon: faMobileScreen },
        { label: 'Fills the rota', icon: faClipboardList },
        { label: 'Coordinator checks', icon: faUserCheck, kind: 'approve' },
        { label: 'Everyone briefed', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Finds the grants overnight',
      text: 'Ask once. It searches, checks the criteria against your charity and comes back with the ones you can win.',
      demo: {
        kind: 'watch',
        source: 'Grant funders · UK',
        query: 'youth sport, under £25k',
        found: ['Sport England · small grants, 3 wks', 'Community Fund · awards for all', 'County foundation · youth programme'],
        chip: '5 applications drafted for approval',
      },
    },
    {
      title: 'Waits for your approval to submit',
      text: 'Each application is drafted from your own documents and waits for the person responsible to read it and press Approve.',
      demo: { kind: 'approval', ask: 'Submit Sport England small grant · £9,800', chip: 'Approved by Hana · submitted' },
    },
    {
      title: 'Briefs the volunteers',
      text: 'One message about Saturday reaches every volunteer on the rota, in their own language, on WhatsApp.',
      demo: {
        kind: 'broadcast',
        channel: 'WhatsApp · Saturday’s 18 volunteers',
        message: 'Saturday: meet at the pavilion at 09:00. Hi-vis and gloves provided; bring water.',
        languages: ['English', 'Urdu', 'Polish'],
        chip: '18 sent · 16 confirmed · 2 chased',
      },
    },
  ],
  together: {
    title: 'The agents do the searching; your people decide what to ask for',
    text: 'The director, the fundraiser and the agents work in the same channels. The agent brings the grants and the drafts; the people decide which to submit and what the charity will promise. Donor relationships stay with people; the agent makes sure none is forgotten.',
    points: [
      'A person approves every application and every donor message.',
      'The agent explains why a grant fits, and learns from what you decline.',
      'Volunteers and donors can always reach a person.',
    ],
  },
  suite: ['research', 'browser', 'documents', 'newsletter', 'crm', 'phone'],
}
