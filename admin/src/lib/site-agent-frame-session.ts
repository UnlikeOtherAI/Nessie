/** Embedded conversations own an ephemeral session, never the host tab's stored account or refresh slot. */
export const isSiteAgentFrame = (): boolean => typeof window !== 'undefined'
  && window.parent !== window && /^\/site-agent\/embed\/[0-9a-f-]+$/i.test(window.location?.pathname ?? '')
