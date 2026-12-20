/**
 * Standard statutory check-digit validators for EU27 + UK tax, VAT, and
 * company identifiers. Each validator returns true/false only when a real
 * check-digit algorithm is verified; callers must treat null as format-only.
 */

export function verifyBeMod97(value: string): boolean {
  const digits = value.replace(/^BE/i, '').replace(/\./g, '')
  if (!/^[01]\d{9}$/.test(digits)) return false
  const body = Number(digits.slice(0, 8))
  const check = Number(digits.slice(8, 10))
  return 97 - (body % 97) === check
}

export function verifyGbVatMod97(value: string): boolean | null {
  const clean = value.trim().toUpperCase()
  if (/^GB(GD|HA)\d{3}$/.test(clean)) return null
  const digits = clean.replace(/^(GB|XI)/, '')
  if (!/^\d{9}(\d{3})?$/.test(digits)) return false
  const bodyDigits = digits.slice(0, 7).split('').map(Number)
  const check = Number(digits.slice(7, 9))
  const weights = [8, 7, 6, 5, 4, 3, 2]
  const weighted = bodyDigits.reduce((sum, d, i) => sum + d * weights[i]!, 0)
  const total = weighted + check
  if (total === 0) return false
  const mod97 = total % 97 === 0
  const mod9755 = (total + 55) % 97 === 0 && Number(digits.slice(0, 7)) >= 100_000
  return mod97 || mod9755
}

export function verifyIeVatMod23(value: string): boolean {
  const clean = value.trim().toUpperCase().replace(/^IE/, '')
  const letters = 'WABCDEFGHIJKLMNOPQRSTUV'
  if (/^\d{7}[A-W][A-I]?$/.test(clean)) {
    const weights = [8, 7, 6, 5, 4, 3, 2]
    let sum = weights.reduce((acc, w, i) => acc + w * Number(clean[i]), 0)
    if (clean.length === 9) {
      sum += 9 * (clean.charCodeAt(8) - 64)
    }
    return letters[sum % 23] === clean[7]
  }
  if (/^\d[A-Z+*]\d{5}[A-W]$/.test(clean)) {
    const sum = Number(clean[2]) * 7
      + Number(clean[3]) * 6
      + Number(clean[4]) * 5
      + Number(clean[5]) * 4
      + Number(clean[6]) * 3
      + Number(clean[0]) * 2
    return letters[sum % 23] === clean[7]
  }
  return false
}

export function verifyLuhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false
  let sum = 0
  let doubleDigit = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i])
    if (doubleDigit) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    doubleDigit = !doubleDigit
  }
  return sum % 10 === 0
}

export function verifyFrSirenOrSiret(value: string): boolean {
  const digits = value.trim().replace(/\s+/g, '')
  if (/^\d{9}$/.test(digits)) return verifyLuhn(digits)
  if (/^\d{14}$/.test(digits)) {
    if (!verifyLuhn(digits.slice(0, 9))) return false
    if (digits.startsWith('356000000')) {
      const sum = digits.split('').reduce((acc, ch) => acc + Number(ch), 0)
      return sum % 5 === 0
    }
    return verifyLuhn(digits)
  }
  return false
}

export function verifyFrVatMod97(value: string): boolean | null {
  const clean = value.trim().toUpperCase()
  if (!/^FR[0-9A-HJ-NP-Z]{2}\d{9}$/.test(clean)) return false
  const key = clean.slice(2, 4)
  const siren = clean.slice(4)
  if (!verifyLuhn(siren)) return false
  if (/^\d{2}$/.test(key)) {
    const expected = (12 + 3 * (Number(siren) % 97)) % 97
    return Number(key) === expected
  }
  // Alphanumeric French TVA key alphabet (excludes I and O)
  const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const c0 = alphabet.indexOf(key[0]!)
  const c1 = alphabet.indexOf(key[1]!)
  if (c0 < 0 || c1 < 0) return false
  const s = c0 < 10 ? c0 * 24 + c1 - 10 : c0 * 34 + c1 - 100
  const mod = (Math.floor(s / 11) + 1 + Number(siren)) % 11
  return mod === s % 11
}

export function verifyDeUstIdNr(value: string): boolean {
  const digits = value.trim().toUpperCase().replace(/^DE/, '')
  if (!/^\d{9}$/.test(digits)) return false
  let product = 10
  for (let i = 0; i < 8; i++) {
    let sum = (Number(digits[i]) + product) % 10
    if (sum === 0) sum = 10
    product = (2 * sum) % 11
  }
  let check = 11 - product
  if (check === 10) check = 0
  return check === Number(digits[8])
}

export function verifyNlBtwMod97(value: string): boolean {
  const clean = value.trim().toUpperCase()
  if (!/^NL\d{9}B\d{2}$/.test(clean)) return false
  // 1) Official post-2020 BTW-id ISO 7064 mod-97-10 check (NL=2321, B=11)
  const numeric = `2321${clean.slice(2, 11)}11${clean.slice(12, 14)}`
  let remainder = 0
  for (let i = 0; i < numeric.length; i++) {
    remainder = (remainder * 10 + Number(numeric[i])) % 97
  }
  if (remainder === 1) return true
  // 2) Official corporate RSIN 11-proef (elfproef) on the 9-digit body
  const d = clean.slice(2, 11).split('').map(Number)
  const weighted = d.slice(0, 8).reduce((sum, digit, i) => sum + digit * (9 - i), 0)
  const rem = weighted % 11
  return rem < 10 && rem === d[8]
}

export function verifyItPartitaIva(value: string): boolean {
  const digits = value.trim().toUpperCase().replace(/^IT/, '')
  if (!/^\d{11}$/.test(digits)) return false
  let sum = 0
  for (let i = 0; i < 10; i++) {
    const d = Number(digits[i])
    if (i % 2 === 0) {
      sum += d
    } else {
      const doubled = d * 2
      sum += doubled > 9 ? doubled - 9 : doubled
    }
  }
  const check = (10 - (sum % 10)) % 10
  return check === Number(digits[10])
}

export function verifyPlNip(value: string): boolean {
  const digits = value.trim().toUpperCase().replace(/^PL/, '').replace(/-/g, '')
  if (!/^\d{10}$/.test(digits)) return false
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7]
  const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0)
  const rem = sum % 11
  return rem !== 10 && rem === Number(digits[9])
}

export function verifyPlPesel(value: string): boolean {
  const digits = value.trim()
  if (!/^\d{11}$/.test(digits)) return false
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]
  const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0)
  const check = (10 - (sum % 10)) % 10
  return check === Number(digits[10])
}

export function verifyPlRegon(value: string): boolean {
  const digits = value.trim()
  if (/^\d{9}$/.test(digits)) {
    const weights = [8, 9, 2, 3, 4, 5, 6, 7]
    const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0)
    const check = sum % 11 === 10 ? 0 : sum % 11
    return check === Number(digits[8])
  }
  if (/^\d{14}$/.test(digits)) {
    const weights = [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8]
    const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0)
    const check = sum % 11 === 10 ? 0 : sum % 11
    return check === Number(digits[13])
  }
  return false
}

export function verifyCzIco(value: string): boolean {
  const digits = value.trim()
  if (!/^\d{8}$/.test(digits)) return false
  const weights = [8, 7, 6, 5, 4, 3, 2]
  const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0)
  const rem = sum % 11
  const check = rem === 0 ? 1 : rem === 1 ? 0 : 11 - rem
  return check === Number(digits[7])
}

export function verifySeOrgNrLuhn(value: string): boolean {
  const clean = value.trim().toUpperCase().replace(/^SE/, '').replace(/-/g, '')
  const tenDigits = clean.length === 12 && clean.endsWith('01') ? clean.slice(0, 10) : clean
  if (!/^\d{10}$/.test(tenDigits)) return false
  return verifyLuhn(tenDigits)
}

export function verifyFiYtunnus(value: string): boolean {
  const clean = value.trim().toUpperCase().replace(/^FI/, '').replace(/-/g, '')
  if (!/^\d{8}$/.test(clean)) return false
  const weights = [7, 9, 10, 5, 8, 4, 2]
  const rem = weights.reduce((acc, w, i) => acc + w * Number(clean[i]), 0) % 11
  const check = rem === 0 ? 0 : 11 - rem
  return check < 10 && check === Number(clean[7])
}

export function verifyEsNifCif(value: string): boolean {
  const clean = value.trim().toUpperCase().replace(/^ES/, '')
  const dniLetters = 'TRWAGMYFPDXBNJZSQVHLCKE'
  if (/^\d{8}[A-Z]$/.test(clean)) {
    const num = Number(clean.slice(0, 8))
    return dniLetters[num % 23] === clean[8]
  }
  if (/^[XYZ]\d{7}[A-Z]$/.test(clean)) {
    const prefixMap: Record<string, string> = { X: '0', Y: '1', Z: '2' }
    const num = Number(`${prefixMap[clean[0]!]!}${clean.slice(1, 8)}`)
    return dniLetters[num % 23] === clean[8]
  }
  if (/^[A-HJNP-SUVW]\d{7}[0-9A-J]$/.test(clean)) {
    const letter = clean[0]!
    const body = clean.slice(1, 8)
    const controlChar = clean[8]!
    let evenSum = 0
    let oddSum = 0
    for (let i = 0; i < 7; i++) {
      const d = Number(body[i])
      if ((i + 1) % 2 === 0) {
        evenSum += d
      } else {
        const doubled = d * 2
        oddSum += Math.floor(doubled / 10) + (doubled % 10)
      }
    }
    const controlDigit = (10 - ((evenSum + oddSum) % 10)) % 10
    const controlLetter = 'JABCDEFGHI'[controlDigit]!
    if ('KPQS'.includes(letter) || 'NW'.includes(letter)) return controlChar === controlLetter
    if ('ABEH'.includes(letter)) return controlChar === String(controlDigit)
    return controlChar === String(controlDigit) || controlChar === controlLetter
  }
  return false
}
