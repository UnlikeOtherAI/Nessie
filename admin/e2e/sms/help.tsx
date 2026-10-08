import { HelpRail, HelpRailSection, HelpRailTerms } from '../../src/components/shared/HelpRail'
import type { Scenario } from './model'

export const SmsHelp = ({ scenario, onClose }: { scenario: Scenario; onClose: () => void }) => {
  const conversation = ['inbox', 'failed', 'unknown', 'optout'].includes(scenario)
  const business = ['business', 'new-business', 'requirements'].includes(scenario)
  return (
    <HelpRail id="sms-help" onClose={onClose}>
      {conversation ? <>
        <HelpRailSection title="One conversation, one responder">
          Scout answers until a person takes over. Taking over pauses automatic replies in this conversation.
          Resume them when you are ready.
        </HelpRailSection>
        <HelpRailSection title="Customer messages and team notes">
          SMS replies go to the customer’s phone. Internal notes are visible only to your team.
          Each keeps its own draft when you switch.
        </HelpRailSection>
        <HelpRailSection title="Permission to send">
          Consent applies to the purpose of the message. Opt-outs block texts for people and agents.
          A new provider opt-in or reviewed consent is needed before texting can resume.
        </HelpRailSection>
      </> : <>
        <HelpRailSection title={business ? 'Your companies, your team' : 'A channel for your team'}>
          {business ? 'The Ltd and s.r.o. are separate legal businesses under UnlikeOtherAI. Each has its own registrations. The Growth team will manage these channels.'
            : 'SMS arrives in the existing Sales inbox. A number belongs to one team. Your organisation can have several legal businesses without sharing conversations between teams.'}
        </HelpRailSection>
        <HelpRailSection title="What the statuses mean"><HelpRailTerms terms={[
          { term: 'Active', meaning: 'the channel can send and receive' },
          { term: 'Under review', meaning: 'the phone provider is checking the business' },
          { term: 'Action needed', meaning: 'the provider needs more information from you' },
          { term: 'Messaging approval pending', meaning: 'the number is acquired, but sending is not enabled' },
          { term: 'Sending paused', meaning: 'nobody can send; incoming messages still arrive' },
        ]} /></HelpRailSection>
        {['number', 'purchase', 'activate', 'active'].includes(scenario) ? <HelpRailSection title="Costs">
          Number rental and SMS usage are separate charges. Messages are billed by segment.
          Longer texts and some characters use more segments. A sending budget does not include the number’s rental.
        </HelpRailSection> : null}
      </>}
    </HelpRail>
  )
}
