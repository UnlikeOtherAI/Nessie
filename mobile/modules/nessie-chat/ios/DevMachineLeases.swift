import SwiftUI

/// The live leases on one machine, as its administrators see them: which agent holds a reach
/// into local apps, for which conversation when the reader may know it, and until when. The list
/// answers only the machine's administrators; everybody else draws nothing. Mirrors DevMachineLeases.kt.
struct DevMachineLeases: View {
  let api: ChatAPI
  /// Read by the page: a section with nothing in it yet has nowhere to start a read from.
  @Binding var leases: [ChatValue]
  @State private var busy = false
  @State private var failureID = ""

  /// A refusal (the reader may not manage this machine) answers as no section at all.
  @MainActor static func read(_ api: ChatAPI, machineID: String) async -> [ChatValue] {
    let path = "/api/v1/executors/" + ClientsLink.segment(machineID) + "/leases"
    return (try? await api.get(path).items) ?? []
  }

  var body: some View {
    if !leases.isEmpty {
      Section(devText("lease.machineSection")) {
        ForEach(leases, id: \.id) { lease in
          let agent = lease["agent"]["name"].text
          let until = lease["expiresAt"].text
          VStack(alignment: .leading, spacing: 4) {
            Text(agent.isEmpty ? devText("lease.agent") : agent).font(.headline)
            Text([devText("lease.localApps"),
                  until.isEmpty ? "" : devText("lease.until", ["time": DevTime.dateTime(until)])]
              .filter { !$0.isEmpty }.joined(separator: " · "))
            .font(.caption).foregroundStyle(.secondary)
            let conversation = lease["conversation"]
            if conversation != .null && !conversation["label"].text.isEmpty {
              Text(conversation["label"].text).font(.caption).foregroundStyle(.secondary)
            }
            if failureID == lease.id {
              Text(devText("lease.endFailed")).font(.caption).foregroundStyle(.red)
            }
            Button(devText("lease.end")) { end(lease) }
              .buttonStyle(.borderless)
              .disabled(busy)
          }
        }
      }
    }
  }

  private func end(_ lease: ChatValue) {
    guard !busy else { return }
    busy = true
    failureID = ""
    Task {
      defer { busy = false }
      do {
        _ = try await api.get(
          "/api/v1/executors/executor-leases/" + ClientsLink.segment(lease.id) + "/end", "POST", [:])
        if api.isActive { leases.removeAll { $0.id == lease.id } }
      } catch {
        if api.isActive { failureID = lease.id }
      }
    }
  }
}
