import NessieUI
import SwiftUI

/// The writes of one personal-settings screen: one at a time, the failure kept for the screen to show,
/// and a version that makes the screen's reads run again after a change.
@MainActor
final class AdminPersonalRunner: ObservableObject {
  @Published private(set) var busy: String?
  @Published var error: String?
  @Published private(set) var version = 0

  var isBusy: Bool { busy != nil }

  func refresh() { version += 1 }

  func run(
    _ id: String = "save", failure: String? = nil, reload: Bool = true,
    _ work: @escaping @MainActor () async throws -> Void
  ) {
    guard busy == nil else { return }
    busy = id
    error = nil
    Task {
      defer { busy = nil }
      do {
        try await work()
        if reload { version += 1 }
      } catch is CancellationError {
        return
      } catch {
        self.error = failure ?? adminPersonalFailure(error)
      }
    }
  }
}

func adminPersonalFailure(_ error: Error) -> String {
  if let failure = error as? ChatFailure, !failure.message.isEmpty { return failure.message }
  return adminText("common.forms.actionFailed")
}

/// One read of a screen. The old answer stays on screen while a newer one loads.
struct AdminPersonalLoad<Content: View>: View {
  let key: String
  var failure: String?
  let load: () async throws -> ChatValue
  @ViewBuilder let content: (ChatValue) -> Content
  @State var value: ChatValue?
  @State var problem: String?
  @State var attempt = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let value {
        content(value)
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSpinner()
      }
    }
    .task(id: key + ":" + String(attempt)) { await read() }
  }

  private func read() async {
    problem = nil
    do {
      let next = try await load()
      if !Task.isCancelled { value = next }
    } catch is CancellationError {
      return
    } catch {
      if !Task.isCancelled && value == nil { problem = failure ?? adminPersonalFailure(error) }
    }
  }
}

/// The inline danger notice every screen uses for a failed write.
struct AdminPersonalProblem: View {
  let message: String?

  var body: some View {
    if let message {
      NessieNotice(message, tone: .danger)
        .nessiePageMargin()
    }
  }
}

/// A quiet explanatory line under a heading.
struct AdminPersonalHint: View {
  let text: String

  var body: some View {
    Text(text).nessieText(.footnote, .inkMuted)
      .frame(maxWidth: .infinity, alignment: .leading)
      .nessiePageMargin()
  }
}

/// `/settings/...` stays under `/settings`, and the admin spelling stays under `/admin/personal`.
func adminPersonalPath(_ session: AdminSession, _ rest: String) -> String {
  (session.route.isSettings ? "/settings/" : "/admin/personal/") + rest
}

/// The rows of one client-side page.
func adminPersonalSlice(_ rows: [ChatValue], _ page: Int, _ size: Int = 25) -> [ChatValue] {
  let start = max(0, page - 1) * size
  guard start < rows.count else { return [] }
  return Array(rows[start..<min(rows.count, start + size)])
}

func adminPersonalPages(_ count: Int, _ size: Int = 25) -> Int {
  max(1, (count + size - 1) / size)
}

func adminPersonalDate(_ raw: String) -> Date? {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  if let date = formatter.date(from: raw) { return date }
  formatter.formatOptions = [.withInternetDateTime]
  return formatter.date(from: raw)
}

func adminPersonalWhen(_ raw: String) -> String {
  guard let date = adminPersonalDate(raw) else { return raw }
  return date.formatted(.dateTime.year().month().day().hour().minute().locale(chatLocale()))
}

func adminPersonalWireTime(_ date: Date) -> String {
  ISO8601DateFormatter().string(from: date)
}

/// JSON `null` for a cleared field.
func adminPersonalValue(_ value: String?) -> Any {
  if let value { return value }
  return NSNull()
}

func adminZoneName(_ identifier: String) -> String {
  identifier.replacingOccurrences(of: "_", with: " ")
}

/// A time zone as a row that opens the searchable list of zones.
struct AdminZoneRow: View {
  let label: String
  let zone: String
  let onChange: (String) -> Void
  @State var choosing = false

  var body: some View {
    NessieSection {
      NessieListRow(label, subtitle: adminZoneName(zone), accessory: .chevron) { choosing = true }
    }
    .nessieSelectSheet(
      label, isPresented: $choosing,
      options: TimeZone.knownTimeZoneIdentifiers.map { NessieOption($0, adminZoneName($0)) },
      selection: Binding<String?>(get: { zone }, set: { if let next = $0 { onChange(next) } }),
      emptyTitle: label)
  }
}
