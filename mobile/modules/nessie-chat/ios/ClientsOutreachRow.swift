import NessieUI
import SwiftUI

func reachOutboxHasTracking(_ row: ChatValue) -> Bool {
  guard row["channel"].text == "email" else { return false }
  let status = row["status"].text
  if status == "sent" || status == "sending" { return row["pixelIssued"].yes }
  return row["trackingAllowed"] != .flag(false) && row["message"]["trackOpens"] != .flag(false)
}

func reachOutboxIsRewriting(_ row: ChatValue) -> Bool {
  row["status"].text == "with_agent"
}

func reachOutboxCanQuickSend(_ row: ChatValue) -> Bool {
  let status = row["status"].text
  guard status == "to_review" || status == "scheduled" else { return false }
  guard row["canChange"].yes && row["canSend"].yes && row["staleFollowupConversationId"] == .null else {
    return false
  }
  let body = row["message"]["body"].text.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !body.isEmpty else { return false }
  if row["channel"].text == "email" {
    return !row["message"]["subject"].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  return true
}

func reachOutboxCanQuickSkip(_ row: ChatValue) -> Bool {
  row["status"].text == "to_review" && row["canChange"].yes
}

func reachOutboxActiveFilterCount(_ criteria: [String: String]) -> Int {
  var total = 0
  if criteria["mine"] == "true" { total += 1 }
  if !(criteria["request"] ?? "").isEmpty { total += 1 }
  if !(criteria["delivery"] ?? "").isEmpty { total += 1 }
  if !(criteria["lifecycle"] ?? "").isEmpty { total += 1 }
  return total
}

func reachOutboxPlainPreview(_ markdown: String) -> String {
  let stripped = markdown
    .replacingOccurrences(of: #"!\[[^\]]*\]\([^)]*\)"#, with: "", options: .regularExpression)
    .replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
    .replacingOccurrences(of: #"[*_~`>#]+"#, with: "", options: .regularExpression)
    .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    .trimmingCharacters(in: .whitespacesAndNewlines)
  return stripped
}

func reachOutboxScheduledTime(_ row: ChatValue) -> String? {
  guard row["status"].text == "scheduled", let date = reachDate(row["scheduled"]["at"].text) else { return nil }
  if Calendar.current.isDateInToday(date) {
    return date.formatted(date: .omitted, time: .shortened)
  }
  return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
}

/// Double paperplane icon for Send All in the top-right navigation bar.
struct ReachOutboxDoublePaperplane: View {
  @Environment(\.nessiePalette) private var palette

  var body: some View {
    ZStack {
      Image(systemName: "paperplane")
        .font(.system(size: 13, weight: .medium))
        .offset(x: -3, y: 2)
        .opacity(0.65)
      Image(systemName: "paperplane.fill")
        .font(.system(size: 13, weight: .medium))
        .offset(x: 3, y: -2)
    }
    .foregroundStyle(palette.ink)
    .frame(width: 24, height: 24)
  }
}

extension ToolbarContent {
  @ToolbarContentBuilder
  func reachPlainBarItem() -> some ToolbarContent {
    if #available(iOS 26.0, *) {
      sharedBackgroundVisibility(.hidden)
    } else {
      self
    }
  }
}

/// Apple Mail-style horizontal Outbox category bar with live counts.
struct ReachOutboxCategoryBar: View {
  @Environment(\.nessiePalette) private var palette
  let criteria: [String: String]
  let counts: ChatValue
  let select: (String) -> Void

  private var grouped: Bool { criteria["unsent"] != nil || criteria["lifecycle"] != nil }
  private var activeView: String { criteria["view"] ?? "" }
  private var visibleViews: [String] {
    reachViews.filter { view in
      if criteria["unsent"] != nil { return reachViews.prefix(3).contains(view) }
      if criteria["lifecycle"] != nil { return view != "skipped" }
      return true
    }
  }

  private func iconName(for view: String) -> NessieIconName {
    switch view {
    case "to_review": return .eye
    case "scheduled": return .clock
    case "with_agent": return .refresh
    case "sent": return .check
    case "skipped": return .x
    default: return .inbox
    }
  }

  var body: some View {
    NessieChipStrip {
      if grouped {
        pill(id: "", title: reachText("b.sales.all"), icon: .inbox, count: nil, selected: activeView.isEmpty)
      }
      ForEach(visibleViews, id: \.self) { view in
        let count = counts != .null ? counts[view].count : nil
        pill(
          id: view,
          title: reachText("b.views." + view),
          icon: iconName(for: view),
          count: count,
          selected: activeView == view
        )
      }
    }
    .padding(.vertical, NessieSpace.s8)
    .background(palette.surface)
    .overlay(alignment: .bottom) { NessieDivider() }
  }

  private func pill(id: String, title: String, icon: NessieIconName, count: Int?, selected: Bool) -> some View {
    Button {
      withAnimation(.nessie()) { select(id) }
    } label: {
      HStack(spacing: NessieSpace.s6) {
        NessieIcon(icon, size: .sm)
        if selected {
          Text(title).lineLimit(1)
        }
        if let count, selected || count > 0 {
          Text(String(count)).monospacedDigit()
            .opacity(selected ? 0.9 : 0.75)
        }
      }
      .nessieText(selected ? .labelStrong : .label)
      .foregroundStyle(selected ? palette.onAccent : palette.inkMuted)
      .padding(.horizontal, selected ? NessieSpace.s12 : NessieSpace.s8)
      .frame(minHeight: NessieSize.controlCompact)
      .background(selected ? palette.accent : palette.surfaceRaised, in: Capsule())
      .contentShape(Capsule())
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel(count.map { "\(title), \($0)" } ?? title)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

/// Apple Mail-style Outbox row: no leading icon, uniform body font size,
/// scheduled-only time, vertical right-side tiny status icons, and chevron furthest right.
struct ReachOutboxRow: View {
  @Environment(\.nessiePalette) private var palette
  let row: ChatValue
  let open: () -> Void

  private var title: String {
    let business = row["recipient"]["business"].text
    return business.isEmpty ? row["recipient"]["name"].text : business
  }
  private var subject: String {
    row["channel"].text == "email"
      ? row["message"]["subject"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      : ""
  }
  private var bodyPreview: String { reachOutboxPlainPreview(CommsEmailBody.plain(row["message"]["body"].text)) }
  private var scheduledTime: String? { reachOutboxScheduledTime(row) }
  private var rewriting: Bool { reachOutboxIsRewriting(row) }
  private var seen: Bool { row["seen"].yes }
  private var tracked: Bool { reachOutboxHasTracking(row) }
  private var opened: Bool { !row["firstOpenedAt"].text.isEmpty }
  private var version: Int { max(1, row["contentVersion"].count) }

  private enum Indicator: Hashable {
    case rewriting, seen, tracked, version
  }

  private var indicators: [Indicator] {
    var list: [Indicator] = []
    if rewriting { list.append(.rewriting) }
    if seen { list.append(.seen) }
    if tracked { list.append(.tracked) }
    list.append(.version)
    return list
  }

  @ViewBuilder private func indicatorView(_ indicator: Indicator) -> some View {
    switch indicator {
    case .rewriting:
      Image(systemName: NessieIconName.refresh.symbol)
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(palette.warning)
        .accessibilityLabel(reachText("b.row.rewriting"))
    case .seen:
      Image(systemName: NessieIconName.eye.symbol)
        .font(.system(size: 11, weight: .medium))
        .foregroundStyle(palette.inkSubtle)
        .accessibilityLabel(reachText("b.row.seen"))
    case .tracked:
      Image(systemName: NessieIconName.telemetry.symbol)
        .font(.system(size: 11, weight: .medium))
        .foregroundStyle(opened ? palette.accent : palette.inkSubtle)
        .accessibilityLabel(reachText(opened ? "b.tracking.imageLoaded" : "b.row.tracked"))
    case .version:
      Text("v\(version)")
        .nessieText(.micro, .inkSubtle)
        .monospacedDigit()
    }
  }

  var body: some View {
    Button(action: open) {
      NessieRowLayout {
        EmptyView()
      } content: {
        HStack(alignment: .center, spacing: NessieSpace.s8) {
          VStack(alignment: .leading, spacing: NessieSpace.s2) {
            HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
              Text(title)
                .nessieText(.bodyStrong, .ink)
                .lineLimit(1)
              if let scheduledTime {
                Spacer(minLength: NessieSpace.s0)
                Text(scheduledTime)
                  .nessieText(.caption, .inkSubtle)
                  .monospacedDigit()
                  .lineLimit(1)
              }
            }
            if !subject.isEmpty {
              Text(subject)
                .nessieText(.body, .ink)
                .lineLimit(1)
            }
            if !bodyPreview.isEmpty {
              Text(bodyPreview)
                .nessieText(.body, .inkMuted)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          VStack(spacing: NessieSpace.s0) {
            Spacer(minLength: NessieSpace.s0)
            ForEach(Array(indicators.enumerated()), id: \.element) { index, indicator in
              if index > 0 { Spacer(minLength: NessieSpace.s2) }
              indicatorView(indicator)
            }
            Spacer(minLength: NessieSpace.s0)
          }
          .frame(minWidth: 20, maxHeight: .infinity)
        }
        .fixedSize(horizontal: false, vertical: true)
      } trailing: {
        NessieIcon(.chevronRight, size: .sm, role: .inkSubtle)
      }
    }
    .buttonStyle(.nessiePressable)
  }
}
