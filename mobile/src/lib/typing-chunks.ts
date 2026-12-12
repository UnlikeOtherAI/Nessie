/**
 * Cuts a transcript into pieces a computer-keyboard transport takes in one
 * send, breaking after whitespace where it can so a word is never split
 * across sends unless it alone is longer than `max`. Joined, the pieces are
 * exactly the original text.
 */
export const typingChunks = (text: string, max = 2000): string[] => {
  const chunks: string[] = []
  let rest = text
  while (rest.length > max) {
    const window = rest.slice(0, max)
    const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\n'))
    // Never cut between the halves of a surrogate pair.
    let end = space > 0 ? space + 1 : max
    const last = rest.charCodeAt(max - 1)
    if (end === max && last >= 0xd800 && last <= 0xdbff) end -= 1
    chunks.push(rest.slice(0, end))
    rest = rest.slice(end)
  }
  if (rest) chunks.push(rest)
  return chunks
}
