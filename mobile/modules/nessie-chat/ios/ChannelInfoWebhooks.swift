import SwiftUI

/// The Details screen retains the same form and one-time URL while switching sections.
@MainActor struct ChannelInfoWebhooks: View {
  struct Fields {
    fileprivate var webhooks: [ChatValue] = []
    fileprivate var webhooksLoaded = false
    fileprivate var webhookProblem: String?
    fileprivate var newWebhookName = ""
    fileprivate var webhookBusy = false
    fileprivate var revealedWebhook: (id: String, url: String)?
    fileprivate var renamingWebhook: ChatValue?
    fileprivate var renameWebhookText = ""
    fileprivate var confirmRotateWebhook: ChatValue?
    fileprivate var confirmDeleteWebhook: ChatValue?
    fileprivate var copiedURL = false
    fileprivate var copiedCurl = false

    init() {}
  }

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channelID: String
  let isRoom: Bool
  let canManage: Bool
  let isArchived: Bool
  @Binding var fields: Fields

  @MainActor private func loadWebhooks() async {
    guard isRoom, canManage else { return }
    do {
      fields.webhooks = try await api.get("/api/v1/messaging/channels/" + channelID + "/webhooks", forceNetwork: true).items
      fields.webhooksLoaded = true
      fields.webhookProblem = nil
    } catch where !Task.isCancelled {
      fields.webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      fields.webhooksLoaded = true
    } catch {}
  }

  private func showRevealedWebhook(_ result: ChatValue) {
    fields.revealedWebhook = (result["webhook"].id, result["url"].text)
    fields.copiedURL = false
    fields.copiedCurl = false
  }

  @MainActor private func createWebhook() {
    let name = fields.newWebhookName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canManage, !name.isEmpty, !fields.webhookBusy else { return }
    fields.webhookBusy = true
    fields.webhookProblem = nil
    Task {
      defer { fields.webhookBusy = false }
      do {
        let created = try await api.get("/api/v1/messaging/channels/" + channelID + "/webhooks", "POST", ["name": String(name.prefix(80))])
        fields.newWebhookName = ""
        showRevealedWebhook(created)
        await loadWebhooks()
      } catch {
        fields.webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  @MainActor private func saveWebhookRename() {
    guard let target = fields.renamingWebhook else { return }
    let name = fields.renameWebhookText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, !fields.webhookBusy else { return }
    fields.webhookBusy = true
    fields.webhookProblem = nil
    Task {
      defer { fields.webhookBusy = false }
      do {
        _ = try await api.get(
          "/api/v1/messaging/channels/" + channelID + "/webhooks/" + target.id, "PATCH",
          ["name": String(name.prefix(80))])
        fields.renamingWebhook = nil
        fields.renameWebhookText = ""
        await loadWebhooks()
      } catch {
        fields.webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  @MainActor private func rotateWebhook(_ target: ChatValue) {
    guard canManage, !fields.webhookBusy else { return }
    fields.webhookBusy = true
    fields.webhookProblem = nil
    Task {
      defer { fields.webhookBusy = false }
      do {
        let rotated = try await api.get(
          "/api/v1/messaging/channels/" + channelID + "/webhooks/" + target.id + "/new-url", "POST", [:])
        showRevealedWebhook(rotated)
        await loadWebhooks()
      } catch {
        fields.webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  @MainActor private func deleteWebhook(_ target: ChatValue) {
    guard canManage, !fields.webhookBusy else { return }
    fields.webhookBusy = true
    fields.webhookProblem = nil
    Task {
      defer { fields.webhookBusy = false }
      do {
        try await api.get("/api/v1/messaging/channels/" + channelID + "/webhooks/" + target.id, "DELETE")
        if fields.revealedWebhook?.id == target.id { fields.revealedWebhook = nil }
        await loadWebhooks()
      } catch {
        fields.webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  var body: some View {
    Form {
      if !canManage {
        Section {
          Text(L("Only members of this channel, or an organisation owner or admin, can change it."))
            .font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
      } else {
        if let revealed = fields.revealedWebhook, !revealed.url.isEmpty {
          Section(L("Webhook URL")) {
            Text(revealed.url).font(.caption.monospaced()).textSelection(.enabled).secretOnScreen()
              .listRowBackground(palette.controlSurface)
            Button(L(fields.copiedURL ? "Copied" : "Copy URL")) {
              SecretPasteboard.copy(revealed.url)
              fields.copiedURL = true
            }.listRowBackground(palette.surface)
            Button(L(fields.copiedCurl ? "Copied" : "Copy test command")) {
              SecretPasteboard.copy(
                "curl -X POST " + revealed.url + " -H 'Content-Type: application/json' -d '{\"content\":\"Hello\"}'")
              fields.copiedCurl = true
            }.listRowBackground(palette.surface)
            Button(L("Done")) { fields.revealedWebhook = nil }.listRowBackground(palette.surface)
          }
        }

        if let webhookProblem = fields.webhookProblem {
          Section {
            Text(webhookProblem).font(.footnote).foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }

        Section(L("Webhooks")) {
          if !fields.webhooksLoaded {
            ProgressView().tint(palette.link).listRowBackground(palette.surface)
          } else if fields.webhooks.isEmpty {
            Text(L("No webhooks yet.")).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            ForEach(fields.webhooks, id: \.id) { hook in
              VStack(alignment: .leading, spacing: 6) {
                if fields.renamingWebhook?.id == hook.id {
                  HStack {
                    TextField(L("Name"), text: $fields.renameWebhookText)
                    Button(L("Save")) { saveWebhookRename() }.disabled(fields.webhookBusy)
                    Button(L("Cancel")) { fields.renamingWebhook = nil }
                  }
                } else {
                  Text(hook["name"].text).font(.headline)
                }
                let hint = hook["tokenHint"].text
                let lastUsed = hook["lastUsedAt"].text.isEmpty
                  ? L("No messages yet")
                  : String(format: L("Last message %@"), palette.relative(hook["lastUsedAt"].text))
                Text((hint.isEmpty ? "" : "…" + hint + " · ") + lastUsed)
                  .font(.caption).foregroundStyle(palette.textMuted)
                if !hook["createdBy"]["name"].text.isEmpty {
                  Text(String(format: L("Added by %@"), hook["createdBy"]["name"].text))
                    .font(.caption).foregroundStyle(palette.textMuted)
                }
                HStack(spacing: 16) {
                  Button(L("Rename")) {
                    fields.renamingWebhook = hook
                    fields.renameWebhookText = hook["name"].text
                  }
                  if !isArchived {
                    Button(L("New address")) { fields.confirmRotateWebhook = hook }
                  }
                  Button(L("Delete"), role: .destructive) { fields.confirmDeleteWebhook = hook }
                }
                .font(.footnote)
                .buttonStyle(.borderless)
                .disabled(fields.webhookBusy)
              }
              .padding(.vertical, 4)
              .listRowBackground(palette.surface)
            }
          }
        }

        Section(L("Add a webhook")) {
          if isArchived {
            Text(L("This channel is archived. Restore it to add webhooks."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else if fields.webhooks.count >= 10 {
            Text(L("This channel has 10 webhooks, the most it can have. Delete one to add another."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            TextField(L("Name"), text: $fields.newWebhookName)
              .onChange(of: fields.newWebhookName) { _, next in
                if next.count > 80 { fields.newWebhookName = String(next.prefix(80)) }
              }
              .listRowBackground(palette.surface)
            Button(L("Create webhook")) { createWebhook() }
              .disabled(fields.webhookBusy || fields.newWebhookName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              .listRowBackground(palette.surface)
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .task(id: channelID + "/webhooks/" + String(canManage)) { await loadWebhooks() }
    .alert(L("Give this webhook a new address?"), isPresented: Binding(
      get: { fields.confirmRotateWebhook != nil },
      set: { if !$0 { fields.confirmRotateWebhook = nil } }
    )) {
      Button(L("New address"), role: .destructive) {
        if let target = fields.confirmRotateWebhook { rotateWebhook(target) }
        fields.confirmRotateWebhook = nil
      }
      Button(L("Cancel"), role: .cancel) { fields.confirmRotateWebhook = nil }
    } message: {
      Text(L("The current webhook URL will stop working immediately."))
    }
    .alert(L("Delete this webhook?"), isPresented: Binding(
      get: { fields.confirmDeleteWebhook != nil },
      set: { if !$0 { fields.confirmDeleteWebhook = nil } }
    )) {
      Button(L("Delete"), role: .destructive) {
        if let target = fields.confirmDeleteWebhook { deleteWebhook(target) }
        fields.confirmDeleteWebhook = nil
      }
      Button(L("Cancel"), role: .cancel) { fields.confirmDeleteWebhook = nil }
    }
  }
}
