import NessieUI
import SwiftUI

/// The two lines T3 shows for an open thread. The Work list and the menu use the same label.
struct DevT3ThreadLabel: View {
  @Environment(\.nessiePalette) private var palette
  let title: String
  let project: String
  var glyph: String?
  let projectColor: String?
  let computer: String
  let provider: String
  let time: String
  let status: String
  let phase: String
  let pulls: String
  let pinned: String
  let emphasized: Bool

  private var tone: NessieTone {
    switch phase {
    case "approval", "request", "limited": return .warning
    case "input", "action": return .accent
    case "preparing", "working", "woke": return .info
    case "failed": return .danger
    case "done": return .success
    default: return .neutral
    }
  }

  var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s8) {
      if let glyph, !glyph.isEmpty {
        let ink = projectColor.flatMap { devT3ProjectInk($0, project: project, dark: palette.scheme == .dark) }
        let background = ink?.opacity(NessieOpacity.tint) ?? palette.surfaceRaised
        Text(glyph).nessieText(.captionStrong)
          .foregroundStyle(ink ?? palette.ink)
          .lineLimit(1).minimumScaleFactor(0.7)
          .frame(width: NessieSize.avatarSm, height: NessieSize.avatarSm)
          .background(background, in: .rect(cornerRadius: NessieRadius.sm))
          .accessibilityLabel(project)
      } else {
        NessieAvatar(name: project, icon: project.isEmpty ? .folder : nil, size: .sm, shape: .tile)
      }
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack(alignment: .top, spacing: NessieSpace.s6) {
          Text(title).nessieText(emphasized ? .bodyStrong : .body, .ink).lineLimit(2)
            .frame(maxWidth: .infinity, alignment: .leading)
          if !pinned.isEmpty { NessieIcon(.pin, size: .sm, role: .link, label: pinned) }
          if !status.isEmpty {
            NessiePill(status, tone: tone).layoutPriority(1)
          } else if !time.isEmpty {
            Text(time).nessieText(.caption, .inkMuted).monospacedDigit().lineLimit(2).layoutPriority(1)
          }
        }
        HStack(spacing: NessieSpace.s6) {
          NessieIcon(.computer, size: .sm, role: .inkMuted)
          Text(computer).nessieText(.caption, .inkMuted).lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
          if !pulls.isEmpty {
            NessieIcon(.merge, size: .sm, role: .inkMuted)
            Text(pulls).nessieText(.captionStrong, .inkMuted).monospacedDigit()
          }
          if let mark = t3ProviderMark(provider) { NessieBrandMark(mark, size: .sm, label: provider) }
        }
      }
    }
    .padding(.vertical, NessieSpace.s8).contentShape(Rectangle())
  }
}
