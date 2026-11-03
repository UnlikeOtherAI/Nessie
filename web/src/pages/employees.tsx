import { Link } from 'react-router-dom'
import { Demo } from '../demos'
import { accountUrl, contactUrl } from '../home/content'
import { Button } from '../home/ui'

const setupUrl = new URL('/admin/site-agents', accountUrl).href

// Digital employees: a Nessie agent inside the software a company already
// has. One snippet in an existing web application or admin panel, and the
// agent works on the page beside the person using it. The technical setup
// lives on /site-agents; this page is the product.

export const EmployeesPage = () => (
  <>
    <p>
      Most companies run on software that is older than the people using it: an admin panel, a booking
      system, an internal tool that does the job and will not be replaced this year. A digital employee is
      a Nessie agent that lives inside that software. Paste one snippet into the page, and a chat opens
      beside it — the ChatGPT-style assistant your team wishes that tool had, without rebuilding the tool.
    </p>

    <h2 id="how">How it works</h2>
    <ul>
      <li>
        <strong>One snippet.</strong> In Nessie Admin you register the site&rsquo;s address and copy its
        installation script. Add that one script to your web application or admin panel, and the chat is
        there on every page.
      </li>
      <li>
        <strong>It sees the page the person is on.</strong> The agent reads what is on screen — the form,
        the table, the links — and works with the person&rsquo;s own permissions in that system. It does not
        get more access than the person has.
      </li>
      <li>
        <strong>It does things.</strong> With the person&rsquo;s permission it fills the form, follows the
        link, uses the controls: the twenty-click job becomes one sentence.
      </li>
      <li>
        <strong>It remembers how.</strong> An administrator can teach it a reusable procedure from the chat
        — how a refund is processed in this system, how a booking is moved. The procedure is reviewed before
        it is kept, and anything specific to a person or a customer is removed from it.
      </li>
      <li><strong>You correct it once.</strong> Tell it what you did not like and it does not happen again.</li>
    </ul>

    <div className="n-prose-demo">
      <Demo
        index={0}
        spec={{
          kind: 'channel',
          channel: 'Your booking system · page assistant',
          members: '1 person · 1 agent',
          person: 'Eva Marsh',
          agent: 'Guy',
          ask: 'move the Pharaoh room booking for the Tanaka family to Sunday 16:00',
          reply: 'Done — moved to Sunday 16:00 and the confirmation email is queued for your approval.',
          chip: 'Three screens, one sentence',
        }}
      />
    </div>

    <h2 id="team">It works with your whole team, not instead of it</h2>
    <p>
      A digital employee is a member of the same Nessie team as your people and your other agents. What it
      learns about a procedure in your admin panel is there for the support agent answering an email and
      the sales agent updating the CRM. It joins channels, it can be asked in a thread, and the person using
      the tool stays in charge of every action it takes on their behalf.
    </p>

    <h2 id="suite">Part of the whole</h2>
    <p>
      Digital employees sit beside the rest of Nessie: the <Link to="/crm">CRM and customer channels</Link>,
      the <Link to="/sales">sales department</Link>, and the agents with their own email addresses and
      phone numbers. A restaurant&rsquo;s agent checks the stock in the stock system and asks on Wednesday
      whether to place the order; a clinic&rsquo;s books into the diary system it was given. See the{' '}
      <Link to="/industries/restaurants">restaurant</Link>, <Link to="/industries/clinics">clinic</Link> and{' '}
      <Link to="/industries/estate-agents">estate agency</Link> pages.
    </p>

    <h2 id="start">Getting started</h2>
    <p>
      People sign in with UnlikeOtherAI inside the chat and choose the team that pays for inference, under
      that team&rsquo;s existing model and credit rules. The technical setup — the exact origin, the script,
      the Help drawer that uses the same integration — is on the <Link to="/site-agents">site agent setup</Link>{' '}
      page.
    </p>
    <p>
      <Button href={setupUrl}>Set up a digital employee</Button>{' '}
      <Button ghost href={contactUrl}>Talk to us first</Button>
    </p>
  </>
)
