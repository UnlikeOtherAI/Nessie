// /docs/connect: adding Nessie to ChatGPT, Claude and other MCP clients. The
// title, the lede, the route and every link to it come from `registry.ts`;
// this file is the prose only. It is also the documentation link the MCP
// server's own discovery documents and directory listings point at, so it is
// written for the person who has just been sent here by one of them.
// The short address people are given; nessie.works proxies it to the API,
// which describes it as itself (NESSIE_MCP_ALIAS_ORIGINS). The API address is
// the same server, and the one the discovery documents and listings name.
export const MCP_ENDPOINT = 'https://nessie.works/mcp'
const API_ENDPOINT = 'https://api.nessie.works/mcp'

export const ConnectPage = () => (
  <>
    <h2>The address</h2>
    <p>Every AI app connects to Nessie at one address:</p>
    <pre><code>{MCP_ENDPOINT}</code></pre>
    <p>
      That is all any of them needs. Signing in, registering the app and choosing what it may do all happen in
      Nessie, on a screen that names the app and where it will send you back to. You never copy a key or a token.
    </p>
    <p>
      <code>{API_ENDPOINT}</code> is the same server at its API address, the one Nessie shows under Settings
      &rsaquo; Security; either works. Running Nessie yourself? Use your own API address with <code>/mcp</code> on
      the end.
    </p>

    <h2>ChatGPT</h2>
    <ol>
      <li>Open <a href="https://chatgpt.com/plugins">ChatGPT Plugins</a>, select the plus button, then{' '}
        <strong>Add custom MCP server</strong>.</li>
      <li>Name it <strong>Nessie</strong>, and under <strong>Connection</strong> enter{' '}
        <code>{MCP_ENDPOINT}</code>.</li>
      <li>Choose OAuth for authentication. ChatGPT registers itself with Nessie; there is nothing else to fill in.</li>
      <li>Confirm the warning about custom servers, then <strong>Create as a plugin</strong>.</li>
      <li>ChatGPT opens Nessie. Sign in if you are asked, choose what it may do, and press <strong>Allow</strong>.</li>
    </ol>
    <p>
      Whether you can add a custom server depends on your ChatGPT plan and, in a company workspace, on what its
      admins allow. OpenAI moves these controls from time to time; if yours look different, follow{' '}
      <a href="https://developers.openai.com/apps-sdk/deploy/connect-chatgpt">OpenAI&rsquo;s current steps</a>{' '}
      with the address above.
    </p>

    <h2>Claude</h2>
    <p>In claude.ai, the desktop app or the mobile app:</p>
    <ol>
      <li>Go to <strong>Customize &rsaquo; Connectors</strong> and select <strong>Add custom connector</strong>.</li>
      <li>Enter <code>{MCP_ENDPOINT}</code> as the server URL. Leave the OAuth client ID and secret empty.</li>
      <li>If Claude asks how it should identify itself, choose <strong>Register automatically</strong>.</li>
      <li>Select <strong>Connect</strong>. Claude opens Nessie, where you choose what it may do and press{' '}
        <strong>Allow</strong>.</li>
    </ol>
    <p>
      On a Team or Enterprise plan an Owner adds the connector once, under <strong>Organization settings &rsaquo;
      Connectors</strong>, and each person then connects it with their own Nessie account. Anthropic&rsquo;s guide:{' '}
      <a href="https://claude.com/docs/connectors/custom/remote-mcp">Add a connector that isn&rsquo;t in the
      directory</a>.
    </p>

    <h2>Claude Code</h2>
    <pre><code>{`claude mcp add --transport http nessie ${MCP_ENDPOINT}`}</code></pre>
    <p>
      Then run <code>/mcp</code> in a session and choose to authenticate; Claude Code opens your browser. Do not
      add an <code>Authorization</code> header yourself.
    </p>

    <h2>Codex</h2>
    <pre><code>{`codex mcp add nessie --url ${MCP_ENDPOINT}
codex mcp login nessie`}</code></pre>

    <h2>Any other MCP client</h2>
    <p>
      Nessie speaks streamable HTTP and the MCP authorization profile: OAuth 2.1 with PKCE (S256), dynamic client
      registration, refresh tokens and resource indicators. A client that supports remote servers with OAuth needs
      only the address. A command-line agent that cannot open a browser pairs with a short code instead; see{' '}
      <a href="/docs/mcp">MCP and connected tools</a>.
    </p>

    <h2>What you decide when you connect</h2>
    <p>
      The app works in Nessie as you, and reaches only what you can reach. On the approval screen you choose:
    </p>
    <ul>
      <li>
        <strong>What it may do.</strong> Read and change boards, read documents and write them as drafts, read
        Clients, work in Clients, message customers, and operate your team&rsquo;s website. Messaging customers and
        operating the website are off unless you turn them on.
        Publishing a document is never a permission: the app can only ask, and you approve each one.
      </li>
      <li>
        <strong>Which teams.</strong> The team you are in, and any other team of your organisation you tick. The
        app works in one team at a time and never moves anything between them.
      </li>
    </ul>
    <p>A connection lasts 90 days. After that, connect the app again.</p>

    <h2>What it can do</h2>
    <ul>
      <li><strong>Tickets:</strong> find projects and boards, create, edit and move tickets, comment, attach files,
        and manage labels, ticket types and checklists.</li>
      <li><strong>Documents:</strong> read your knowledge spaces, draft and edit documents and spreadsheets, and ask
        you to publish one.</li>
      <li><strong>Clients:</strong> read and work the customer inbox across email, SMS, Facebook, Instagram and
        website chat; keep contacts and contact lists; prepare newsletter campaigns, which a person always sends;
        and read contact form submissions.</li>
    </ul>
    <p>Start a conversation with something like &ldquo;list my Nessie projects&rdquo;.</p>

    <h2>Seeing and disconnecting what you connected</h2>
    <p>
      Every connected app is listed in Nessie under <strong>Settings &rsaquo; Security &rsaquo; Programs signed in
      as you</strong>, with what it may do, which teams it reaches and when it was last used. Revoke ends it at once.
      An organisation owner sees every connection in the organisation, and can turn connecting off entirely, under{' '}
      <strong>Admin &rsaquo; Security &rsaquo; Programs signed in as people</strong>.
    </p>

    <h2>If something goes wrong</h2>
    <ul>
      <li><strong>&ldquo;Connect Nessie again.&rdquo;</strong> The 90 days are up, the connection was revoked, or you
        signed out everywhere. Remove Nessie from the app and add it again.</li>
      <li><strong>&ldquo;This connection request has expired or was already answered.&rdquo;</strong> The approval
        screen waits ten minutes. Start connecting again from the app.</li>
      <li><strong>A tool says a permission is missing.</strong> You did not tick it when you allowed the app. Revoke
        the connection and connect again, ticking it.</li>
      <li><strong>&ldquo;This connection can no longer reach the team&hellip;&rdquo;</strong> You left that team. The
        connection&rsquo;s other teams keep working; connect again to add it back.</li>
    </ul>

    <h2>For agents and tools that discover servers</h2>
    <p>Nessie publishes the standard documents an agent looks for:</p>
    <ul>
      <li>
        <code>https://nessie.works/.well-known/ai-catalog.json</code> and{' '}
        <code>https://api.nessie.works/.well-known/ai-catalog.json</code> &mdash; the AI Catalog, naming the
        Server Card at <code>{API_ENDPOINT}/server-card</code> (MCP Server Cards, SEP-2127).
      </li>
      <li>
        <code>https://api.nessie.works/.well-known/oauth-protected-resource</code> and{' '}
        <code>https://api.nessie.works/.well-known/oauth-authorization-server</code> &mdash; how to sign in (RFC 9728
        and RFC 8414). An unauthenticated call to the MCP endpoint points at the first.
      </li>
      <li>
        <code>works.nessie/nessie</code> in the official MCP Registry.
      </li>
      <li><code>https://nessie.works/llms.txt</code> &mdash; this page and the rest of the documentation, for a
        language model to read.</li>
    </ul>
  </>
)
