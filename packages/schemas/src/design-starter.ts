/** What a new website is before anything is designed, and the name a design gets. The web and the apps share both. */

const NAME_CHARS = 60

/** The first few words of what it is for. A name should tell one website from the next. */
export const designName = (brief: string): string => {
  const start = brief.trim().split(/[:;,!?\n\u3001\u3002\uff0c\uff1a\uff1b]/, 1)[0]!.trim()
  if (start.length <= NAME_CHARS) return start
  const cut = start.slice(0, NAME_CHARS + 1)
  return cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : NAME_CHARS)
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escaped = (words: string): string => words.replace(/[&<>"]/g, (sign) => ENTITIES[sign]!)

/** A page with nothing on it. It says what a browser needs to know, and the designer writes the rest. */
export const starterWebsite = ({ language, title }: { language: string; title: string }): string =>
  `<!DOCTYPE html>\n<html lang="${escaped(language)}">\n<head>\n<meta charset="utf-8">\n`
  + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
  + `<title>${escaped(title)}</title>\n</head>\n<body>\n</body>\n</html>\n`
