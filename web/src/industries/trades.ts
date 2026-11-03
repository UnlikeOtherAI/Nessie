import {
  faBoxesStacked,
  faBuildingColumns,
  faCalendarCheck,
  faCalendarDays,
  faCheck,
  faClipboardList,
  faCommentDots,
  faEnvelope,
  faFileInvoice,
  faFileLines,
  faHouse,
  faMagnifyingGlassChart,
  faMobileScreen,
  faPenRuler,
  faShieldHalved,
  faTruck,
  faUserCheck,
} from '@fortawesome/free-solid-svg-icons'
import type { Industry } from './types'

// Trades that win work by being first to notice it: architects and builders
// watching councils and big companies for tenders, estate agents keeping
// every viewing warm, shops keeping every customer told.

export const architects: Industry = {
  id: 'architects',
  label: 'Architecture studios',
  subtitle: 'The councils and big clients you name, watched for the next tender.',
  title: 'An architecture studio with four proposals waiting every morning',
  summary: 'Tell an agent to watch every council and the biggest companies for architectural work, and the bids are drafted before you arrive.',
  intro: [
    'The work an architecture studio wants is published somewhere every day: a council’s procurement portal, a housing association’s tender list, a large company’s press release about a new site. Nobody in a studio of eight has the hours to read them all, so the studio hears about the job when a competitor wins it.',
    'Tell the research agent what to watch — every council in the UK, say, and the 500 biggest companies — and it builds the list itself: it finds each council and its procurement portal, maps them by region and checks them on the schedule you set. It reads the companies’ announcements for anything that will need an architect. When something fits, the agent reads the brief, checks it against your portfolio and drafts the expression of interest. You come in to four proposals, read them, and approve the ones worth bidding for.',
  ],
  lines: [
    {
      id: 'tenders',
      label: 'Tenders',
      icon: faBuildingColumns,
      title: 'Every council portal you asked for, read every night.',
      summary: 'Ask for every council in the country and the agent finds them all, maps each one’s portal, reads them overnight and keeps the ones that fit the studio.',
      stages: [
        { label: 'Watches each council', icon: faBuildingColumns },
        { label: 'Reads the brief', icon: faFileLines },
        { label: 'Checks the fit', icon: faMagnifyingGlassChart },
        { label: 'Drafts the bid', icon: faPenRuler },
        { label: 'On your desk at 8', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'companies',
      label: 'Big clients',
      icon: faMagnifyingGlassChart,
      title: 'When a big company plans a building, you hear first.',
      summary: 'A new headquarters, a factory extension, a chain of shops: the agent reads the announcements and planning applications and drafts the first approach.',
      stages: [
        { label: 'Company announces', icon: faFileLines },
        { label: 'Reads the plans', icon: faMagnifyingGlassChart },
        { label: 'Drafts the approach', icon: faEnvelope },
        { label: 'You approve', icon: faUserCheck, kind: 'approve' },
        { label: 'Meeting booked', icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'bid',
      label: 'The bid',
      icon: faPenRuler,
      title: 'The proposal is drafted from your own past work.',
      summary: 'The agent writes from your portfolio, your fee scales and your documents. Your architects edit the design thinking; the agent handles the forms, the deadlines and the submission.',
      stages: [
        { label: 'You pick the bid', icon: faUserCheck, kind: 'approve' },
        { label: 'Drafts from your docs', icon: faFileLines },
        { label: 'Architects edit', icon: faPenRuler },
        { label: 'Partner approves', icon: faUserCheck, kind: 'approve' },
        { label: 'Submitted on time', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Reads the portals overnight',
      text: 'Every council on the list it built for you, on the schedule you set. What it finds is checked against your portfolio before you see it.',
      demo: {
        kind: 'watch',
        source: 'Council portals · 317 watched',
        query: 'architectural services',
        found: ['Leeds CC · primary school extension', 'Bristol CC · library refurbishment', 'Kent CC · 40-home framework'],
        chip: '4 proposals drafted for 08:00',
      },
    },
    {
      title: 'Has the bids ready for your yes',
      text: 'Each draft waits for a partner. You read it over coffee and approve it, send it back with notes, or drop it.',
      demo: { kind: 'approval', ask: 'Submit the bid: Bristol library refurbishment, £48k fee', chip: 'Approved by Marek · submitted 09:12' },
    },
    {
      title: 'Never misses a deadline',
      text: 'Every live bid is on the board with its deadline. The agent chases the documents it still needs from your team, in the channel.',
      demo: {
        kind: 'repeat',
        when: 'Every morning · 07:30',
        chores: ['Bristol: 6 days left, 2 docs missing', 'Kent framework: questions answered', 'Leeds: submitted, awaiting result'],
        chip: 'Board updated · 2 people pinged',
      },
    },
  ],
  together: {
    title: 'The agents find the work; the architects decide what to chase',
    text: 'Which bids to go for is a conversation between the partners and the agents, in a channel, every morning. The agent brings the shortlist and its reasons; the partners pick. Design thinking stays with the architects; forms, deadlines and chasing go to the agents.',
    points: [
      'A partner approves every bid before it is submitted.',
      'Architects edit the proposal in the same thread the agent drafted it in.',
      'The agent explains why it shortlisted a tender, and learns from what you drop.',
    ],
  },
  suite: ['research', 'browser', 'documents', 'sales', 'crm', 'mailboxes'],
}

export const builders: Industry = {
  id: 'builders',
  label: 'Builders and trades',
  subtitle: 'Tenders found, quotes drafted, clients kept informed.',
  title: 'A building firm that bids on every job it should',
  summary: 'Agents that watch public tenders and private enquiries, draft the quotes from your price book, and keep every client told what is happening on site.',
  intro: [
    'A building firm loses work in two places: the tenders it never saw, and the quotes that went out a week late because the estimator was on site. Then it loses goodwill when the client has to ring to ask why the plasterer did not come.',
    'Tell Nessie’s agents which tender portals and housing associations to watch in the areas you work; read every enquiry that reaches the firm’s inbox, and draft the quote from your own price book. During the job they turn the site manager’s message in the channel into the update the client gets by text, and order the materials before the lorry has to wait.',
  ],
  lines: [
    {
      id: 'tenders',
      label: 'Tenders',
      icon: faBuildingColumns,
      title: 'Every public job in your area, found the day it is posted.',
      summary: 'Councils, housing associations and schools publish their work. The agent reads it all and keeps the jobs your firm can do.',
      stages: [
        { label: 'Watches the portals', icon: faBuildingColumns },
        { label: 'Reads the job', icon: faFileLines },
        { label: 'Checks capacity', icon: faCalendarDays },
        { label: 'Drafts the bid', icon: faClipboardList },
        { label: 'You decide', icon: faUserCheck, kind: 'approve' },
      ],
    },
    {
      id: 'quotes',
      label: 'Quotes',
      icon: faFileInvoice,
      title: 'The quote is drafted from your price book the same day.',
      summary: 'A homeowner emails about an extension. The agent asks the questions you always ask, drafts the quote from your rates, and your estimator checks it.',
      stages: [
        { label: 'Enquiry arrives', icon: faEnvelope },
        { label: 'Asks your questions', icon: faCommentDots },
        { label: 'Drafts from price book', icon: faFileInvoice },
        { label: 'Estimator approves', icon: faUserCheck, kind: 'approve' },
        { label: 'Quote sent', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'site',
      label: 'On site',
      icon: faTruck,
      title: 'The client hears before they have to ask.',
      summary: 'The site manager posts “plasterer moved to Thursday” in the job channel. The agent tells the client by text and reorders the delivery.',
      stages: [
        { label: 'Site manager posts', icon: faCommentDots },
        { label: 'Tells the client', icon: faMobileScreen },
        { label: 'Moves the delivery', icon: faTruck },
        { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
        { label: 'Nobody chases', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Finds the tenders you can win',
      text: 'The agent reads every portal in your area and drops what you cannot do: too far, too big, wrong trade.',
      demo: {
        kind: 'watch',
        source: 'Tenders · within 40 miles',
        query: 'building works',
        found: ['Housing assoc. · 12 kitchen refits', 'Parish council · hall roof', 'Academy trust · classroom block'],
        chip: '3 fit · bids drafted for the boss',
      },
    },
    {
      title: 'Keeps the client in the loop',
      text: 'One line from the site manager becomes one text to the client, in the firm’s voice, with the new date.',
      demo: {
        kind: 'channel',
        channel: 'job-17-oakfield',
        members: '4 people · 1 agent',
        person: 'Gary Holt',
        agent: 'Office',
        ask: 'plasterer is Thursday now, not Tuesday — tell the client?',
        reply: 'Told Mrs Patel by text. She’s fine with Thursday. Plasterboard delivery moved to Wednesday.',
        chip: 'Client told · delivery moved',
      },
    },
    {
      title: 'Orders before the lorry waits',
      text: 'Signed in to your merchant account, it sees what the next stage needs and asks you before it places the order.',
      demo: {
        kind: 'stock',
        system: 'Merchant · Oakfield job',
        items: [{ label: 'Plasterboard', level: 0.6 }, { label: 'Insulation', level: 0.8 }, { label: 'Fixings', level: 0.9 }],
        ask: 'Plasterboard will run out before Thursday — order 40 sheets for Wednesday?',
        chip: 'Order approved by Gary · Wednesday 07:00',
      },
    },
  ],
  together: {
    title: 'The site runs the job; the agents run the paperwork',
    text: 'The site manager, the estimator and the agents share one channel per job. A quote goes out only when the estimator approves it; a bid only when the boss says so. The agent learns your rates and your rules once and keeps them.',
    points: [
      'The estimator approves every quote; the boss approves every bid.',
      'Client updates come from what the site manager actually posted.',
      'Materials are ordered with a person’s yes, from your own merchant account.',
    ],
  },
  suite: ['research', 'browser', 'phone', 'crm', 'documents', 'mailboxes'],
}

export const estateAgents: Industry = {
  id: 'estate-agents',
  label: 'Estate and letting agents',
  subtitle: 'Viewings booked, buyers followed up, landlords kept told.',
  title: 'An estate agency where no viewing is forgotten',
  summary: 'Agents that answer every portal enquiry, book the viewings, follow up every buyer and keep landlords and vendors informed without a negotiator lifting the phone.',
  intro: [
    'An estate agency’s day is enquiries: the portal sends forty, the phone rings, each one wants a viewing, and every viewing wants a follow-up. The negotiators who should be closing sales spend the afternoon rearranging Thursday.',
    'Nessie’s agents answer each enquiry from the listing and your notes, book the viewing into the calendar, send the reminder, and follow up afterwards with the question you would have asked. The vendor gets the weekly update without anyone writing it. Your negotiators talk to the buyers who are ready.',
  ],
  lines: [
    {
      id: 'enquiries',
      label: 'Enquiries',
      icon: faEnvelope,
      title: 'Forty portal enquiries answered before the office opens.',
      summary: 'Each one gets an answer from the listing and a choice of viewing slots. The ones that book are in the calendar by nine.',
      stages: [
        { label: 'Portal enquiry', icon: faEnvelope },
        { label: 'Reads the listing', icon: faHouse },
        { label: 'Offers viewing slots', icon: faCalendarDays },
        { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
        { label: 'Viewing booked', icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'followup',
      label: 'Follow-up',
      icon: faCommentDots,
      title: 'Every viewing gets a follow-up the next morning.',
      summary: 'The agent asks what they thought, logs the answer on the buyer’s record, and tells the negotiator which buyers are warm.',
      stages: [
        { label: 'Viewing happens', icon: faHouse },
        { label: 'Asks next morning', icon: faMobileScreen },
        { label: 'Logs the answer', icon: faClipboardList },
        { label: 'Warm ones to you', icon: faUserCheck, kind: 'approve' },
        { label: 'Offer made', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'vendors',
      label: 'Vendors',
      icon: faFileLines,
      title: 'The vendor’s Friday update writes itself.',
      summary: 'Viewings, feedback, portal views: the agent drafts the weekly email to each vendor from what happened. The negotiator approves it in one tap.',
      stages: [
        { label: 'Friday 16:00', icon: faCalendarDays },
        { label: 'Gathers the week', icon: faClipboardList },
        { label: 'Drafts per vendor', icon: faEnvelope },
        { label: 'You approve', icon: faUserCheck, kind: 'approve' },
        { label: 'Vendors updated', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Books the viewing from the enquiry',
      text: 'The buyer writes through the portal at 23:40. The agent answers from the listing and offers the slots your negotiators keep open.',
      demo: {
        kind: 'booking',
        from: 'Amira Haddad',
        ask: 'Is 14 Elm Road still available? Could we view this week?',
        slots: ['Wed 17:30', 'Thu 12:00', 'Thu 18:00', 'Sat 10:30'],
        chip: 'Booked Thu 18:00 · reminder set',
      },
    },
    {
      title: 'Follows up the morning after',
      text: 'A text the next morning, in the agency’s voice. The answer lands on the buyer’s record and the negotiator sees who is warm.',
      demo: {
        kind: 'mail',
        to: 'sales@hartleyhomes.example',
        from: 'Amira Haddad',
        ask: 'We loved it. Would they take £5k under asking?',
        working: 'Logging the feedback and checking the vendor’s notes…',
        checked: 'Buyer marked warm · negotiator pinged',
        agent: 'Hartley',
        subject: '14 Elm Road',
        reply: 'Great to hear. Jo will call you today about an offer.',
        chip: 'Handed to Jo with the full thread',
      },
    },
    {
      title: 'Writes the vendor update',
      text: 'Every Friday, each vendor hears what happened: viewings, feedback and portal interest, drafted for the negotiator to approve.',
      demo: {
        kind: 'repeat',
        when: 'Every Friday · 16:00',
        chores: ['14 Elm Road: 3 viewings, 1 warm', '7 Mill Lane: price review suggested', 'Flat 2, The Maltings: offer pending'],
        chip: '18 vendor updates ready to approve',
      },
    },
  ],
  together: {
    title: 'Negotiators close; the agents keep the diary',
    text: 'The team and the agents share one channel per property. The agent books, reminds and follows up; the negotiator makes the call when a buyer is ready. Offers, price changes and anything a vendor would mind go out only when a person says so.',
    points: [
      'A negotiator approves every vendor update and every price conversation.',
      'A warm buyer is handed to a person with the whole history.',
      'Landlords and vendors can always ask for a person, and get one.',
    ],
  },
  suite: ['crm', 'phone', 'support', 'browser', 'mailboxes', 'employees'],
}

export const shops: Industry = {
  id: 'shops',
  label: 'Shops and online stores',
  subtitle: 'Stock updates to regulars, support from your own docs, campaigns.',
  title: 'A shop whose regulars always know what is in',
  summary: 'Agents that tell your regular customers what just came in by WhatsApp or text, answer support from your own documents, and run the campaigns your team approves.',
  intro: [
    'A shop’s best customers are the ones who already buy. They want to know when the new season lands, when their size is back, when the thing they asked about is in. Telling them takes a person a day a week, so it does not happen.',
    'Nessie’s agents are signed in to your stock system and your CRM. When the delivery lands, they tell the customers who asked, by WhatsApp, text or email, in the customer’s language. They answer “where is my order” from the order system, run the monthly campaign your team approves, and reply to comments on your social posts in your voice.',
  ],
  lines: [
    {
      id: 'stock',
      label: 'New stock',
      icon: faBoxesStacked,
      title: 'The delivery lands and the right customers hear.',
      summary: 'Forty people asked about the winter coat. When it is on the shelf, forty messages go out, each in that customer’s language, each one approved by you first.',
      stages: [
        { label: 'Delivery booked in', icon: faTruck },
        { label: 'Finds who asked', icon: faMagnifyingGlassChart },
        { label: 'Drafts the message', icon: faMobileScreen },
        { label: 'You approve', icon: faUserCheck, kind: 'approve' },
        { label: 'Customers told', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'support',
      label: 'Support',
      icon: faCommentDots,
      title: '“Where is my order?” answered from the order itself.',
      summary: 'The agent reads the order, the courier’s tracking and your returns policy, and answers. A refund waits for a person.',
      stages: [
        { label: 'Customer writes', icon: faEnvelope },
        { label: 'Reads the order', icon: faBoxesStacked },
        { label: 'Checks your policy', icon: faFileLines },
        { label: 'Within your rules', icon: faShieldHalved, kind: 'rule' },
        { label: 'Answered', icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'campaign',
      label: 'Campaigns',
      icon: faEnvelope,
      title: 'The monthly campaign is drafted, not dreaded.',
      summary: 'The agent drafts the email and the posts from what is new and what sold. Your team edits and approves; it sends and reports.',
      stages: [
        { label: 'Month starts', icon: faCalendarDays },
        { label: 'Drafts email and posts', icon: faFileLines },
        { label: 'Team edits', icon: faCommentDots },
        { label: 'You approve', icon: faUserCheck, kind: 'approve' },
        { label: 'Sent and measured', icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    {
      title: 'Tells regulars what is in',
      text: 'One message about the delivery, sent to the customers who wanted it, each in their own language, on the channel they prefer.',
      demo: {
        kind: 'broadcast',
        channel: 'WhatsApp · 40 customers who asked',
        message: 'The wool coat is back in all sizes. Want us to hold one for you?',
        languages: ['English', 'Polish', 'Portuguese'],
        chip: '40 sent · 12 held · 9 sold',
      },
    },
    {
      title: 'Answers support from the order',
      text: 'It reads the order and the tracking and tells the customer what it sees. A refund is drafted and waits for your yes.',
      demo: { kind: 'approval', ask: 'Refund €64.00 to order #2210 (returned, received)', chip: 'Approved by Nina · refund sent' },
    },
    {
      title: 'Keeps the social account alive',
      text: 'It posts what you approved and answers the comments underneath, the way you taught it.',
      demo: {
        kind: 'social',
        network: 'Facebook · Harbour Outfitters',
        post: 'The wool coats are back. All sizes, in store and online.',
        person: 'Ola Nowak',
        comment: 'Do you have it in green in a 12?',
        reply: 'We do — two left in green, size 12. Want me to hold one for you until Saturday?',
        chip: 'Replied in 4 minutes · one held',
      },
    },
  ],
  together: {
    title: 'The shop floor and the agents share the counter',
    text: 'Staff and agents talk in the same channels. A customer’s question that needs a person gets one; a message to forty customers goes out only after somebody on the team approves it. Prices, refunds and campaigns stay with people.',
    points: [
      'Every broadcast to customers is approved by a person first.',
      'Refunds and price changes wait for your yes.',
      'A customer who asks for a person is handed over, with the thread.',
    ],
  },
  suite: ['phone', 'newsletter', 'social', 'browser', 'support', 'crm'],
}
