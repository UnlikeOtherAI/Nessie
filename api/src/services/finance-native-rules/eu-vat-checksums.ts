/**
 * Supplemental official VIES national check-digit validators for the EU Member States
 * whose base finance-country handler returns format-only (null checksum), plus UK
 * statutory GBGD/GBHA government/health range checks. Ensures EU27 + UK invoice VAT
 * validation never silently accepts format-only VAT numbers.
 */

const isValidCalendarDate = (year: number, month: number, dayOfMonth: number): boolean => {
  if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) return false
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth))
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === dayOfMonth
}

function verifyAtUid(value: string): boolean {
  if (!/^ATU\d{8}$/.test(value)) return false
  const d = value.slice(3).split('').map(Number)
  const weights = [1, 2, 1, 2, 1, 2, 1]
  let sum = 0
  for (let i = 0; i < 7; i++) {
    const product = d[i]! * weights[i]!
    sum += Math.floor(product / 10) + (product % 10)
  }
  const check = (10 - ((sum + 4) % 10)) % 10
  return check === d[7]
}

function verifyCzDic(value: string): boolean {
  if (!/^CZ\d{8,10}$/.test(value)) return false
  const digits = value.slice(2)
  const d = digits.split('').map(Number)
  if (digits.length === 8) {
    if (d[0] === 9) return false
    const weights = [8, 7, 6, 5, 4, 3, 2]
    const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0)
    const rem = sum % 11
    const check = rem === 0 ? 1 : rem === 1 ? 0 : 11 - rem
    return check === d[7]
  }
  if (digits.length === 9) {
    if (d[0] === 6) {
      const weights = [8, 7, 6, 5, 4, 3, 2]
      const sum = weights.reduce((acc, w, i) => acc + w * d[i + 1]!, 0)
      const rem = sum % 11
      const a = rem === 0 ? 1 : rem === 1 ? 0 : 11 - rem
      const lookup = [8, 7, 6, 5, 4, 3, 2, 1, 0, 9, 8]
      return lookup[a] === d[8]
    }
    const yy = Number(digits.slice(0, 2))
    const rawMm = Number(digits.slice(2, 4))
    const dd = Number(digits.slice(4, 6))
    if (yy > 53) return false
    const mm = rawMm > 50 ? rawMm - 50 : rawMm
    return isValidCalendarDate(1900 + yy, mm, dd)
  }
  // 10-digit Czech individual rodné číslo (post-1954)
  const yy = Number(digits.slice(0, 2))
  const rawMm = Number(digits.slice(2, 4))
  const dd = Number(digits.slice(4, 6))
  const baseMm = rawMm > 70 ? rawMm - 70 : rawMm > 50 ? rawMm - 50 : rawMm > 20 ? rawMm - 20 : rawMm
  const fullYear = yy >= 54 ? 1900 + yy : 2000 + yy
  if (!isValidCalendarDate(fullYear, baseMm, dd)) return false
  if (BigInt(digits) % 11n === 0n) return true
  return Number(digits.slice(0, 9)) % 11 === 10 && d[9] === 0
}

function verifySkIcDph(value: string): boolean {
  // Official Slovak IČ DPH construction rules (BMF/VIES): 10 digits, d1 in 1..9, d3 in {2,3,4,7,8,9}, mod 11 = 0.
  if (!/^SK[1-9]\d[234789]\d{7}$/.test(value)) return false
  const digits = value.slice(2)
  return BigInt(digits) % 11n === 0n
}

function verifyHuAdoszam(value: string): boolean {
  if (!/^HU\d{8}$/.test(value)) return false
  const d = value.slice(2).split('').map(Number)
  const weights = [9, 7, 3, 1, 9, 7, 3]
  const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0)
  return ((10 - (sum % 10)) % 10) === d[7]
}

function verifyRoCif(value: string): boolean {
  if (!/^RO[1-9]\d{1,9}$/.test(value)) return false
  const digits = value.slice(2)
  const body = digits.slice(0, -1).padStart(9, '0').split('').map(Number)
  const weights = [7, 5, 3, 2, 1, 7, 5, 3, 2]
  const sum = weights.reduce((acc, w, i) => acc + w * body[i]!, 0)
  const check = ((sum * 10) % 11) % 10
  return check === Number(digits.at(-1))
}

function verifyBgDds(value: string): boolean {
  if (!/^BG\d{9,10}$/.test(value)) return false
  const digits = value.slice(2)
  const d = digits.split('').map(Number)
  if (digits.length === 9) {
    const sum1 = [1, 2, 3, 4, 5, 6, 7, 8].reduce((acc, w, i) => acc + w * d[i]!, 0)
    let rem = sum1 % 11
    if (rem === 10) {
      const sum2 = [3, 4, 5, 6, 7, 8, 9, 10].reduce((acc, w, i) => acc + w * d[i]!, 0)
      rem = sum2 % 11 === 10 ? 0 : sum2 % 11
    }
    return rem === d[8]
  }
  // 10-digit BG: EGN (citizen), PNF (foreigner), or NRA physical person
  const egnSum = [2, 4, 8, 5, 10, 9, 7, 3, 6].reduce((acc, w, i) => acc + w * d[i]!, 0)
  const egnCheck = egnSum % 11 === 10 ? 0 : egnSum % 11
  if (egnCheck === d[9]) {
    const yy = Number(digits.slice(0, 2))
    const rawMm = Number(digits.slice(2, 4))
    const dd = Number(digits.slice(4, 6))
    const year = rawMm > 40 ? 2000 + yy : rawMm > 20 ? 1800 + yy : 1900 + yy
    const mm = rawMm > 40 ? rawMm - 40 : rawMm > 20 ? rawMm - 20 : rawMm
    if (isValidCalendarDate(year, mm, dd)) return true
  }
  const pnfSum = [21, 19, 17, 13, 11, 9, 7, 3, 1].reduce((acc, w, i) => acc + w * d[i]!, 0)
  if (pnfSum % 10 === d[9]) return true
  const nraSum = [4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((acc, w, i) => acc + w * d[i]!, 0)
  const nraRem = 11 - (nraSum % 11)
  return nraRem !== 10 && (nraRem === 11 ? 0 : nraRem) === d[9]
}

function verifyDkCvr(value: string): boolean {
  if (!/^DK[1-9]\d{7}$/.test(value)) return false
  const d = value.slice(2).split('').map(Number)
  const weights = [2, 7, 6, 5, 4, 3, 2, 1]
  const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0)
  return sum % 11 === 0
}

function verifyLvPvn(value: string): boolean {
  if (!/^LV\d{11}$/.test(value)) return false
  const digits = value.slice(2)
  const d = digits.split('').map(Number)
  if (d[0]! >= 4) {
    const weights = [9, 1, 4, 8, 3, 10, 2, 5, 7, 6]
    const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0)
    const rem = 3 - (sum % 11)
    if (rem === -1) return false
    const check = rem < -1 ? rem + 11 : rem
    return check === d[10]
  }
  const dd = Number(digits.slice(0, 2))
  const mm = Number(digits.slice(2, 4))
  const yy = Number(digits.slice(4, 6))
  if (!digits.startsWith('32') && !isValidCalendarDate(1900 + yy, mm, dd) && !isValidCalendarDate(2000 + yy, mm, dd)) {
    return false
  }
  const weights = [1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0)
  const rem = (1101 - sum) % 11
  return rem !== 10 && (rem % 10) === d[10]
}

function verifyLtPvm(value: string): boolean {
  if (!/^LT(\d{9}|\d{12})$/.test(value)) return false
  const digits = value.slice(2)
  const d = digits.split('').map(Number)
  if (digits.length === 9) {
    if (d[7] !== 1) return false
    const sum1 = [1, 2, 3, 4, 5, 6, 7, 8].reduce((acc, w, i) => acc + w * d[i]!, 0)
    let rem = sum1 % 11
    if (rem === 10) {
      const sum2 = [3, 4, 5, 6, 7, 8, 9, 1].reduce((acc, w, i) => acc + w * d[i]!, 0)
      rem = sum2 % 11 === 10 ? 0 : sum2 % 11
    }
    return rem === d[8]
  }
  if (d[10] !== 1) return false
  const sum1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2].reduce((acc, w, i) => acc + w * d[i]!, 0)
  let rem = sum1 % 11
  if (rem === 10) {
    const sum2 = [3, 4, 5, 6, 7, 8, 9, 1, 2, 3, 4].reduce((acc, w, i) => acc + w * d[i]!, 0)
    rem = sum2 % 11 === 10 ? 0 : sum2 % 11
  }
  return rem === d[11]
}

function verifyCyVat(value: string): boolean {
  if (!/^CY\d{8}[A-Z]$/.test(value)) return false
  const digits = value.slice(2, 10)
  if (digits.startsWith('12')) return false
  const oddMap = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21]
  let sum = 0
  for (let i = 0; i < 8; i++) {
    const digit = Number(digits[i])
    sum += i % 2 === 0 ? oddMap[digit]! : digit
  }
  return String.fromCharCode(65 + (sum % 26)) === value[10]
}

function verifyMtVat(value: string): boolean {
  if (!/^MT[1-9]\d{7}$/.test(value)) return false
  const d = value.slice(2).split('').map(Number)
  const weights = [3, 4, 6, 7, 8, 9]
  const sum = weights.reduce((acc, w, i) => acc + w * d[i]!, 0)
  const rem = 37 - (sum % 37)
  return Number(value.slice(8, 10)) === rem
}

function verifyGbGovernmentOrHealthVat(value: string): boolean {
  const gd = /^GBGD(\d{3})$/.exec(value)
  if (gd) return Number(gd[1]) <= 499
  const ha = /^GBHA(\d{3})$/.exec(value)
  if (ha) {
    const n = Number(ha[1])
    return n >= 500 && n <= 999
  }
  return false
}

const SUPPLEMENTAL_VALIDATORS: Readonly<Record<string, (value: string) => boolean>> = {
  AT: verifyAtUid,
  CZ: verifyCzDic,
  SK: verifySkIcDph,
  HU: verifyHuAdoszam,
  RO: verifyRoCif,
  BG: verifyBgDds,
  DK: verifyDkCvr,
  LV: verifyLvPvn,
  LT: verifyLtPvm,
  CY: verifyCyVat,
  MT: verifyMtVat,
  GB: verifyGbGovernmentOrHealthVat,
}

/**
 * Return true/false when a supplemental statutory check-digit validator exists for
 * the country, or null when no supplemental validator applies.
 */
export function verifySupplementalEuVatChecksum(countryCode: string, normalizedVat: string): boolean | null {
  const validator = SUPPLEMENTAL_VALIDATORS[countryCode]
  return validator ? validator(normalizedVat) : null
}
