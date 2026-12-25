import NessieUI
import SwiftUI

/// Bringing chosen Chrome sign-ins into a private agent's browser. The person names their computer and the exact
/// sites; Chrome then asks for its own consent on that computer. A request lives five minutes.
struct ChannelBrowserCookieImport: ViewModifier {
  let api: ChatAPI
  let agent: ChatValue
  let thread: String
  @Binding var isPresented: Bool

  @State private var computers: [ChatValue] = []
  @State private var computer: String?
  @State private var sites = ""
  @State private var request: ChatValue = .null
  @State private var requesting = false
  @State private var cancelling = false
  @State private var problem: String?

  private static let route = "/api/v1/executors/browser-cookie-imports"

  private var active: Bool { ["pending", "importing"].contains(request["state"].text) }

  /// Only whole origins go out: HTTPS, no port, no path, no sign-in in the address.
  private var origins: [String] {
    sites.components(separatedBy: CharacterSet(charactersIn: "\n,"))
      .map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { entry in
        guard let url = URLComponents(string: entry), url.scheme == "https", let host = url.host, !host.isEmpty
        else { return false }
        return entry == "https://" + host
      }
  }

  func body(content: Content) -> some View {
    content.nessieSheet(L("Import selected Chrome sign-ins"), isPresented: $isPresented, size: .large) {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        Text(L("Chrome asks for its own per-site consent. Nessie never receives your Chrome profile."))
          .nessieText(.label, .inkMuted)
        Text(String(format: L("Destination: %@ in its private home."), agent["name"].text))
          .nessieText(.caption, .inkMuted)
        Text(L("Retention: selected cookies stay in this private browser until you reset or revoke them."))
          .nessieText(.caption, .inkMuted)
        Text(L("Request expiry: five minutes. Only the sites below are offered to Chrome."))
          .nessieText(.caption, .inkMuted)
        NessieFormField(L("Your computer")) {
          NessieSelect(
            L("Choose one of your computers"), selection: $computer,
            options: computers.map { NessieOption($0.id, $0["label"].text) })
            .disabled(active || computers.isEmpty)
        }
        NessieFormField(
          L("Exact HTTPS sites"),
          help: L("One exact origin per line, up to 20. Redirects and other sites are not selected here.")
        ) {
          NessieTextArea("https://accounts.example.com", text: $sites)
            .textInputAutocapitalization(.never).autocorrectionDisabled().disabled(active)
        }
        Text(L("Nessie has not verified the helper yet. After requesting, open the installed Chrome extension on "
          + "this computer. If it is not installed or does not answer, cancel this five-minute request and sign "
          + "in by hand instead."))
          .nessieText(.label, .inkMuted)
        outcome
        if active {
          NessieButton(
            cancelling ? L("Cancelling…") : L("Cancel import"), destructive: true, isLoading: cancelling
          ) { Task { await cancel() } }
        }
        NessieButton(
          requesting ? L("Requesting…") : L("Request Chrome import"), variant: .primary, isLoading: requesting
        ) { Task { await create() } }
          .disabled(computer == nil || origins.isEmpty || origins.count > 20 || active)
      }
      .task { await load() }
      .task(id: request["id"].text) { await follow() }
    }
  }

  @ViewBuilder private var outcome: some View {
    if active, let expires = chatDate(request["expiresAt"].text) {
      TimelineView(.periodic(from: .now, by: 1)) { timeline in
        let left = max(0, Int(expires.timeIntervalSince(timeline.date).rounded(.up)))
        Text(String(
          format: L("Waiting for Chrome helper · expires in %@."),
          String(format: "%d:%02d", left / 60, left % 60)))
          .nessieText(.label, .ink)
      }
    }
    if request["state"].text == "imported" {
      NessieNotice(L("Selected Chrome cookies were imported into this private browser."), tone: .success)
    }
    if ["failed", "unknown"].contains(request["state"].text) {
      let code = request["errorCode"].text
      NessieNotice(
        String(
          format: L("The import did not complete%@. You can refresh after checking the helper."),
          code.isEmpty ? "" : String(format: L(" (%@)"), code)),
        tone: .danger)
    }
    if let problem { NessieNotice(problem, tone: .danger) }
  }

  private func load() async {
    do {
      let read = try await api.get("/api/v1/executors")
      guard !Task.isCancelled else { return }
      computers = read.items.filter { $0["scope"]["kind"].text == "private" && $0["status"].text == "online" }
    } catch {
      if !Task.isCancelled { problem = L("Could not complete this action. Try again.") }
    }
  }

  /// The computer answers on its own time, so an open request is read again until it settles.
  private func follow() async {
    let id = request["id"].text
    guard !id.isEmpty else { return }
    while !Task.isCancelled && api.isActive && active {
      do { try await Task.sleep(for: .seconds(2)) } catch { return }
      do {
        let read = try await api.get(Self.route + "/" + id)
        if !Task.isCancelled && read != .null { request = read }
      } catch {
        // The request is still there; the next read answers.
        continue
      }
    }
  }

  private func create() async {
    guard let computer else { return }
    requesting = true
    problem = nil
    defer { requesting = false }
    do {
      request = try await api.get(
        Self.route, "POST",
        ["agentId": agent.id, "executorId": computer, "origins": origins, "threadId": thread])
    } catch {
      problem = L("The import request failed. Check the Chrome helper and try again.")
    }
  }

  private func cancel() async {
    cancelling = true
    defer { cancelling = false }
    do {
      _ = try await api.get(Self.route + "/" + request["id"].text, "DELETE")
      request = try await api.get(Self.route + "/" + request["id"].text)
    } catch {
      problem = L("Could not complete this action. Try again.")
    }
  }
}
