import { Link } from 'react-router-dom'

/** Product explanation; setup and payment remain inside the selected Nessie team. */
export const SiteAgentsPage = () => (
  <>
    <h2>Give each product its own site agent</h2>
    <p>
      Site Agent Toolbox connects an agent to a web product your team uses. In Nessie Admin,
      you create an installation for that product, configure its connection and copy its own
      snippet into the site. You can add another installation for another product without
      sharing its connection, instructions or site access.
    </p>

    <h2>What the agent can do</h2>
    <p>
      With a person signed in to the connected site and permission to act, the agent can
      inspect visible controls, fill a form and use an approved action. Nessie keeps the
      agent, its permissions, run history and learning in the selected team. A site snippet
      is a restricted browser connection; it does not grant a shell or make calls to a
      second AI service.
    </p>
    <p>
      Admins can work with a team specialist to teach the site agent what controls mean,
      refine its instructions and review a changed workflow. Site-specific tools belong
      to that installation and are not choices for ordinary Nessie agents.
    </p>

    <h2>Two weeks to try each site</h2>
    <p>
      Each eligible site has one 14-day trial of the agent fee. Inference is charged
      separately from the first use, including during the trial. Cancelling and
      installing the same site again does not start another trial. After the trial,
      each installation costs <strong>€29.99, £29.99 or US$34.99 per agent per month</strong>,
      plus inference usage. A second site installation adds a second agent and monthly charge.
    </p>
    <p>
      The first paid period is prorated to your team&rsquo;s monthly invoice date. The
      site agent then appears as its own line on that invoice. Nessie shows the exact
      charge and applicable tax before you start. Deleting an installation removes
      its agent and ends that installation&rsquo;s charge under the terms shown during removal.
    </p>

    <h2>Getting started</h2>
    <p>
      Site Agent Toolbox is being prepared for a controlled pilot. <Link to="/contact">Contact
      us</Link> to discuss your product and its authentication flow. Setup will live in
      Nessie Admin for the selected team.
    </p>
  </>
)
