import type { AgreementDocument } from '../../src/components/features/deep-test/deep-test-model'

/**
 * Placeholder wording for the DeepTest agreement, long enough to show how a
 * real one reads on the page. The section order follows the draft summary on
 * DeepTest's public site. None of it is legal text: the document a customer
 * signs comes from UnlikeOtherAI's sign-in service, reviewed by a lawyer.
 */
export const agreementDocument: AgreementDocument = {
  draft: true,
  revisedAt: '2026-11-24T00:00:00.000Z',
  version: '0.3',
  sections: [
    { id: 'parties', title: 'Who is agreeing', paragraphs: [
      'This agreement is between UnlikeOtherAI s.r.o. (“we”) and the organisation named when it is signed (“you”). It covers every team in your organisation and every person your organisation lets use DeepTest.',
      'The person who signs confirms that they have the authority to bind your organisation: for example as a director, an officer, or somebody the organisation has authorised in writing to enter into agreements of this kind. We rely on that confirmation, and on the identity check the signer has passed.',
      'Each person who uses DeepTest under this agreement has their identity verified before they can open a security project. You are responsible for what those people do with DeepTest and with what it finds.',
    ] },
    { id: 'scope', title: 'What the work covers', paragraphs: [
      'DeepTest reviews source code repositories that you connect to it. Each repository comes under this agreement when somebody in your organisation confirms, in DeepTest, that you own it or have its owner’s written permission to test it. A repository nobody has confirmed is not reviewed.',
      'A review reads the repository at one commit. It does not write to the repository, open pull requests, change settings or contact anybody. We use the access you give us only to fetch the code for reviews.',
      'Parts of a review are carried out by AI models run by third-party providers. Code from a confirmed repository is sent to those providers for that purpose, under terms that forbid them to train on it or keep it longer than the review needs. We tell you which providers are in use when you ask, and before we add one.',
      'Testing a running system — sending requests to your servers, applications or networks — is not part of a source review. It happens only under a separate written authorisation, described in the next section.',
    ] },
    { id: 'active-testing', title: 'How active testing is handled', paragraphs: [
      'Active testing means interacting with a running system to confirm that a weakness can be used. It carries risks a source review does not: it can slow a system, create test records, or trigger your own monitoring.',
      'We carry out active testing only against targets you have named in a signed testing authorisation, inside the time window that authorisation gives, and using the methods it allows. The authorisation names a contact on your side who can stop the test at once.',
      'You confirm that every target you name is yours to authorise, or that you hold written permission from whoever operates it, including any hosting provider whose terms require notice.',
    ] },
    { id: 'authorisation', title: 'Authorisation and safe harbour', paragraphs: [
      'You authorise us to access the confirmed repositories, and any targets named in a testing authorisation, for the purpose of finding and reporting security weaknesses. You will not bring a claim against us, or support one, for access that stays within that authorisation.',
      'You will use DeepTest only on software and systems you own or have written permission to test. You will not use it, or anything it reports, to gain access to systems that belong to somebody else, to harm anybody, or to break the law.',
      'If we have reason to believe DeepTest is being used outside this section, we may suspend it at once and without notice, keep the records we need to investigate, and report what we find to the authorities where the law requires it.',
    ] },
    { id: 'findings', title: 'Findings, confidentiality and ownership', paragraphs: [
      'What a review finds belongs to you. We treat findings, your code and everything else we learn about your systems as confidential. We show findings only to the people you have added to the security project who have verified their identity.',
      'We keep findings for as long as the security project exists and delete them, with our copy of the code, within thirty days of the project being deleted or this agreement ending, unless the law requires us to keep a record for longer.',
      'We may use what we learn about kinds of weakness, in a form that cannot be traced to you, to improve the rules DeepTest checks. We never publish a finding, name you as a customer, or describe your systems without your written consent.',
      'A review reports what it can prove from the code it read. It is not a guarantee that the software has no other weaknesses, and a review that finds nothing does not mean the software is secure.',
    ] },
    { id: 'guarantee', title: 'The first-review guarantee', paragraphs: [
      'If the first review of a repository reports no finding that your own engineers agree is real, you owe nothing for that review.',
      'To use the guarantee, tell us within fourteen days of the review finishing. We may ask which findings you disputed and why, so that we can correct the rule that produced them.',
    ] },
    { id: 'liability', title: 'Liability and insurance', paragraphs: [
      'Each of us is liable to the other for loss caused by our own breach of this agreement or our own negligence. Neither of us is liable for loss of profit, loss of business or indirect loss.',
      'Our total liability under this agreement in any twelve months is limited to the fees you paid us for DeepTest in those twelve months. This limit does not apply to liability that the law does not allow to be limited.',
      'We hold professional indemnity and cyber liability insurance and will give you evidence of cover when you ask for it.',
    ] },
    { id: 'ending', title: 'Ending the agreement', paragraphs: [
      'You may end this agreement at any time from your organisation’s settings. We may end it on thirty days’ notice, or at once if you break the authorisation section.',
      'When the agreement ends, reviews in progress stop, security projects become read-only for thirty days so that you can export what you need, and are then deleted as the findings section describes.',
      'The sections on confidentiality, liability and governing law continue to apply after the agreement ends.',
    ] },
    { id: 'law', title: 'Governing law', paragraphs: [
      'This agreement is governed by the law of the Czech Republic. The courts of Prague have exclusive jurisdiction over any dispute arising from it.',
      'If any part of this agreement cannot be enforced, the rest still applies. Changes to this agreement must be in writing and accepted by both of us; when we publish a new version, we ask somebody with the authority to sign to accept it before it applies to you.',
    ] },
  ],
}
