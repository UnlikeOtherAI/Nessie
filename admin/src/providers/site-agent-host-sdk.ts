// The page assistant's host SDK: page tools, the WebMCP index, the frame bridge
// and the JSON-schema validator behind them. `useSiteAgentHostSdk` loads this
// module once a team is admitted to the assistant, so it stays out of the
// first download (docs/standards/admin/first-load.md). Import it nowhere else.
export { loadSiteAgentHost, publishSiteAgentHost, siteAgentHostRoots } from '@nessie/site-agent-browser'
