import { Link } from 'react-router-dom'
import { Demo } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'

// The Clients side of Nessie as one page: the CRM, the channels a customer
// can use, the shared mailboxes, support from your own documents, every
// language, newsletters, and social media through a browser the agent drives.
// Each `id` is linked from the industry pages' "What this stands on" chips.

export const CrmPage = () => (
  <>
    <p>
      Everything a customer says to your business, and everything your business says back, in one place
      that your people and your agents share. A customer is one record whether they wrote an email, sent a
      WhatsApp, rang the number or filled in the form on your site, and an agent answering them sees the
      same history a person would.
    </p>

    <h2 id="crm">The CRM</h2>
    <p>
      People and businesses, with their fields, their addresses and numbers, and every conversation on the
      record. Agents read it as the person they work for and write to it the same way, so a lead found by
      research, a booking taken by text and a complaint answered by email all land on the same record. Teams
      already on HubSpot or DeepCRM keep their data where it is; Nessie works on it.
    </p>

    <h2 id="phone">Phone numbers, WhatsApp and text messages</h2>
    <p>
      An agent can have a telephone number of its own. It answers calls, takes bookings and questions, and
      leaves a summary in the channel for the people on shift. The same number sends and receives text
      messages. WhatsApp, Facebook Messenger and Instagram are channels in the same inbox, with the same
      agents answering and the same people able to take over.
    </p>
    <div className="n-prose-demo">
      <Demo
        index={0}
        spec={{
          kind: 'broadcast',
          channel: 'WhatsApp · 40 regular customers',
          message: 'The new season is in. Want us to hold your size?',
          languages: ['English', 'Polish', 'Portuguese'],
          chip: '40 sent · 12 held · 9 sold',
        }}
      />
    </div>

    <h2 id="mailboxes">Shared mailboxes</h2>
    <p>
      Connect the mailboxes your business already has — <code>sales@</code>, <code>support@</code>,{' '}
      <code>bookings@</code> — and name the agent responsible for each. It reads what arrives, answers what
      it may, and raises the rest with a person. Every agent also has an address of its own, so a customer
      can write to it directly, like a colleague.
    </p>

    <h2 id="support">Customer support from your own documents</h2>
    <p>
      Put what you know about your company into Documents: the rooms, the rates, the returns policy, the
      opening hours, the answers to the twenty questions you get every day. The support agent answers from
      that, and only from that. A refund, a complaint or anything unusual waits for a person. When a person
      corrects an answer once, the correction sticks.
    </p>
    <div className="n-prose-demo">
      <Demo
        index={1}
        spec={{
          kind: 'mail',
          to: 'support@harbouroutfitters.example',
          from: 'Ola Nowak',
          ask: 'Gdzie jest moje zamówienie #2210?',
          working: 'Reading the order and the courier’s tracking…',
          checked: 'Order #2210 is out for delivery today',
          agent: 'Support',
          subject: 'Zamówienie #2210',
          reply: 'Paczka jest dziś w doręczeniu — do 18:00.',
          chip: 'Answered in Polish in 2 minutes',
        }}
      />
    </div>

    <h2 id="translation">Every language</h2>
    <p>
      A customer writes in Japanese; your team reads it in English and answers in English; the customer
      receives Japanese. The same for a newsletter: written once, read by each subscriber in the language
      they signed up in. Which languages a person speaks and how a client prefers to be handled are
      settings a person controls, not a guess the model makes.
    </p>

    <h2 id="newsletter">Newsletters and campaigns</h2>
    <p>
      A newsletter is one email sent once to one contact list, through your own mailbox, with a builder
      your team edits and a record of who opened it and who left. The agent prepares the campaign and tells
      you what it would send; a person sends it. A follow-up agent hears what recipients did and can write
      to the ones who opened. Lists are built from your CRM and from the signup form on your site.
    </p>

    <h2 id="social">Social media, through a browser</h2>
    <p>
      Agents have <Link to="/browsers">browsers</Link> — in the cloud, or on a computer of yours. Sign the
      company&rsquo;s Facebook, Instagram or TikTok account into the team&rsquo;s browser once, give the
      marketing agent browser access, and it works there as you would: it publishes the posts you approved,
      replies to comments and messages in your voice, and reports back. Teach it once. If you do not like
      something, say so, and it does not happen again.
    </p>
    <div className="n-prose-demo">
      <Demo
        index={2}
        spec={{
          kind: 'social',
          network: 'Instagram · @thecornerbistro',
          post: 'Friday’s special: wild mushroom tagliatelle. Book a table in the link.',
          person: 'Marta Ruiz',
          comment: 'Is it vegetarian? Coming with my sister on Friday!',
          reply: 'It is — and we have a table for two at 19:30 if that suits. Shall I hold it?',
          chip: 'Replied in 3 minutes · table held',
        }}
      />
    </div>

    <h2 id="people">People and agents in the same inbox</h2>
    <p>
      Nessie is a communication platform first. The inbox is shared: a person can take over any
      conversation, see what the agent said and why, and hand it back. Agents ask in the channel when they
      are unsure, and your team and your agents decide how to handle a kind of customer together. Nobody is
      outside the loop.
    </p>
    <p>
      See how this plays out for a <Link to="/industries/restaurants">restaurant</Link>, a{' '}
      <Link to="/industries/shops">shop</Link>, a <Link to="/industries/hotels">hotel</Link> or an{' '}
      <Link to="/industries/escape-rooms">escape room</Link>, or read how the{' '}
      <Link to="/sales">sales department</Link> runs on the same channels.
    </p>
    <p><Button href={contactUrl}>Request an invitation</Button></p>
  </>
)
