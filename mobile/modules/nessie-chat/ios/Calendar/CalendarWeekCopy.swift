/// Weeks ahead of the source Monday. Each POST makes new drafts, even
/// if the same week has already been copied during this sheet's lifetime.
struct CalendarWeekCopy {
  private(set) var chosen: Set<Int> = [1]
  private(set) var completed: [Int: Int] = [:]
  private(set) var unconfirmed: Int?

  mutating func toggle(_ week: Int) {
    guard completed[week] == nil else { return }
    chosen.formSymmetricDifference([week])
  }

  mutating func finish(_ week: Int, count: Int?) {
    chosen.remove(week)
    completed[week] = count
    unconfirmed = count == nil ? week : nil
  }
}
