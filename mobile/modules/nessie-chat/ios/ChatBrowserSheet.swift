import NessieUI
import SwiftUI

private struct DeviceBrowserKey: EnvironmentKey {
  static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
  /// Asks the app to show the browser on this device. The page's picker offers the same.
  var openDeviceBrowser: (() -> Void)? {
    get { self[DeviceBrowserKey.self] }
    set { self[DeviceBrowserKey.self] = newValue }
  }
}

/// Choose which of the person's own browsers (a signed-in Nessie desktop, or an open Kelpie) takes this
/// conversation's messages, see what those browsers are doing for this conversation, stop it, and open the page
/// that manages them. The choice rides on each message as its browser, and clears when the screen closes.
/// Everything is read through the selected team's own access: the lists, the Stop and the settings page are the
/// ones the web composer uses (`/api/v1/integrations/kelpie/devices`, `/api/v1/integrations/kelpie/jobs`, Settings → Accounts → Browsers).
@MainActor struct ChatBrowserSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.openDeviceBrowser) private var openDeviceBrowser
  let api: ChatAPI
  let model: ChatComposerModel
  /// The conversation whose browser activity is shown; activity belongs to it and to the selected team.
  let thread: String
  let navigate: (String) -> Void
  let close: () -> Void
  @State private var devices: [ChatValue] = []
  @State private var jobs: [ChatValue] = []
  @State private var loaded = false
  @State private var devicesFailed = false
  @State private var jobsFailed = false
  @State private var attempt = 0
  @State private var stopping: Set<String> = []
  @State private var actionError: String?

  private static let working = ["queued", "accepted", "progress"]
  private var hasActivity: Bool { UUID(uuidString: thread) != nil }
  private var failed: Bool { devicesFailed || jobsFailed }

  private func platform(_ id: String) -> String {
    switch id {
    case "macos": "macOS"
    case "windows": "Windows"
    case "linux": "Linux"
    case "ios": "iOS"
    case "android": "Android"
    default: id
    }
  }

  private func status(_ id: String) -> String {
    switch id {
    case "standby": L("Available to open")
    case "ready": L("Ready")
    case "paused": L("Paused")
    case "signed_out": L("Signed out")
    case "offline": L("Offline")
    default: L("Disconnected")
    }
  }

  private func operation(_ id: String) -> String {
    switch id {
    case "present": L("Open browser window")
    case "tabs": L("List tabs")
    case "open": L("Open a page")
    case "navigate": L("Navigate")
    case "snapshot": L("Read a page")
    case "click": L("Click")
    case "type": L("Type")
    case "scroll": L("Scroll")
    case "back": L("Go back")
    case "forward": L("Go forward")
    case "reload": L("Reload")
    case "extract": L("Extract with local AI")
    default: L("Browser")
    }
  }

  private func jobState(_ job: ChatValue) -> String {
    let state = job["state"].text
    if job["cancelling"].yes || stopping.contains(job.id), Self.working.contains(state) { return L("Stopping…") }
    switch state {
    case "queued": return L("Queued")
    case "accepted", "progress": return L("Working")
    case "completed": return L("Completed")
    case "failed": return L("Failed")
    case "cancelled": return L("Stopped")
    default: return L("Expired")
    }
  }

  /// The lists change as browsers come and go and as the agent works, so they are read again while the sheet is open.
  private func watch() async {
    var retry = failed
    while !Task.isCancelled && api.isActive {
      if !retry || devicesFailed {
        do {
          let next = try await api.get("/api/v1/integrations/kelpie/devices").items
          guard !Task.isCancelled else { return }
          devices = next
          devicesFailed = false
        } catch {
          guard !Task.isCancelled else { return }
          devices = []
          devicesFailed = true
        }
      }
      if hasActivity && (!retry || jobsFailed) { await readJobs() }
      guard !Task.isCancelled else { return }
      retry = false
      loaded = true
      do { try await Task.sleep(for: .seconds(5)) } catch { return }
    }
  }

  private func readJobs() async {
    do {
      let next = try await api.get("/api/v1/integrations/kelpie/jobs?threadId=" + thread).items
      guard !Task.isCancelled else { return }
      jobs = next
      jobsFailed = false
    } catch {
      guard !Task.isCancelled else { return }
      jobs = []
      jobsFailed = true
    }
  }

  private func stop(_ job: ChatValue) {
    guard !stopping.contains(job.id) else { return }
    stopping.insert(job.id)
    actionError = nil
    Task {
      defer { stopping.remove(job.id) }
      do {
        try await api.get("/api/v1/integrations/kelpie/jobs/" + job.id, "DELETE")
        await readJobs()
      } catch where api.isActive && !(error is CancellationError) {
        actionError = L("Could not complete this action. Try again.")
      } catch {}
    }
  }

  private func manage() {
    close()
    navigate("/settings/accounts?tab=browsers")
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          Text(L("Choose the browser for messages you send in this conversation. The agent can control its visible tabs; local extraction needs a ready text model."))
            .font(.footnote).foregroundStyle(palette.textMuted)
        }.listRowBackground(palette.surface)
        if api.nativeBrowserClientID != nil, let openDeviceBrowser {
          Section {
            Button(L("Open browser on this device")) {
              close()
              openDeviceBrowser()
            }.frame(minHeight: 44)
          }.listRowBackground(palette.controlSurface)
        }
        if loaded && failed {
          NessieErrorState(
            devicesFailed ? L("Could not load your browsers. Try again.") : L("kelpie.activityLoadFailed"),
            layout: .inline
          ) { attempt += 1 }
          .listRowBackground(palette.surface)
        }
        if let actionError {
          Text(actionError).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface)
        }
        devicesSection
        if hasActivity && (!failed || !jobs.isEmpty) { activitySection }
        Section {
          Button(action: manage) {
            HStack {
              Text(L("Manage your browsers")).foregroundStyle(palette.link)
              Spacer()
              Image(systemName: "chevron.right").font(.caption).foregroundStyle(palette.textMuted)
            }.frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain)
        }.listRowBackground(palette.controlSurface)
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .navigationTitle(L("Choose a browser")).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done"), action: close) } }
    }
    .tint(palette.link).task(id: attempt) { await watch() }
    .presentationDetents([.medium, .large]).presentationBackground(palette.surface)
  }

  @ViewBuilder private var devicesSection: some View {
    Section(L("Your browsers")) {
      if !loaded {
        ProgressView().tint(palette.link)
      } else if devices.isEmpty && !failed {
        Text(L("Sign in to Nessie on a Mac or Windows PC and leave the app open, or open Kelpie with the same account."))
          .font(.footnote).foregroundStyle(palette.textMuted)
      }
      ForEach(devices, id: \.id) { device in
        let usable = ["standby", "ready"].contains(device["status"].text)
        let chosen = model.browser?.id == device.id
        Button {
          model.browser = .init(id: device.id, label: device.label)
          close()
        } label: {
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(device.label).foregroundStyle(palette.text)
              let model = device["modelReady"].yes
                ? "kelpie.aiReady" : device["modelInstalled"].yes ? "kelpie.aiLoading" : "kelpie.aiAbsent"
              let facts = [platform(device["platform"].text), status(device["status"].text), L(model)]
              Text(facts.joined(separator: " · "))
                .font(.caption).foregroundStyle(palette.textMuted)
            }
            Spacer()
            if chosen { Image(systemName: "checkmark").foregroundStyle(palette.contentAccent) }
          }.frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(!usable).opacity(usable ? 1 : 0.5)
        .accessibilityLabel(L("Use") + " " + device.label)
      }
      if model.browser != nil {
        Button(L("Clear browser choice")) {
          model.browser = nil
          close()
        }
      }
    }.listRowBackground(palette.controlSurface)
  }

  @ViewBuilder private var activitySection: some View {
    Section(L("Activity in this conversation")) {
      if !loaded {
        ProgressView().tint(palette.link)
      } else if jobs.isEmpty {
        Text(L("No recent browser activity in this team.")).font(.footnote).foregroundStyle(palette.textMuted)
      }
      ForEach(jobs, id: \.id) { job in
        let running = Self.working.contains(job["state"].text)
        let stoppable = running && !job["cancelling"].yes && !stopping.contains(job.id)
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            Text(operation(job["operation"].text)).foregroundStyle(palette.text)
            Text(devices.first { $0.id == job["deviceId"].text }?.label ?? L("Browser"))
              .font(.caption).foregroundStyle(palette.textMuted)
            Text(jobState(job)).font(.caption).foregroundStyle(palette.textMuted)
          }
          Spacer()
          if running {
            Button(L("Stop")) { stop(job) }
              .buttonStyle(.borderless).disabled(!stoppable).frame(minWidth: 44, minHeight: 44)
              .accessibilityLabel(String(format: L("Stop %@"), operation(job["operation"].text)))
          }
        }.frame(minHeight: 44)
      }
    }.listRowBackground(palette.controlSurface)
  }
}
