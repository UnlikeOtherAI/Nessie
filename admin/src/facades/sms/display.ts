import type { SmsNumber } from './contracts'

/**
 * Whether Phone numbers lists a number. A released one is gone, and one whose purchase was cancelled or failed
 * before the provider gave it to us was never ours; its record stays for recovery, out of the list.
 */
export const smsNumberListed = (number: Pick<SmsNumber, 'status' | 'operation'>): boolean =>
  number.status !== 'released' && !(number.status === 'unacquired' && number.operation?.kind === 'acquire'
    && ['cancelled', 'failed'].includes(number.operation.state))

/** Region names follow the person's locale, including countries outside the initial review fixtures. */
export const smsCountryName = (country: string, locale?: string): string =>
  new Intl.DisplayNames(locale, { type: 'region' }).of(country) ?? country

/** Format an authoritative decimal without converting it to floating point or rounding a paid segment to zero. */
export const smsPriceAmount = (amount: string, locale?: string): string => {
  const [integer = '0', fraction = ''] = amount.split('.')
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(BigInt(integer))
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
  return whole + separator + fraction.padEnd(2, '0')
}

/**
 * An authoritative decimal as money, the one way money is written: the currency's symbol where the person's
 * locale puts it ("€4.00", "4,00 €"), never its code beside a bare number. The digits stay exactly UOA's.
 */
export const smsMoney = (amount: string, currency: string, locale?: string): string => {
  let written = false
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2 }).formatToParts(0)
    .map((part) => {
      if (!['integer', 'group', 'decimal', 'fraction'].includes(part.type)) return part.value
      if (written) return ''
      written = true
      return smsPriceAmount(amount, locale)
    }).join('')
}

/** An authoritative decimal times a whole count, exactly: "1.15" × 3 is "3.45", never a floating-point sum. */
export const smsPriceTimes = (amount: string, count: number): string => {
  const [integer = '0', fraction = ''] = amount.split('.')
  const scaled = BigInt(integer + fraction) * BigInt(count)
  if (!fraction) return scaled.toString()
  const digits = scaled.toString().padStart(fraction.length + 1, '0')
  return digits.slice(0, -fraction.length) + '.' + digits.slice(-fraction.length)
}

/**
 * What the SMS card in Clients › Add channel offers. A server without the provider says so to
 * everyone; otherwise only an organisation owner or admin can open Phone numbers, so a member is
 * told who adds numbers instead of being sent to a page that would refuse them. While the server
 * has not answered yet, an administrator keeps the link: Phone numbers explains itself.
 */
export type SmsChannelDoorway = 'open' | 'notConfigured' | 'adminOnly'
export const smsChannelDoorway = ({ configured, canManage }: {
  configured: boolean | undefined; canManage: boolean
}): SmsChannelDoorway => configured === false ? 'notConfigured' : canManage ? 'open' : 'adminOnly'
