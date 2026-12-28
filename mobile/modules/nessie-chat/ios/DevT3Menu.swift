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

struct DevT3MenuRow: View {
  let entry: MenuEntry
  let press: (String) -> Void
  @State private var choosingTime = false

  private func accessory(_ icon: String) -> MenuAccessory? { entry.accessories?.first { $0.icon == icon } }

  private var snooze: MenuAction? {
    entry.context?.first { $0.icon == "clock" && !$0.disabled && $0.items?.isEmpty == false }
  }

  private var quickActions: [NessieSwipeAction] {
    let actions = entry.context ?? []
    let primary = actions.first { !$0.disabled && ["check", "refresh"].contains($0.icon ?? "") }
    let wake = actions.first { $0.icon == "clock" && $0.items == nil && !$0.disabled }
    var buttons: [NessieSwipeAction] = []
    if let action = wake ?? primary {
      buttons.append(NessieSwipeAction(action.label, icon: action.icon.flatMap(NessieIconName.init(rawValue:)) ?? .check) {
        press(action.id)
      })
    }
    if let snooze {
      buttons.append(NessieSwipeAction(snooze.label, icon: .clock, tone: .warning) { choosingTime = true })
    }
    return buttons
  }

  var body: some View {
    let status = entry.accessories?.first { $0.icon == nil || $0.icon == "circleAlert" }
    Button {
      if let command = entry.commands.first, !command.disabled { press(command.id) }
    } label: {
      DevT3ThreadLabel(
        title: entry.title, project: accessory("folder")?.label ?? "", glyph: entry.glyph, projectColor: entry.color,
        computer: entry.hint ?? "", provider: accessory("bot")?.label ?? "", time: accessory("clock")?.label ?? "",
        status: status?.label ?? "", phase: entry.tone ?? "", pulls: accessory("merge")?.text ?? "",
        pinned: accessory("pin")?.label ?? "", emphasized: entry.emphasized == true || entry.selected == true)
    }
    .buttonStyle(.nessiePressable)
    .overlay(alignment: .bottom) { NessieDivider() }
    .accessibilityLabel(entry.title)
    .accessibilityValue(([entry.hint ?? ""] + (entry.accessories ?? []).map(\.label)).joined(separator: ", "))
    .accessibilityAddTraits(entry.selected == true ? .isSelected : [])
    .nessieSwipeActions(trailing: quickActions)
    .nessieActions(snooze?.label ?? "", isPresented: $choosingTime, items: (snooze?.items ?? []).map { item in
      NessieMenuItem(id: item.id, item.label, disabled: item.disabled) { press(item.id) }
    }, cancelTitle: L("Cancel"))
  }
}

struct DevT3Filters: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  let entry: MenuEntry
  let choose: (String, String) -> Void
  @State private var query: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if let search = entry.commands.first(where: { $0.role == "search" }) {
        NessieSearchField(text: Binding(get: { query ?? entry.hint ?? "" }, set: { text in
          query = text
          choose(search.id, text)
        }), placeholder: search.label)
      }
      HStack(spacing: NessieSpace.s8) {
        ForEach(entry.commands.filter { $0.role == "menu" }, id: \.id) { command in
          NessieMenu(items: (command.items ?? []).map { item in
            NessieMenuItem(id: item.id, item.label, selected: item.icon == "check") { choose(item.id, "") }
          }) {
            let ink: NessieColorRole = look.isOpen ? .ink : .inkMuted
            HStack(spacing: NessieSpace.s4) {
              NessieIcon(command.icon == "folder" ? .folder : .computer, size: .sm, role: ink)
              Text(command.label).nessieText(.label, ink).lineLimit(1)
              NessieIcon(.chevronDown, size: .sm, role: ink)
            }
            .padding(.horizontal, NessieSpace.s12)
            .frame(minHeight: NessieSize.controlCompact)
            .background(look.isOpen ? .clear : palette.surfaceRaised, in: Capsule())
            .overlay {
              if look.isOpen { Capsule().strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
            }
            .frame(minHeight: NessieSize.touchTarget)
            .contentShape(Rectangle())
          }
        }
      }
    }.padding(.vertical, NessieSpace.s4)
  }
}
