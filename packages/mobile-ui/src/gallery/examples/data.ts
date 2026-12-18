import type { NessieTone } from '../../theme/theme'

export type ExampleTicket = {
  id: number
  title: string
  owner: string
  time: string
  status: string
  tone: NessieTone
  unread: boolean
}

export type ExampleInvoice = {
  id: number
  customer: string
  reference: string
  amount: string
  status: string
  tone: NessieTone
}

export const owners = ['Ana Novak', 'Ben Okoro', 'Chen Li', 'Dana Petrova']

const titles = [
  'Split the Brightwater invoice',
  'Renewal reminder wording',
  'Onboard Northwind Trading',
  'Refund for order 7731',
  'Quarterly review deck',
  'Mailbox stopped syncing',
]

const customers = ['Brightwater Ltd', 'Northwind Trading', 'Kestrel & Co']

/** Ten tickets a page, three pages in all. `page` starts at 0. */
export function tickets(page: number): ExampleTicket[] {
  return Array.from({ length: 10 }, (_, index) => {
    const number = page * 10 + index
    const waiting = number % 4 === 0
    return {
      id: number,
      title: titles[number % titles.length] ?? '',
      owner: owners[number % owners.length] ?? '',
      time: number < 4 ? `09:${40 - number}` : `${(number % 28) + 1} Dec`,
      status: waiting ? 'Waiting' : 'Open',
      tone: waiting ? 'warning' : 'info',
      unread: number < 3,
    }
  })
}

/** Whole pounds with a comma between thousands, written the same on every device. */
const pounds = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** Eight invoices a page. `page` starts at 1. */
export function invoices(page: number): ExampleInvoice[] {
  return Array.from({ length: 8 }, (_, index) => {
    const number = (page - 1) * 8 + index
    const paid = number % 3 === 1
    const overdue = number % 3 === 0
    return {
      id: number,
      customer: customers[number % customers.length] ?? '',
      reference: `INV-${20_400 + number}`,
      amount: `£${pounds(980 + number * 37)}.00`,
      status: paid ? 'Paid' : overdue ? 'Overdue' : 'Sent',
      tone: paid ? 'success' : overdue ? 'danger' : 'info',
    }
  })
}

/** Stands in for a request: resolves after a short wait. */
export function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}
