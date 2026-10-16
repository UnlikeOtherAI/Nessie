# Direct-message title provenance

A direct-message label is a product conversation title. It never supplies a
person's profile or membership authority.

New generated direct and group conversation defaults carry the structural
`Channel.defaultTitleKind` value (`direct_message` or `group_conversation`). The
admin localizes only a title with one of those explicit markers. When a person
renames a conversation, the writer clears the marker and the stored title is
shown verbatim.

Existing rows remain unclassified. Their provenance cannot distinguish a
generated default from a title a person chose, so a migration or client must
not infer the marker by matching the label text. Preserving those rows keeps
conversation titles intact without treating them as identity or membership
data.

Home and conversation keys include the owning team. Their canonical definitions
are `personalAssistantHomeKey`, `globalAgentHomeKey`, `personDmKey`,
`groupDmKey`, and `sharedAgentDmKey` in `@nessie/schemas`'s
`system-home-keys.ts`. The API and worker use these shared definitions so one
person's conversations stay separate across teams.
