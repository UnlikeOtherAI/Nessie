// Twilio's SMS character-limit guide: 160/153 GSM-7 septets, 70/67 UTF-16 units.
// This estimates the submitted text, before provider Smart Encoding substitutions.
const basic = new Set(Array.from('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡'
  + 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'))
const extended = new Set(Array.from('\f^{}\\[~]|€'))

export const estimateSmsSegments = (text: string) => {
  const characters = Array.from(text)
  const gsm = characters.every((character) => basic.has(character) || extended.has(character))
  const units = gsm ? characters.reduce((sum, character) => sum + (extended.has(character) ? 2 : 1), 0) : text.length
  const single = gsm ? 160 : 70
  const multipart = gsm ? 153 : 67
  return { encoding: gsm ? 'GSM-7' : 'UCS-2', segments: units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / multipart) }
}
