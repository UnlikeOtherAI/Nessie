import type { Prisma } from '@prisma/client'

/** A private worker is displayed under its live owner without changing its assignment. */
export const ticketAssigneeUserWhere = (userId: string): Prisma.TaskWhereInput => ({
  OR: [
    { assigneeUserId: userId },
    { assigneeAgent: { is: { visibility: 'private', ownerUserId: userId } } },
  ],
})
