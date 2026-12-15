import { ConfirmSubscriptionCommand, SNSClient } from '@aws-sdk/client-sns'

import type { AgentMailConfig } from './readiness.js'

/** Call only after verifying the configured topic's signed SNS envelope. */
export const confirmAgentMailSubscription = async (
  config: AgentMailConfig,
  token: string,
): Promise<void> => {
  const sns = new SNSClient({
    credentials: config.accessKeyId && config.secretAccessKey
      ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
      : undefined,
    region: config.sesRegion,
  })
  try {
    await sns.send(new ConfirmSubscriptionCommand({
      AuthenticateOnUnsubscribe: 'true',
      Token: token,
      TopicArn: config.snsTopicArn,
    }))
  } finally {
    sns.destroy()
  }
}
