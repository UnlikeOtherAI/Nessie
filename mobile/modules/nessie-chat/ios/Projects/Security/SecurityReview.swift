import NessieUI
import SwiftUI

/// What the live review page offers beyond reading it.
struct ReviewLive {
  let store: ReviewStore
  let busy: Bool
  let start: () -> Void
  /// Opens the repository's address and token, to replace a refused one.
  let fixAccess: () -> Void
  /// Asks before a track is stopped: it does not carry on from there.
  let stop: (String) -> Void
  let openBoard: () -> Void
}

/// A project's reviews: how the latest one stands, what it found and what was decided about it, its reports
/// and what it checked. A security project, the Architecture section of any other project and the example
/// report all draw this view; the project says which it is.
struct SecurityReview: View {
  let detail: ChatValue
  @Binding var state: ReviewViewState
  /// Nil on the example, which is only read.
  let live: ReviewLive?
  let openFinding: (String) -> Void

  private var project: ChatValue { detail["project"] }
  private var latest: ChatValue { project["review"] }
  private var security: Bool { project["security"].yes }
  private var canEdit: Bool { live != nil && project["canEdit"].yes }
  private var repository: String { project["repository"]["label"].text }

  /// The review on the page when it is not the latest one.
  private var older: ChatValue? {
    let id = detail["reviewId"].text
    guard !id.isEmpty, id != latest.id else { return nil }
    return detail["reviews"].items.first { $0.id == id }
  }

  private var review: ChatValue { older ?? latest }
  private var paused: Bool { review["paused"].yes }
  private var active: Bool { older == nil && ["running", "preparing"].contains(latest["state"].text) }

  var body: some View {
    // A security project is its own page; anywhere else the project's section tabs already name it.
    if security {
      NessiePageHeader(project["name"].text, subtitle: repository.isEmpty ? nil : repository)
    } else if !repository.isEmpty {
      Text(repository).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    if review == .null {
      first
    } else {
      status
      notices
      if showsProgress {
        ReviewProgressCards(review: review, busy: live?.busy ?? false, control: control)
      }
      tabs
      switch state.tab {
      case "reports": reports
      case "checked": coverage
      case "reviews": reviews
      default: findings
      }
    }
  }

  private var first: some View {
    let text = security
      ? deepText("review.first.text", ["repository": repository, "branch": project["repository"]["branch"].text])
      : deepText(canEdit ? "architecture.first.text" : "architecture.first.readOnly")
    return NessieEmptyState(
      deepText(security ? "review.first.title" : "architecture.first.title"), message: text,
      icon: security ? .shieldCheck : .ruler
    ) {
      if canEdit, let live {
        NessieButton(deepText("review.start"), variant: .primary, action: live.start)
      }
    }
  }

  private var line: String {
    let branch = review["branch"].text
    var values = ["branch": branch, "commit": review["commit"].text]
    if paused { return deepText("review.paused", values) }
    switch review["state"].text {
    case "preparing": return deepText("review.preparing", ["branch": branch, "repository": repository])
    case "running":
      values["when"] = deepDate(review["startedAt"].text, time: true)
      return deepText("review.running", values)
    case let other:
      let finished = review["finishedAt"].text
      values["date"] = deepDate(finished.isEmpty ? review["startedAt"].text : finished)
      return deepText("review." + other, values)
    }
  }

  private var tracks: [String] {
    let named = review["tracks"].items.map(\.text)
    if !named.isEmpty { return named }
    let parts = review["parts"].items.map { $0["kind"].text }
    if !parts.isEmpty { return parts }
    let chosen = project["defaultTracks"].items.map(\.text)
    return chosen.isEmpty ? reviewTrackKinds : chosen
  }

  private var status: some View {
    let pill = reviewStatePill(review["state"].text, paused: paused)
    let since = review["changedSince"].text
    return NessieCard {
      HStack(spacing: NessieSpace.s8) {
        NessiePill(pill.text, tone: pill.tone)
        if review["scopeKind"].text == "partial" {
          NessiePill(deepText("tracks.partialBadge", ["ref": since.isEmpty ? "HEAD" : since]), tone: .info)
        }
      }
      if security {
        HStack(spacing: NessieSpace.s8) {
          ForEach(tracks, id: \.self) { track in
            NessiePill(reviewTrackName(track), tone: reviewTrackTone(track))
          }
        }
      }
      Text(line).nessieText(.footnote, .inkMuted)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var notices: some View {
    if let older {
      NessieNotice(deepText("reviews.older", ["date": deepDate(older["startedAt"].text)]), tone: .info) {
        NessieButton(deepText("reviews.showLatest"), size: .compact) { show("") }
      }
      .nessiePageMargin()
    } else if review["stuck"].text == "access" {
      // "Needs you" has many causes; only a refused repository has words of its own, as on the web.
      NessieNotice(deepText("review.stuckAccess", ["repository": repository]), tone: .warning) {
        if canEdit, let live {
          NessieButton(deepText("review.fixAccess"), size: .compact, action: live.fixAccess)
        }
      }
      .nessiePageMargin()
    }
  }

  private var showsProgress: Bool {
    if older != nil { return false }
    if active || paused || ["stuck", "failed"].contains(review["state"].text) { return true }
    return security && review["parts"].items.count > 1
  }

  private var control: ((String, String) -> Void)? {
    guard canEdit, let live else { return nil }
    return { action, track in
      if action == "cancel" { live.stop(track) } else { Task { await live.store.control(action, track: track) } }
    }
  }

  private var tabs: some View {
    let selection = Binding(get: { state.tab }, set: { state.open(tab: $0) })
    return NessieTabStrip(selection: selection, tabs: [
      NessieTab("findings", deepText("review.tabs.findings"), count: detail["findings"].items.count),
      NessieTab("reports", deepText("review.tabs.reports"), count: detail["reports"].items.count),
      NessieTab("checked", deepText("review.tabs.checked")),
      NessieTab("reviews", deepText("review.tabs.reviews"), count: detail["reviews"].items.count)
    ])
  }

  private func show(_ reviewID: String) {
    var next = ReviewViewState()
    next.reviewID = reviewID
    state = next
  }

  @ViewBuilder private var findings: some View {
    let rows = detail["findings"].items.map(ReviewFinding.init)
    if !rows.isEmpty {
      ReviewFindingsTab(
        listing: ReviewListing(rows, state: state, canDecide: canEdit), state: $state, openFinding: openFinding,
        openBoard: live?.openBoard)
    } else if active || paused {
      NessieEmptyState(
        deepText("findings.empty.running.title"),
        message: paused ? line : deepText("findings.empty.running.text"), icon: .shieldCheck)
    } else {
      NessieEmptyState(
        deepText("findings.empty.clean.title"), message: deepText("findings.empty.clean.text"), icon: .shieldCheck)
    }
  }

  private var reports: some View {
    ReviewReportsTab(
      reports: detail["reports"].items, tracks: tracks, store: live?.store, reviewID: older?.id ?? "")
  }

  @ViewBuilder private var coverage: some View {
    let coverage = detail["coverage"]
    if coverage == .null {
      NessieEmptyState(deepText("coverage.empty.title"), message: deepText("coverage.empty.text"), icon: .file)
    } else {
      SecurityCoverage(coverage: coverage)
    }
  }

  @ViewBuilder private var reviews: some View {
    let rows = detail["reviews"].items
    if rows.isEmpty {
      NessieEmptyState(deepText("reviews.empty.title"), message: deepText("reviews.empty.text"), icon: .clock)
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { row in
          reviewRow(row)
        }
      }
    }
  }

  private func reviewRow(_ row: ChatValue) -> some View {
    let pill = reviewStatePill(row["state"].text, paused: row["paused"].yes)
    let found = row["findings"].count
    let shown = row.id == review.id
    let count = row["state"].text == "finished" || found > 0
      ? deepText("reviews.findings") + " " + String(found)
      : nil
    let kinds = security ? row["tracks"].items.map { reviewTrackName($0.text) }.joined(separator: ", ") : ""
    let select: (() -> Void)? = live == nil ? nil : { show(row.id == latest.id ? "" : row.id) }
    let facts = projectsDetails(row["branch"].text, row["commit"].text, count)
    let extra = projectsDetails(kinds, shown ? deepText("reviews.shown") : nil)
    return NessieListRow(
      deepDate(row["startedAt"].text, time: true),
      subtitle: extra.isEmpty ? facts : facts + "\n" + extra,
      accessory: .pill(pill.text, tone: pill.tone),
      isSelected: shown, subtitleLines: 4, action: select)
  }
}
