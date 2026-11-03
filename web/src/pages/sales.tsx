import { Link } from 'react-router-dom'
import { SalesScene } from '@nessie/sign-in-surface'
import { Demo } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'

// The sales department: the argument that agents doing the legwork does not
// only save a salary, it raises conversions, because the people you already
// have spend their whole day on warm leads. Every claim here names the
// mechanism behind it on the CRM page or an industry page.

export const SalesPage = () => (
  <>
    <p>
      Most of a sales day is not selling. It is building the list, writing the first message, remembering
      to follow up, and finding out what the company does before the call. Nessie&rsquo;s agents do that
      part. Your salespeople keep the part that needs a person: the conversation with someone who is ready.
    </p>
    <p>
      That is why this is not only a saving. A team that no longer does its own legwork talks to more warm
      leads in a day than it used to in a week, and a warm lead that is followed up on time converts. Keep
      your sales team; give it agents; watch the number of conversations go up.
    </p>

    <h2 id="legwork">The legwork, done by agents</h2>
    <ul>
      <li>
        <strong>Lead lists built from research.</strong> Name a market — every craft beer pub in the
        country, every architecture studio in a region — and the agents read directories, websites and
        social pages and build the list in the CRM with what each prospect already buys.
      </li>
      <li>
        <strong>First contact the way you choose.</strong> A text first, an email, a call from the
        agent&rsquo;s own number. The strategy is agreed with your salespeople in <code>#sales</code>, and
        each batch goes out when a person approves it.
      </li>
      <li>
        <strong>Follow-ups that never slip.</strong> Every reply is answered and every silence is chased on
        the day you set. &ldquo;Can we send you an email with our offer?&rdquo; becomes the offer, sent when
        the prospect says yes.
      </li>
      <li>
        <strong>Offers that match your stock.</strong> Before an offer goes out the agent reads your stock
        system, so it never promises a product you no longer have.
      </li>
      <li>
        <strong>Warm leads handed to people.</strong> The moment a prospect is interested, the agent hands
        the conversation to a salesperson with the whole history, and gets out of the way.
      </li>
    </ul>

    <div className="n-case-scene">
      <SalesScene playing />
    </div>

    <h2 id="research">Research and tender watching</h2>
    <p>
      Some work is not sold; it is found. Tell your sales agent to research everything around the UK and it
      does: it loads every council and administrative area, maps each one&rsquo;s tender portal, and checks
      them on the schedule you set, with its own <Link to="/browsers">browser</Link>. Ask it to watch the
      biggest companies too, and it reads their announcements for anything that will need what you do. When
      a building company or an architecture studio comes in on Monday, the tenders worth bidding for are
      drafted and waiting, and the person in charge approves the ones to chase.
    </p>
    <div className="n-prose-demo">
      <Demo
        index={0}
        spec={{
          kind: 'watch',
          source: 'Portals · 317 councils',
          query: 'your trade',
          found: ['Leeds CC · primary school extension', 'Bristol CC · library refurbishment', 'Kent CC · 40-home framework'],
          chip: '4 proposals drafted for 08:00',
        }}
      />
    </div>

    <h2 id="people">Your salespeople stay in charge</h2>
    <p>
      Nessie is a communication platform first. The strategy is a conversation between your salespeople and
      the agents in a channel, not a setting. The agents propose a batch; a person approves it. A reply the
      agent is unsure about is raised in the thread. When somebody corrects an answer once, the agent does
      not make that mistake again. Nobody is outside the loop, and nobody has to lose their job.
    </p>
    <ul>
      <li>Every outreach batch and every offer is approved by a person.</li>
      <li>Every message the agent sent is in the CRM record and in the thread, for anyone on the team to read.</li>
      <li>A prospect who asks for a person gets one, with the full history.</li>
    </ul>

    <h2 id="see">See it in your trade</h2>
    <p>
      The <Link to="/industries/breweries">brewery</Link> page follows a text-first strategy across every pub
      in the country; the <Link to="/industries/architects">architecture studio</Link> and{' '}
      <Link to="/industries/builders">builder</Link> pages watch councils and tenders; the{' '}
      <Link to="/industries/recruiters">recruitment</Link> page sources overnight. The same mechanisms run
      on the <Link to="/crm">CRM, phone numbers and shared mailboxes</Link>.
    </p>
    <p><Button href={contactUrl}>Request an invitation</Button></p>
  </>
)
