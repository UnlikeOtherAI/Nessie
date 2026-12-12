import { Notice } from '../primitives/Notice'

const noticeClass = [
  'fixed inset-x-0 top-2 z-[var(--layer-popover)] mx-auto w-fit max-w-[min(90vw,32rem)]',
  'rounded-xl bg-[color:var(--panel)] shadow-lg',
].join(' ')

export const ExternalAuthNotice = ({ message }: { message: string }) => (
  <div className={noticeClass}>
    <Notice role="alert" tone="danger" radius="xl">{message}</Notice>
  </div>
)
