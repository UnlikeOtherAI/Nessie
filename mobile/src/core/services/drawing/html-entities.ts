/** The names people write in HTML, besides the numbers. An unknown name stays as it was written. */
const NAMES = 'amp=& lt=< gt=> quot=" apos=\' copy=© reg=® trade=™ hellip=… mdash=— ndash=– lsquo=‘ rsquo=’ sbquo=‚ '
  + 'ldquo=“ rdquo=” bdquo=„ laquo=« raquo=» lsaquo=‹ rsaquo=› bull=• middot=· sect=§ para=¶ deg=° plusmn=± times=× '
  + 'divide=÷ frac12=½ frac14=¼ frac34=¾ sup1=¹ sup2=² sup3=³ micro=µ euro=€ pound=£ yen=¥ cent=¢ curren=¤ '
  + 'larr=← uarr=↑ rarr=→ darr=↓ harr=↔ rArr=⇒ lArr=⇐ hArr=⇔ infin=∞ ne=≠ le=≤ ge=≥ asymp=≈ minus=− radic=√ sum=∑ '
  + 'prod=∏ part=∂ int=∫ permil=‰ prime=′ Prime=″ dagger=† Dagger=‡ check=✓ cross=✗ star=☆ starf=★ phone=☎ '
  + 'spades=♠ clubs=♣ hearts=♥ diams=♦ loz=◊ iexcl=¡ iquest=¿ ordf=ª ordm=º not=¬ macr=¯ acute=´ cedil=¸ uml=¨ '
  + 'szlig=ß agrave=à aacute=á acirc=â atilde=ã auml=ä aring=å aelig=æ ccedil=ç egrave=è eacute=é ecirc=ê euml=ë '
  + 'igrave=ì iacute=í icirc=î iuml=ï eth=ð ntilde=ñ ograve=ò oacute=ó ocirc=ô otilde=õ ouml=ö oslash=ø ugrave=ù '
  + 'uacute=ú ucirc=û uuml=ü yacute=ý thorn=þ yuml=ÿ Agrave=À Aacute=Á Acirc=Â Atilde=Ã Auml=Ä Aring=Å AElig=Æ '
  + 'Ccedil=Ç Egrave=È Eacute=É Ecirc=Ê Euml=Ë Igrave=Ì Iacute=Í Icirc=Î Iuml=Ï ETH=Ð Ntilde=Ñ Ograve=Ò Oacute=Ó '
  + 'Ocirc=Ô Otilde=Õ Ouml=Ö Oslash=Ø Ugrave=Ù Uacute=Ú Ucirc=Û Uuml=Ü Yacute=Ý THORN=Þ OElig=Œ oelig=œ Scaron=Š '
  + 'scaron=š Zcaron=Ž zcaron=ž Ccaron=Č ccaron=č Ecaron=Ě ecaron=ě Rcaron=Ř rcaron=ř Uring=Ů uring=ů alpha=α '
  + 'beta=β gamma=γ delta=δ epsilon=ε lambda=λ mu=μ pi=π sigma=σ omega=ω Delta=Δ Omega=Ω Sigma=Σ'

const entities = new Map(NAMES.split(' ').map(pair => {
  const middle = pair.indexOf('=')
  return [pair.slice(0, middle), pair.slice(middle + 1)] as const
}))
entities.set('nbsp', '\u00a0')
entities.set('ensp', '\u2002')
entities.set('emsp', '\u2003')
entities.set('thinsp', '\u2009')
entities.set('zwnj', '\u200c')
entities.set('zwj', '\u200d')
entities.set('shy', '\u00ad')

const letter = (code: number): string => {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd'
  return String.fromCodePoint(code)
}

export const decodeEntities = (text: string): string => !text.includes('&') ? text
  : text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z][a-z0-9]*));?/gi, (whole, hex, number, name) => {
    if (hex) return letter(parseInt(hex, 16))
    if (number) return letter(parseInt(number, 10))
    return entities.get(name) ?? whole
  })
