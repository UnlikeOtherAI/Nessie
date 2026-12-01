/// The form editor and inbox share one detail view. A delayed load must never undo a save.
struct ClientsFormsDetailState {
  private(set) var form: ChatValue?
  private(set) var generation = 0

  mutating func beginRequest() -> Int {
    generation += 1
    return generation
  }

  mutating func apply(_ value: ChatValue, for request: Int) {
    guard request == generation else { return }
    form = value
  }

  mutating func updateSubmissionCounts(_ counts: ChatValue) {
    guard case .object(var current) = form,
      case .number = counts["all"], case .number = counts["unread"] else { return }
    generation += 1
    current["counts"] = .object(["total": counts["all"], "unread": counts["unread"]])
    form = .object(current)
  }
}
