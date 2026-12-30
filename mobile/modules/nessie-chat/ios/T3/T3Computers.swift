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
          ScrollView {
            LazyVStack(spacing: 0) {
              ForEach(machines, id: \.self) { machine in
                computerRow(machine)
                if machine != machines.last {
                  Rectangle().fill(look[.hairline]).frame(height: 0.5).padding(.leading, 48)
                }
              }
            }
            .background(look[.grouped], in: .rect(cornerRadius: 20)).padding(.horizontal, 16).padding(.top, 8)
          }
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

  private func computerRow(_ machine: ChatValue) -> some View {
    let selected = machine["executorId"].text == model.executorID
    let online = machine["available"].yes
    return Button { computer = machine } label: {
      HStack(spacing: 12) {
        T3Symbol("desktopcomputer", 20, .medium).foregroundStyle(look[.muted])
        VStack(alignment: .leading, spacing: 4) {
          Text(machine["label"].text).t3Text(.body, .medium).lineLimit(1)
          HStack(spacing: 6) {
            Circle().fill(look[online ? .emerald : .tertiary]).frame(width: 6, height: 6)
            Text(devText(online ? "monitor.online" : "admission.offline")).t3Text(.small, .regular, .muted)
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
        if selected { T3Symbol("checkmark", 16, .medium).foregroundStyle(look[.foreground]) }
      }
      .padding(.horizontal, 16).padding(.vertical, 12).frame(minHeight: 64).contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade).accessibilityAddTraits(selected ? .isSelected : [])
    .accessibilityIdentifier("nessie.t3.computer." + machine["executorId"].text)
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
