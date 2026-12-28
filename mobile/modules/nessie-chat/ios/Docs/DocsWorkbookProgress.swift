/// The preview scopes the link to the selected worksheet and file revision.
/// An unavailable target can still be refreshed or unlinked by an editor.
func docsWorkbookHasProgress(_ state: String) -> Bool {
  state == "ready" || state == "unavailable"
}
