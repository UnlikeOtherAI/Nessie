import { createHmac, timingSafeEqual } from 'node:crypto'

/** All original form fields and the exact configured public URL are signed, including its query. */
export const verifyTwilioWebhook = (input: {
  authToken: string; publicUrl: string; fields: Record<string, string>; signature: string | undefined
}): boolean => {
  if (!input.signature || !/^https:\/\//.test(input.publicUrl)) return false
  const material = Object.keys(input.fields).sort().reduce(
    (value, key) => value + key + input.fields[key], input.publicUrl,
  )
  const expected = createHmac('sha1', input.authToken).update(material).digest()
  const actual = Buffer.from(input.signature, 'base64')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
