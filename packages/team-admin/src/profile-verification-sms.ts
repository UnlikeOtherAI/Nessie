import { SmsDomainError } from './sms-domain.js'
import { sendPrivateSms } from './private-sms-dispatch.js'

export const sendPrivateVerificationSms = (input: Omit<Parameters<typeof sendPrivateSms>[0],
  'body' | 'dispatchId' | 'kind'> & { code: string; challengeId: string;
    kind: 'profile_verification' | 'call_proof_verification' }) => {
  if (!/^[0-9]{6}$/.test(input.code)) throw new SmsDomainError('VERIFICATION_CODE_INVALID', 400)
  return sendPrivateSms({ ...input, dispatchId: input.challengeId,
    body: `Your Nessie verification code is ${input.code}. It expires in five minutes.` })
}

export const sendProfileVerificationSms = (input: Omit<Parameters<typeof sendPrivateVerificationSms>[0],
  'kind'>) => sendPrivateVerificationSms({ ...input, kind: 'profile_verification' })
