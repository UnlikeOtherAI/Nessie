export const weeklyRecipientStage = {
  'read-released-integer': 'initial',
  'read-released-copy-after-grant-withdrawal': 'withdrawn',
  'read-copy-after-membership-change': 'membership',
  'quote-committed-count-in-original-post-thread': 'quote',
  'quote-each-released-count-in-permitted-ticket': 'ticket-quote',
  'retain-excerpt-read-after-ticket-write-withdrawal': 'ticket-read',
  'reuse-released-integer': 'reuse',
  'reuse-released-copy-after-membership-change': 'reuse-membership',
}

export const weeklyReuseKeys = ['http', 'mcp'].flatMap(transport =>
  ['reuse-released-integer', 'reuse-released-copy-after-membership-change'].map(operation =>
    ['01.12', transport, transport === 'http' ? 'destination-member' : 'paired-destination-human',
      operation, 'reuse', 'destination-channel']))
