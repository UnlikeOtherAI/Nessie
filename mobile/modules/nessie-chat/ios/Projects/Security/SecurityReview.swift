import NessieUI
import SwiftUI

/// A security project's review: how the latest one stands, then what it found, how far it looked and the
/// reviews before it. The live project and the example report draw the same view.
struct SecurityReview: View {
  let detail: ChatValue
  @Binding var tab: String
  let openFinding: (String) -> Void

  private var project: ChatValue { detail["project"] }
  private var review: ChatValue { project["review"] }
  private var active: Bool { ["running", "preparing"].contains(review["state"].text) }

  var body: some View {
    NessiePageHeader(project["name"].text, subtitle: project["repository"]["label"].text)
    status
    NessieTabStrip(selection: $tab, tabs: [
      NessieTab("findings", deepText("review.tabs.findings")),
      NessieTab("checked", deepText("review.tabs.checked")),
      NessieTab("reviews", deepText("review.tabs.reviews"))
    ])
    switch tab {
    case "checked": coverage
    case "reviews": reviews
    default: findings
    }
  }

  private var line: String {
    let repository = project["repository"]["label"].text
    let branch = review["branch"].text
    switch review["state"].text {
    case "": return deepText("review.none", ["repository": repository])
    case "preparing": return deepText("review.preparing", ["branch": branch, "repository": repository])
    case "running":
      return deepText("review.running", [
        "branch": branch, "commit": review["commit"].text,
        "when": deepDate(review["startedAt"].text, time: true)
      ])
    case let state:
      let finished = review["finishedAt"].text
      return deepText("review." + state, [
        "branch": branch, "commit": review["commit"].text,
        "date": deepDate(finished.isEmpty ? review["startedAt"].text : finished)
      ])
    }
  }

  /// A finding stays listed once its fix is verified, so the list can be longer than what is left to do.
  private var left: String? {
    let all = detail["findings"].items
    let open = all.filter { $0["ticket"]["progress"].text != "verified" }.count
    if active || all.isEmpty || open == all.count { return nil }
    return open == 0
      ? deepText("review.allFixed")
      : projectsCount("deepTest.review.stillOpen", all.count)
        .replacingOccurrences(of: "{{open}}", with: String(open))
  }

  @ViewBuilder private var status: some View {
    let state = review["state"].text
    NessieCard {
      NessiePill(deepText("reviewState." + (state.isEmpty ? "none" : state)), tone: deepReviewTone(state))
      Text([line, left ?? ""].filter { !$0.isEmpty }.joined(separator: " ")).nessieText(.footnote, .inkMuted)
      if active {
        let parts = review["parts"].items
        let total = parts.reduce(0) { $0 + $1["total"].count }
        let done = parts.reduce(0) { $0 + $1["done"].count }
        if total > 0 {
          NessieProgressBar(value: Double(done) / Double(total), label: deepText("review.progress"))
          Text(deepText("review.progressCount", ["done": String(done), "total": String(total)]))
            .nessieText(.caption, .inkSubtle)
        }
        Text(deepText("review.runningNote")).nessieText(.caption, .inkSubtle)
      }
    }
    .nessiePageMargin()
    // "Needs you" has many causes; only a refused repository has words of its own, as on the web.
    if review["stuck"].text == "access" {
      NessieNotice(
        deepText("review.stuckAccess", ["repository": project["repository"]["label"].text]), tone: .warning
      )
      .nessiePageMargin()
    }
  }

  @ViewBuilder private var findings: some View {
    let rows = detail["findings"].items
    if rows.isEmpty {
      let kind = review == .null ? "noneYet" : active ? "running" : "clean"
      NessieEmptyState(
        deepText("findings.empty." + kind + ".title"),
        message: deepText("findings.empty." + kind + ".text", [
          "repository": project["repository"]["label"].text, "branch": project["repository"]["branch"].text
        ]), icon: .shieldCheck)
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { finding in
          let severity = finding["severity"].text
          let ticket = finding["ticket"]
          NessieListRow(
            finding["title"].text,
            subtitle: projectsDetails(
              finding["where"].text, deepText("confidence." + finding["confidence"].text)),
            meta: ticket == .null
              ? deepText("findings.ticketPending")
              : ticket["key"].text + " · " + deepText("ticket." + ticket["progress"].text),
            leading: .dot(deepSeverityTone(severity)),
            accessory: .pill(deepText("severity." + severity), tone: deepSeverityTone(severity))
          ) { openFinding(finding.id) }
        }
      }
    }
  }

  @ViewBuilder private var coverage: some View {
    let coverage = detail["coverage"]
    if coverage == .null {
      NessieEmptyState(deepText("coverage.empty.title"), message: deepText("coverage.empty.text"), icon: .file)
    } else {
      let files = coverage["files"]
      NessieSectionHeader(deepText("coverage.files.title"))
      Text(deepText("coverage.files.text", ["total": String(files["total"].count)]))
        .nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieStatGrid {
        ForEach(["checked", "context", "leftOut"], id: \.self) { kind in
          NessieStatTile(
            deepText("coverage.files." + kind), value: String(files[kind].count),
            caption: deepText("coverage.files." + kind + "Detail"))
        }
      }
      .nessiePageMargin()
      NessieSection(deepText("coverage.rules.title"), footer: deepText("coverage.rules.text")) {
        ForEach(coverage["rules"].items, id: \.self) { rule in
          let problems = rule["problems"].count
          NessieListRow(
            rule["title"].text,
            subtitle: deepText("coverage.rules.narrow", [
              "checked": String(rule["checked"].count), "passed": String(rule["passed"].count),
              "problems": String(problems), "undecided": String(rule["undecided"].count)
            ]),
            leading: .dot(problems > 0 ? .danger : .success))
        }
      }
      NessieSection(deepText("coverage.limits.title")) {
        ForEach(Array(coverage["limits"].items.enumerated()), id: \.offset) { _, limit in
          NessieListRow(limit.text)
        }
      }
    }
  }

  @ViewBuilder private var reviews: some View {
    let rows = detail["reviews"].items
    if rows.isEmpty {
      NessieEmptyState(deepText("reviews.empty.title"), message: deepText("reviews.empty.text"), icon: .clock)
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { row in
          let state = row["state"].text
          let found = row["findings"].count
          NessieListRow(
            deepDate(row["startedAt"].text, time: true),
            subtitle: projectsDetails(row["branch"].text, row["commit"].text),
            meta: state == "finished" || found > 0 ? deepText("reviews.findings") + " " + String(found) : nil,
            accessory: .pill(deepText("reviewState." + state), tone: deepReviewTone(state)))
        }
      }
    }
  }
}
