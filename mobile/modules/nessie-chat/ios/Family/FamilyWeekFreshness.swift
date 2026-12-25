import NessieUI
import SwiftUI

/// When the calendar was last checked, and what it covers. A family acts on what this screen
/// says, so it never looks more complete than it is: with nothing connected it says "the family
/// calendar only", and when a check failed or somebody's calendar cannot be read it says so, with
/// the last good time and a way to check again.
struct FamilyWeekFreshness: View {
  let week: ChatValue
  /// When the days on screen were read.
  let checkedAt: Date
  /// The last check did not get through; the days shown are the ones before it.
  let failed: Bool
  let checking: Bool
  let retry: () -> Void

  private func calendars(_ people: [ChatValue]) -> String {
    familyList(people.map { person in
      person["self"].yes
        ? familyText("calendar.freshness.yours")
        : familyText("calendar.freshness.theirs", ["name": FamilyWeek.firstName(person["displayName"].text)])
    })
  }

  var body: some View {
    let time = FamilyDay.time(checkedAt)
    let checked = familyText("calendar.freshness.checked", ["time": time])
    let coverage = FamilyWeek.coverage(week)
    if failed || !coverage.failing.isEmpty {
      let failing = familyText("calendar.freshness.failing", ["names": calendars(coverage.failing)])
      NessieNotice(
        failed ? familyText("calendar.freshness.failed", ["time": time]) : failing + " " + checked,
        tone: .warning
      ) {
        NessieButton(
          familyText("calendar.freshness.retry"), icon: .refresh, variant: .plain, size: .compact,
          isLoading: checking, action: retry)
      }
      .nessiePageMargin()
    } else {
      let covers = coverage.connected.isEmpty
        ? familyText("calendar.freshness.familyOnly")
        : familyText("calendar.freshness.covers", ["names": calendars(coverage.connected)])
      Text(checked + " " + covers).nessieText(.caption, .inkMuted).nessiePageMargin()
    }
  }
}
