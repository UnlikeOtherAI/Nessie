/**
 * Contact lists (docs/standards/comms-contact-lists.md): the team's lists sit
 * under one root, so making, renaming, deleting or filling one refreshes the
 * sidebar and every chooser together.
 */
export const commsContactListKeys = {
  all: ['comms-contact-lists'] as const,
  lists: () => ['comms-contact-lists', 'lists'] as const,
}
