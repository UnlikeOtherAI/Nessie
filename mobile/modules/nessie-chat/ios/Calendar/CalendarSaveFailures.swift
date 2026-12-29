/// Calendar settings save independently. A successful change only resolves its own warning.
struct CalendarSaveFailures {
  private var keys: Set<String> = []

  mutating func record(_ key: String, saved: Bool) {
    if saved { keys.remove(key) } else { keys.insert(key) }
  }

  func contains(_ key: String) -> Bool { keys.contains(key) }
}
