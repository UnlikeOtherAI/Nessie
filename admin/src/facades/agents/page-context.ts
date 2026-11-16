import { createContext, useContext } from 'react'

/** Child reads subscribe to the page's seeded keys; the page owns their live refresh. */
export const AgentPageReadContext = createContext(false)
export const useWithinAgentPage = () => useContext(AgentPageReadContext)
