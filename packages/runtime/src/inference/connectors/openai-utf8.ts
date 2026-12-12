import { TextDecoder } from 'node:util'
import { OpenAiProtocolError } from './openai-tool-protocol.js'

/** Keep the standard single leading BOM behavior, but never replace malformed bytes in tool arguments. */
export const createOpenAiUtf8Decoder = (): TextDecoder =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })

export const decodeOpenAiUtf8 = (decoder: TextDecoder,
  input?: Parameters<TextDecoder['decode']>[0], stream = false): string => {
  try { return decoder.decode(input, { stream }) } catch { throw new OpenAiProtocolError('malformed_frame') }
}
