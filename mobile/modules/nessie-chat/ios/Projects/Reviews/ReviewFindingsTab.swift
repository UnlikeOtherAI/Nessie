import NessieUI
import SwiftUI

/// What a review found, a list for each decision: what still needs one, what has a ticket and what was put
/// aside. A long review is narrowed, read in groups and ticked to decide about several at once.
struct ReviewFindingsTab: View {
  let listing: ReviewListing
  @Binding var state: ReviewViewState
  let openFinding: (String) -> Void
  /// Where the tickets are worked on. Nil on the example, which has none.
  let openBoard: (() -> Void)?

  private var withTracks: Bool { listing.tracks.count > 1 }

  var body: some View {
    lists
    if listing.list == .ticket, listing.count(.ticket) > 0, let openBoard {
      NessieButton(deepText("import.openBoard"), size: .compact, action: openBoard).nessiePageMargin()
    }
    if listing.showsFilters { filters }
    if listing.group != nil { backToGroups }
    if listing.shown.isEmpty {
      nothing
    } else {
      heading
      if listing.grouped { groups } else { rows }
    }
    if (listing.grouped ? listing.groups.count : listing.shown.count) > state.visible {
      NessieLoadMore(.more) { state.visible += reviewPageSize }
    }
  }

  private var lists: some View {
    NessieChipStrip {
      ForEach(listing.lists, id: \.self) { list in
        NessieChip(
          deepText("triage.lists." + list.rawValue), isSelected: list == listing.list, count: listing.count(list)
        ) { state.show(list) }
      }
    }
    .accessibilityLabel(deepText("triage.lists.label"))
  }

  /// What the list shows, with the way to tick several of it.
  private var heading: some View {
    let title = listing.group.map { reviewGroupName($0, withTracks: withTracks) } ?? deepText("findings.label")
    return NessieSectionHeader(title, count: listing.shown.count) {
      if listing.selectable {
        HStack(spacing: NessieSpace.s16) {
          if listing.selecting && listing.selected.count < listing.shown.count {
            NessieLink(L("Select all")) { state.tick(listing.shown, true) }
          }
          NessieLink(listing.selecting ? L("Done") : L("Select")) { state.selecting.toggle() }
        }
      }
    }
  }

  @ViewBuilder private var filters: some View {
    NessieSearchField(text: $state.search, placeholder: deepText("triage.search")).nessiePageMargin()
    // On one line where they fit, so that the first findings are on the first screen.
    ViewThatFits(in: .horizontal) {
      HStack(spacing: NessieSpace.s8) { selects }
      VStack(spacing: NessieSpace.s8) { selects }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var selects: some View {
    NessieSelect(
      deepText("findings.severity"), selection: $state.severity,
      options: [NessieOption("", deepText("triage.allSeverities"))]
        + reviewSeverities.map { NessieOption($0, deepText("severity." + $0)) })
    NessieSelect(
      deepText("triage.groupBy"), selection: $state.grouping,
      options: ReviewGrouping.listChoices.map { NessieOption($0, deepText("triage.groupedBy." + $0.rawValue)) })
    if withTracks {
      NessieSelect(
        deepText("reports.track"), selection: $state.track,
        options: [NessieOption("", deepText("reports.allTracks"))]
          + listing.tracks.map { NessieOption($0, reviewTrackName($0)) })
    }
  }

  private var backToGroups: some View {
    NessieButtonRow {
      NessieButton(deepText("triage.allGroups"), icon: .chevronLeft, size: .compact) { state.group = "" }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var nothing: some View {
    if listing.filtering || listing.list == .all {
      NessieEmptyState(deepText("triage.noneMatch"), icon: .search)
    } else {
      NessieEmptyState(
        deepText("triage.empty." + listing.list.rawValue + ".title"),
        message: deepText("triage.empty." + listing.list.rawValue + ".text"), icon: .shieldCheck)
    }
  }

  private var rows: some View {
    NessieSection {
      ForEach(listing.shown.prefix(state.visible)) { finding in
        row(finding)
      }
    }
  }

  private func row(_ finding: ReviewFinding) -> some View {
    let tone = deepSeverityTone(finding.severity)
    let ticked = state.ticked.contains(finding.id)
    let ignored = finding.decision == "ignored"
    let track = withTracks && !finding.track.isEmpty ? reviewTrackName(finding.track) : nil
    let facts = projectsDetails(finding.location, reviewConfidence(finding.confidence), track)
    // Who put it aside is too long to stand beside the title.
    let subtitle = ignored ? facts + "\n" + reviewDecisionText(finding) : facts
    let decided: String? = listing.list == .new || ignored ? nil : reviewDecisionText(finding)
    var leading = NessieRowLeading.dot(tone)
    if listing.selecting {
      leading = ticked ? .icon(.checkboxOn, tone: .accent) : .icon(.checkboxOff)
    }
    return NessieListRow(
      finding.title, subtitle: subtitle, meta: decided, leading: leading,
      accessory: .pill(deepText("severity." + finding.severity), tone: tone),
      isSelected: listing.selecting && ticked, subtitleLines: ignored ? 4 : 2
    ) {
      if listing.selecting { state.tick([finding], !ticked) } else { openFinding(finding.id) }
    }
  }

  private var groups: some View {
    NessieSection {
      ForEach(listing.groups.prefix(state.visible)) { group in
        if listing.selecting {
          tickableGroup(group)
        } else {
          groupRow(group)
        }
      }
    }
  }

  private func groupRow(_ group: ReviewGroup) -> some View {
    let severity = worst(group)
    return NessieListRow(
      reviewGroupName(group, withTracks: withTracks), subtitle: groupSize(group),
      leading: .dot(deepSeverityTone(severity)),
      accessory: .pill(deepText("severity." + severity), tone: deepSeverityTone(severity))
    ) { state.group = group.key }
  }

  private func worst(_ group: ReviewGroup) -> String {
    reviewSeverityCounts(group.findings).first?.severity ?? group.sample.severity
  }

  private func groupSize(_ group: ReviewGroup) -> String {
    projectsCount("deepTest.tracks.findingsCount", group.findings.count)
  }

  /// One mark decides about the whole group; the rest of the row still opens it.
  private func tickableGroup(_ group: ReviewGroup) -> some View {
    let ticked = group.findings.filter { state.ticked.contains($0.id) }.count
    let all = ticked == group.findings.count
    let name = reviewGroupName(group, withTracks: withTracks)
    let severity = worst(group)
    return NessieRowLayout {
      Button {
        state.tick(group.findings, !all)
      } label: {
        NessieSelectionMark(.multiple, isOn: all, isMixed: ticked > 0 && !all)
      }
      .buttonStyle(.nessieFade)
      .accessibilityLabel(name)
      .accessibilityAddTraits(all ? .isSelected : [])
    } content: {
      Button {
        state.group = group.key
      } label: {
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(name).nessieText(.body, .ink).multilineTextAlignment(.leading)
          Text(groupSize(group)).nessieText(.label, .inkMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .buttonStyle(.nessieFade)
    } trailing: {
      NessiePill(deepText("severity." + severity), tone: deepSeverityTone(severity))
    }
  }
}
