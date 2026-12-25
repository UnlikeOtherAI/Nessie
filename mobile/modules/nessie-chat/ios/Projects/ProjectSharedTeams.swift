import NessieUI
import SwiftUI

/// The small pictures of the other teams a project's boards are shared with, or of the team a received
/// board belongs to. Nothing is drawn for a project shared with nobody. The wire names no team, so
/// they are spoken as "another team".
struct ProjectSharedTeamAvatars: View {
  enum Direction { case with, from }

  let teams: [ChatValue]
  var direction: Direction = .with

  private static let shown = 3

  private var label: String {
    let count = teams.count
    return projectsText(
      direction == .with ? "sharedTeams.with" : "sharedTeams.from",
      ["teams": projectsCount("sharedTeams.others", count)])
  }

  var body: some View {
    if !teams.isEmpty {
      HStack(spacing: NessieSpace.s4) {
        ForEach(teams.prefix(Self.shown), id: \.self) { team in
          ProjectTeamAvatar(source: team["avatarImageUrl"].text)
        }
        if teams.count > Self.shown {
          Text("+\(teams.count - Self.shown)").nessieText(.caption, .inkSubtle)
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
    }
  }
}

private struct ProjectTeamAvatar: View {
  let source: String
  @State private var picture: UIImage?

  var body: some View {
    NessieAvatar(name: "", image: picture.map { Image(uiImage: $0) }, icon: .team, size: .xs, shape: .tile)
      .task(id: source) { picture = await ChatAvatarImages.image(source) }
  }
}

/// A project's or a received board's row: the library's row, with the other teams' pictures before its
/// accessory when it is shared.
struct ProjectSharedRow: View {
  @Environment(\.nessiePalette) private var palette
  let title: String
  var subtitle: String?
  let leading: NessieRowLeading
  let accessory: NessieRowAccessory
  var isEmphasized = false
  let teams: [ChatValue]
  var direction: ProjectSharedTeamAvatars.Direction = .with
  let action: (() -> Void)?

  var body: some View {
    if teams.isEmpty {
      NessieListRow(
        title, subtitle: subtitle, leading: leading, accessory: accessory, isEmphasized: isEmphasized, action: action)
    } else if let action {
      Button(action: action) { sharedRow }.buttonStyle(.nessiePressable)
    } else {
      sharedRow.accessibilityElement(children: .combine)
    }
  }

  private var sharedRow: some View {
    NessieRowLayout {
      switch leading {
      case .icon(let name, let tone):
        NessieIcon(name, size: .lg).foregroundStyle(tone == .neutral ? palette.inkSubtle : tone.fill(palette))
      case .avatar(let avatar): avatar
      case .dot(let tone): NessieDot(tone)
      case .mark(let name): NessieBrandMark(name, size: .lg)
      case .stage(let stage): NessieStageMark(stage, size: .lg)
      case .none: EmptyView()
      }
    } content: {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        Text(title).nessieText(isEmphasized ? .bodyStrong : .body, .ink).lineLimit(2).multilineTextAlignment(.leading)
        if let subtitle, !subtitle.isEmpty {
          Text(subtitle).nessieText(.label, .inkMuted).lineLimit(2).multilineTextAlignment(.leading)
        }
      }
    } trailing: {
      HStack(spacing: NessieSpace.s8) {
        ProjectSharedTeamAvatars(teams: teams, direction: direction)
        switch accessory {
        case .chevron: NessieIcon(.chevronRight, size: .sm, role: .inkSubtle)
        case .pill(let text, let tone): NessiePill(text, tone: tone)
        case .badge(let count): NessieBadge(count)
        default: EmptyView()
        }
      }
    }
  }
}
