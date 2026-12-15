import { MessageMarkdown } from '../../shared/MessageMarkdown'

export const ExecutorSessionMarkdown = ({ text }: { text: string }) =>
  <MessageMarkdown allowRemoteImages={false} renderInlineText={(value) => value}>{text}</MessageMarkdown>
