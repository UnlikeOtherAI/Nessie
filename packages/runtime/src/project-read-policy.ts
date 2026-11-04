/** Full project content and protected-project discovery are distinct read levels.
 * The caller must first verify the project's organization, selected team and live state.
 */
export const projectContentReadLevel = (input: {
  isMember: boolean
  isOrganizationAdmin: boolean
  visibility: 'public' | 'protected'
}): 'full' | 'limited' => input.isMember || input.isOrganizationAdmin || input.visibility === 'public'
  ? 'full' : 'limited'
