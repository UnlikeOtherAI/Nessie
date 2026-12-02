import SwiftUI

/// Choose which of the person's own browsers (a signed-in Nessie desktop, or an open Kelpie) takes this
/// conversation's messages. The choice rides on each message as its browser, and clears when the screen closes.
@MainActor struct ChatBrowserSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let model: ChatComposerModel
  let close: () -> Void
  @State private var devices: [ChatValue] = []
  @State private var loaded = false
  @State private var failed = false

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

  /// The list changes as browsers come and go, so it is read again while the sheet is open.
  private func watch() async {
    while !Task.isCancelled && api.isActive {
      do {
        devices = try await api.get("/api/kelpie/devices").items
        failed = false
      } catch where !Task.isCancelled {
        failed = true
      } catch {}
      loaded = true
      do { try await Task.sleep(for: .seconds(5)) } catch { return }
    }
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          Text(L("Choose the browser for messages you send in this conversation. The agent can control its visible tabs; local extraction needs a ready text model."))
            .font(.footnote).foregroundStyle(palette.textMuted)
        }.listRowBackground(palette.surface)
        if failed {
          Text(L("Could not load your browsers. Try again.")).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
        Section(L("Your browsers")) {
          if !loaded {
            ProgressView().tint(palette.link)
          } else if devices.isEmpty {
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
                  Text(platform(device["platform"].text) + " · " + status(device["status"].text))
                    .font(.caption).foregroundStyle(palette.textMuted)
                }
                Spacer()
                if chosen { Image(systemName: "checkmark").foregroundStyle(palette.contentAccent) }
              }.frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(!usable).opacity(usable ? 1 : 0.5)
            .accessibilityLabel(L("Use") + " " + device.label)
          }
        }.listRowBackground(palette.controlSurface)
        if model.browser != nil {
          Button(L("Clear browser choice")) {
            model.browser = nil
            close()
          }.listRowBackground(palette.controlSurface)
        }
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .navigationTitle(L("Choose a browser")).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done"), action: close) } }
    }
    .tint(palette.link).task { await watch() }
    .presentationDetents([.medium, .large]).presentationBackground(palette.surface)
  }
}
