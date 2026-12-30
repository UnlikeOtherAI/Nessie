import NessieUI
import SwiftUI

/// Change computer by opening one of its sessions. A running thread never changes computers.
struct T3Computers: View {
  @Environment(\.t3Look) private var look
  @Environment(\.dismiss) private var dismiss
  let model: T3SessionModel
  @Binding var computer: ChatValue?
  let navigate: (String) -> Void
  @State private var machines: [ChatValue]?
  @State private var pinned = Set<String>()
  @State private var expanded = Set<String>()
  @State private var choices: Choices?
  @State private var failed = false
  @State private var attempt = 0
  @State private var query = ""

  private struct Choices: Decodable, Sendable {
    let rows: [MenuEntry]
    let empty, noMatches: String
  }

  var body: some View {
    Group {
      if failed {
        T3SheetSays(words: devText("t3Session.drawers.loadFailed"), again: { attempt += 1 })
      } else if computer == nil, let machines {
        if machines.isEmpty {
          Text(devText("nav.t3Off")).t3Text(.label, .regular, .muted)
        } else {
          computerList(machines)
        }
      } else if let choices {
        sessions(choices)
      } else { ProgressView() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .task(id: (computer?["executorId"].text ?? "") + ":" + String(attempt)) {
      failed = false
      query = ""
      choices = nil
      do {
        if let computer {
          let answer: Choices? = try await model.ask("sessions", ["machine": computer, "current": .string(model.route)])
          guard !Task.isCancelled else { return }
          choices = answer
          failed = answer == nil
        } else if machines == nil {
          pinned = Set(UserDefaults.standard.stringArray(forKey: pinKey) ?? [])
          let result = try await DevSnapshots.shared.fetch(model.api, devT3ListsPath)
          guard !Task.isCancelled else { return }
          machines = result.items.filter { $0["enabled"].yes && !$0["serviceOnly"].yes }
            .sorted { $0["label"].text.localizedStandardCompare($1["label"].text) == .orderedAscending }
        }
      } catch {
        if !Task.isCancelled { failed = true }
      }
    }
  }

  /// T3 pins mobile connections in its registry. Never change a thread pin, a ticket placement or a model star.
  private var pinKey: String { "nessie.t3.pinnedComputers." + model.api.cacheScope }

  private func togglePin(_ identifier: String) {
    guard model.api.isActive else { return }
    pinned.formSymmetricDifference([identifier])
    UserDefaults.standard.set(pinned.sorted(), forKey: pinKey)
  }

  private func computerList(_ machines: [ChatValue]) -> some View {
    let first = machines.filter { pinned.contains($0["executorId"].text) }
    let others = machines.filter { !pinned.contains($0["executorId"].text) }
    return ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        if !first.isEmpty { group(first, title: devText("t3Organize.pinned")) }
        if !others.isEmpty { group(others, title: first.isEmpty ? nil : devText("native.machine.others")) }
      }
      .padding(16)
    }
  }

  private func group(_ lists: [ChatValue], title: String?) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      if let title {
        Text(title.uppercased(with: chatLocale())).t3Text(.tiny, .bold, .muted)
          .padding(.horizontal, 4).accessibilityAddTraits(.isHeader)
      }
      LazyVStack(spacing: 0) {
        ForEach(lists, id: \.self) { machine in
          computerRow(machine)
          if machine != lists.last {
            Rectangle().fill(look[.hairline]).frame(height: 0.5).padding(.leading, 48)
          }
        }
      }
      .background(look[.grouped], in: .rect(cornerRadius: 20))
    }
  }

  private func computerRow(_ machine: ChatValue) -> some View {
    let identifier = machine["executorId"].text
    let name = machine["label"].text
    let selected = identifier == model.executorID
    let saved = pinned.contains(identifier)
    let open = expanded.contains(identifier)
    return VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 0) {
        Button { computer = machine } label: {
          computerLabel(name, online: machine["available"].yes, selected: selected)
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("nessie.t3.computer." + identifier)
        Button { togglePin(identifier) } label: {
          T3Symbol("pin", 14).foregroundStyle(look[saved ? .foreground : .muted])
            .frame(width: 40, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel(devText(saved ? "native.machine.unpin" : "native.machine.pin", ["computer": name]))
        .accessibilityAddTraits(saved ? .isSelected : [])
        Button { expanded.formSymmetricDifference([identifier]) } label: {
          T3Chevron(open: open, size: 13).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel(devText(
          open ? "native.machine.hideConnection" : "native.machine.showConnection", ["computer": name]))
      }
      .buttonStyle(.nessieFade)
      if open { connection(machine) }
    }
  }

  private func computerLabel(_ name: String, online: Bool, selected: Bool) -> some View {
    HStack(spacing: 12) {
      T3Symbol("desktopcomputer", 20, .medium).foregroundStyle(look[.muted])
      VStack(alignment: .leading, spacing: 4) {
        Text(name).t3Text(.body, .medium).lineLimit(1)
        HStack(spacing: 6) {
          Circle().fill(look[online ? .emerald : .tertiary]).frame(width: 6, height: 6)
          Text(devText(online ? "monitor.online" : "admission.offline")).t3Text(.tiny, .regular, .muted).lineLimit(2)
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
      if selected { T3Symbol("checkmark", 16, .medium).foregroundStyle(look[.foreground]) }
    }
    .padding(.horizontal, 16).padding(.vertical, 12).frame(minHeight: 64).contentShape(Rectangle())
  }

  /// Nessie reads a computer's last list. The phone can refresh the list but cannot restart the connection.
  private func connection(_ machine: ChatValue) -> some View {
    let snapshot = machine["snapshot"]
    let online = machine["available"].yes
    let time = DevTime.dateTime(snapshot["observedAt"].text)
    let count = snapshot["rows"].items.count
    return VStack(alignment: .leading, spacing: 8) {
      if !online {
        Text(devText("chat.disconnected", ["computer": machine["label"].text])).t3Text(.label, .regular, .muted)
      } else if snapshot == .null {
        Text(devText("executors.localT3.waiting")).t3Text(.label, .regular, .muted)
      }
      if snapshot != .null {
        let amount = snapshot["more"].yes ? devText("executors.localT3.more") : devCount("work.sessions", count)
        Text(devDetails(amount, time.isEmpty ? "" : devText("row.updated", ["time": time])))
          .t3Text(.label, .regular, .muted)
      }
      Button {
        machines = nil
        attempt += 1
      } label: {
        Text(devText("ciPage.refresh")).t3Text(.label, .medium, .primary)
          .frame(minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.nessieFade)
    }
    .padding(.horizontal, 16).padding(.bottom, 4)
  }

  private func sessions(_ choices: Choices) -> some View {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let rows = needle.isEmpty ? choices.rows : choices.rows.filter { row in
      ([row.title, row.hint ?? ""] + (row.accessories ?? []).map(\.label))
        .contains { $0.localizedCaseInsensitiveContains(needle) }
    }
    return VStack(spacing: 0) {
      if rows.isEmpty {
        Text(choices.rows.isEmpty ? choices.empty : choices.noMatches).t3Text(.label, .regular, .muted)
          .multilineTextAlignment(.center).padding(24).frame(maxHeight: .infinity)
      } else {
        T3SessionList(entries: rows, clearance: 0, searching: .constant(false)) { command, _ in
          guard command.hasPrefix("open:/dev/t3/") else { return }
          let address = String(command.dropFirst("open:".count))
          if address == model.route { dismiss() } else { navigate(address) }
        }
      }
      if !choices.rows.isEmpty { T3SearchField(prompt: L("Search"), text: $query) }
    }
    .ignoresSafeArea(.container, edges: .bottom)
  }
}
