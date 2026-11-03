import { Link } from 'react-router-dom'
import { Demo } from '../demos'
import { contactUrl } from '../home/content'
import { Button } from '../home/ui'

// Agents use a browser like anyone else. Most of the software a business runs
// on has no connector and was never built for agents; a browser signed in
// once by a person reaches all of it. The mechanics named here are the ones
// in docs/standards/browser-control.md: a cloud or local browser, the team's
// saved sign-in, secure entry, take-over, and approval before a new site.

export const BrowsersPage = () => (
  <>
    <p>
      Most of the software your business runs on was never built for agents. The booking system, the
      supplier&rsquo;s ordering portal, the stock system, the council&rsquo;s tender portal, the property
      portal, your company&rsquo;s Facebook and Instagram: none of them has a connector, and most never will.
      Nessie&rsquo;s agents do not need one. They use a browser, like anyone else on your team.
    </p>

    <div className="n-prose-demo">
      <Demo
        index={0}
        spec={{
          kind: 'browser',
          site: 'yourbookings.example',
          session: 'Team sign-in',
          steps: ['Opened Saturday', 'Booked Pharaoh room, 14:00', 'Confirmation sent'],
          chip: 'Booked · Tanaka family told',
        }}
      />
    </div>

    <h2 id="where">A real browser, in the cloud or on your computer</h2>
    <p>
      Each team has a browser in the cloud that its agents share, and each agent keeps its own tabs in it.
      When a job needs something that only works from your office — a system on your own network, a
      website that only trusts your address — the agent uses a browser on a computer of yours instead,
      through the Nessie app installed there.
    </p>

    <h2 id="sign-in">Sign it in once</h2>
    <ul>
      <li>
        <strong>A person signs in, not the agent.</strong> You open the team&rsquo;s browser from your own
        conversation, sign in to the account the way you always do, and confirm the sign-in is shared with
        the team. From then on, agents with browser access work in that account.
      </li>
      <li>
        <strong>Passwords stay with people.</strong> When a page asks for a password or a code, it goes in
        through a secure entry card. The agent never sees it, and it never appears in a conversation.
      </li>
      <li>
        <strong>Personal stays personal.</strong> Your own accounts — your personal email, your bank — are a
        personal sign-in, used only in your private conversation with your own agents. Nobody else on the
        team can reach them.
      </li>
      <li>
        <strong>One switch per agent.</strong> Browser access is a switch on the agent&rsquo;s Access tab.
        An agent without it never opens the browser.
      </li>
    </ul>

    <h2 id="control">Watch it, take over, hand it back</h2>
    <p>
      You can watch any agent&rsquo;s browser while it works, take control at any moment, and hand it back.
      Before it moves to a website it was not asked to use, it asks. Screenshots and files it downloads land
      in Documents, where the team can see them. The work is in the channel like any other: the agent says
      what it did, a person corrects it, and it does it that way from then on.
    </p>

    <h2 id="jobs">What teams use it for</h2>
    <ul>
      <li>
        <strong>Bookings.</strong> Taking, moving and cancelling bookings in the booking system you already
        pay for.
      </li>
      <li>
        <strong>Stock and suppliers.</strong> Reading what is left in the stock system and drafting the
        order in the supplier&rsquo;s portal for a person to confirm.
      </li>
      <li>
        <strong>Social media.</strong> Posting to the company&rsquo;s Facebook, Instagram or TikTok and
        answering comments, signed in to the business account.
      </li>
      <li>
        <strong>Research.</strong> Tell an agent to find every council in the country and it loads them all,
        maps each one&rsquo;s tender portal, and checks them on the schedule you set.
      </li>
      <li>
        <strong>Everything with a login and no API.</strong> Property portals, government services,
        accounting websites, the old admin panel nobody wants to touch.
      </li>
    </ul>

    <div className="n-prose-demo">
      <Demo
        index={1}
        spec={{
          kind: 'browser',
          site: 'yoursupplier.example',
          session: 'Team sign-in',
          steps: ['Opened Wednesday’s order', 'Added patties, shellfish, veg', 'Saved for Tom to confirm'],
          chip: 'Order drafted · waiting for Tom',
        }}
      />
    </div>

    <h2 id="connectors">When there is a connector</h2>
    <p>
      A browser is slower than a connector, and a website can change under it. Where a system offers a
      proper connection — Google Workspace, Xero, HubSpot, or any app in the App Store — agents use that
      instead, and keep the browser for everything else. Inside your own software, a{' '}
      <Link to="/employees">digital employee</Link> works on the page beside the person using it.
    </p>
    <p>
      See it at work in a <Link to="/industries/restaurants">restaurant</Link>, an{' '}
      <Link to="/industries/escape-rooms">escape room</Link>, an{' '}
      <Link to="/industries/architects">architecture studio</Link> or a{' '}
      <Link to="/industries/shops">shop</Link>.
    </p>
    <p><Button href={contactUrl}>Request an invitation</Button></p>
  </>
)
