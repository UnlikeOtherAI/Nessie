// The small Markdown subset these two documents use — headings, paragraphs,
// emphasis, images with an italic caption, lists, block quotes, tables and
// rules — rendered here rather than by pulling a Markdown library into the
// repository for one document. Shared by the print build and the review page,
// so the two renderings cannot drift.
export const escape = (text) => text
  .replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')

/** Inline: `code`, **bold**, *italic*, [text](href). Code first, so its content is left alone. */
const inline = (text) => {
  const codes = []
  const held = text.replace(/`([^`]+)`/gu, (_, body) => {
    codes.push(body)
    return `\u0000${codes.length - 1}\u0000`
  })
  return escape(held)
    .replace(/\*\*([^*]+)\*\*/gu, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/gu, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/gu, '<a href="$2">$1</a>')
    .replace(/\u0000(\d+)\u0000/gu, (_, index) => `<code>${escape(codes[Number(index)])}</code>`)
}

const renderTable = (rows) => {
  // A two-column summary table with an empty header row: the header is dropped
  // and the first cell of each row carries the label.
  const cells = rows
    .filter((row) => !/^\|[\s|:-]+\|$/u.test(row))
    .map((row) => row.slice(1, -1).split('|').map((cell) => cell.trim()))
    .filter((row) => row.some((cell) => cell.length > 0))
  const body = cells
    .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
    .join('\n')
  return `<table>\n${body}\n</table>`
}

export const render = (markdown) => {
  const out = []
  const lines = markdown.split('\n')
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index += 1; continue }

    if (/^---\s*$/u.test(line)) { out.push('<hr>'); index += 1; continue }

    const heading = /^(#{1,4})\s+(.*)$/u.exec(line)
    if (heading) {
      const level = heading[1].length
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      index += 1
      continue
    }

    // An image on its own line, optionally followed by an italic caption.
    const image = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/u.exec(line)
    if (image) {
      let caption = ''
      let next = index + 1
      while (next < lines.length && !lines[next].trim()) next += 1
      if (next < lines.length && lines[next].startsWith('*') && !lines[next].startsWith('**')) {
        const block = []
        while (next < lines.length && lines[next].trim()) { block.push(lines[next]); next += 1 }
        caption = block.join(' ').replace(/^\*/u, '').replace(/\*$/u, '')
        index = next
      } else {
        index += 1
      }
      out.push([
        '<figure>',
        `<img alt="${escape(image[1])}" src="${image[2]}">`,
        caption ? `<figcaption>${inline(caption)}</figcaption>` : '',
        '</figure>',
      ].filter(Boolean).join('\n'))
      continue
    }

    if (line.startsWith('|')) {
      const rows = []
      while (index < lines.length && lines[index].startsWith('|')) { rows.push(lines[index]); index += 1 }
      out.push(renderTable(rows))
      continue
    }

    if (line.startsWith('> ')) {
      const block = []
      while (index < lines.length && lines[index].startsWith('>')) {
        block.push(lines[index].replace(/^>\s?/u, ''))
        index += 1
      }
      out.push(`<blockquote><p>${inline(block.join(' ').trim())}</p></blockquote>`)
      continue
    }

    if (/^[-*]\s+/u.test(line) || /^\d+\.\s+/u.test(line)) {
      const ordered = /^\d+\.\s+/u.test(line)
      const items = []
      while (index < lines.length && lines[index].trim()) {
        const start = ordered ? /^\d+\.\s+/u : /^[-*]\s+/u
        if (start.test(lines[index])) {
          items.push(lines[index].replace(start, ''))
        } else if (items.length > 0) {
          // A wrapped continuation line belongs to the item above it.
          items[items.length - 1] += ` ${lines[index].trim()}`
        }
        index += 1
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(`<${tag}>\n${items.map((item) => `<li>${inline(item)}</li>`).join('\n')}\n</${tag}>`)
      continue
    }

    const paragraph = []
    while (index < lines.length && lines[index].trim()
      && !lines[index].startsWith('|') && !lines[index].startsWith('>')
      && !/^#{1,4}\s/u.test(lines[index]) && !/^---\s*$/u.test(lines[index])
      && !/^!\[/u.test(lines[index])) {
      paragraph.push(lines[index].trim())
      index += 1
    }
    out.push(`<p>${inline(paragraph.join(' '))}</p>`)
  }
  return out.join('\n')
}
