import type { TeamPicker, TeamPickerRow } from '../../modules/nessie-chat/catalogue.generated'

const record = (input: unknown): input is Record<string, unknown> =>
  Boolean(input) && typeof input === 'object' && !Array.isArray(input)
const isText = (value: unknown) => typeof value === 'string'
const isOptionalText = (value: unknown) => value === undefined || isText(value)

const isPickerRow = (input: unknown): input is TeamPickerRow => record(input)
  && isText(input.id) && isText(input.title) && isOptionalText(input.detail)
  && isOptionalText(input.image) && isOptionalText(input.organizationMarker)
  && typeof input.selected === 'boolean' && typeof input.busy === 'boolean'

export const readTeamPickerModel = (input: unknown): TeamPicker | null => {
  if (!record(input) || ![input.title, input.emptyLabel, input.closeLabel, input.invitationsTitle,
    input.acceptLabel, input.acceptingLabel].every(isText)
    || !isOptionalText(input.declineLabel) || !isOptionalText(input.addLabel)
    || !isOptionalText(input.error) || typeof input.loading !== 'boolean' || typeof input.busy !== 'boolean'
    || !Array.isArray(input.teams) || !input.teams.every(isPickerRow)
    || !Array.isArray(input.invitations) || !input.invitations.every(isPickerRow)) return null
  return input as unknown as TeamPicker
}
