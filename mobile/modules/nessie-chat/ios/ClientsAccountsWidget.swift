import SwiftUI

struct AccountsWidget: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var drafts: [String: String] = [:]
  @State private var rotate = false
  @State private var remove = false
  @State private var latest: ChatValue?
  private var path: String { "/api/v1/comms/website-chat/" + endpoint.id }

  private func patch(_ widget: ChatValue, _ fields: [String: Any]) {
    action.run {
      var body = fields
      body["revision"] = widget["revision"].count
      let updated: ChatValue
      do {
        updated = try await api.get(path, "PATCH", body)
      } catch {
        if let current = try? await api.get(path), !Task.isCancelled { latest = current }
        throw error
      }
      try Task.checkCancellation()
      latest = updated
      if fields["label"] != nil { reload() }
    }
  }

  private func field(_ title: String, value: String, save: @escaping (String) -> Void) -> some View {
    let binding = Binding(get: { drafts[title] ?? value }, set: { drafts[title] = $0 })
    return VStack(alignment: .leading) {
      Text(accountsText(title)).font(.caption)
      TextField(accountsText(title), text: binding, axis: .vertical)
      if binding.wrappedValue != value {
        Button(accountsText("common.save")) { save(binding.wrappedValue) }
      }
    }
  }
  private func pick(_ title: String, choices: [String], prefix: String, value: String, save: @escaping (String) -> Void) -> some View {
    Picker(accountsText(title), selection: Binding(get: { value }, set: save)) {
      ForEach(choices, id: \.self) { Text(accountsText(prefix + $0)).tag($0) }
    }
  }

  @ViewBuilder private func appearance(_ w: ChatValue) -> some View {
    let a = w["appearance"]
    Section(accountsText("web.look.title")) {
      field("web.page.rename", value: w.label) { patch(w, ["label": $0]) }
      ForEach(["label", "title", "welcome", "accent"], id: \.self) { key in
        let title = ["title": "panelTitle", "accent": "colour"][key] ?? key
        field("web.look." + title, value: a[key].text) { patch(w, ["appearance": [key: $0]]) }
      }
      pick("web.look.corner", choices: ["bottom-left", "bottom-right"], prefix: "web.look.corners.", value: a["position"].text) {
        patch(w, ["appearance": ["position": $0]])
      }
      pick("web.look.shape", choices: ["circle", "rounded", "pill"], prefix: "web.look.shapes.", value: a["shape"].text) {
        patch(w, ["appearance": ["shape": $0]])
      }
      pick("web.look.size", choices: ["small", "medium", "large"], prefix: "web.look.sizes.", value: a["size"].text) {
        patch(w, ["appearance": ["size": $0]])
      }
      pick("web.look.theme", choices: ["auto", "light", "dark"], prefix: "web.look.themes.", value: a["theme"].text) {
        patch(w, ["appearance": ["theme": $0]])
      }
      Picker(accountsText("web.look.language"), selection: Binding(get: { a["language"].text },
        set: { patch(w, ["appearance": ["language": $0]]) })) {
          Text(accountsText("web.look.languageAuto")).tag("auto")
          ForEach(["en-GB", "en-US", "cs", "de", "es", "fr", "it"], id: \.self) {
            Text(accountsText("web.look.languages." + $0)).tag($0)
          }
        }
      pick("web.look.mark", choices: ["chat", "help", "message", "sparkle", "headset", "wave"],
        prefix: "web.look.marks.", value: a["icon"]["name"].text) {
          patch(w, ["appearance": ["icon": ["kind": "mark", "name": $0]]])
        }
      field("web.look.emoji", value: a["icon"]["emoji"].text) { emoji in
        patch(w, ["appearance": ["icon": emoji.isEmpty ? ["kind": "mark", "name": "chat"] : ["kind": "emoji", "emoji": emoji]]])
      }
      Stepper(accountsText("web.look.offset") + " · " + String(a["offset"].count), value: Binding(
        get: { a["offset"].count }, set: { patch(w, ["appearance": ["offset": $0]]) }), in: 8...64)
      Toggle(accountsText("web.look.poweredBy"), isOn: Binding(get: { a["poweredBy"].yes },
        set: { patch(w, ["appearance": ["poweredBy": $0]]) }))
      let devices = a["devices"].items.map(\.text)
      ForEach(["mobile", "tablet", "desktop"], id: \.self) { device in
        Toggle(accountsText("web.look.device." + device), isOn: Binding(get: { devices.contains(device) }, set: { enabled in
          patch(w, ["appearance": ["devices": devices.filter { $0 != device } + (enabled ? [device] : [])]])
        }))
      }
    }
  }
  @ViewBuilder private func answers(_ w: ChatValue) -> some View {
    Section(accountsText("web.answers.title")) {
      if endpoint["canManageAgents"].yes {
        AccountsLoad(load: { try await api.get(accountsAPI + "/" + endpoint.id + "/agents") }) { result in
          if !result["agents"].items.contains(where: { ["auto", "draft"].contains($0["mode"].text) }) {
            Button(accountsText("web.answers.support.add")) {
              action.run {
                try await api.get(path + "/support", "POST", [:])
                try Task.checkCancellation()
                reload()
              }
            }
          }
        }
        AccountsLoad(load: { try await api.get(path + "/folder-candidates") }) { data in
          let ids = w["answerSources"].items.map { $0["spaceId"].text }
          let candidates = w["answerSources"].items + data["spaces"].items.filter { !ids.contains($0["spaceId"].text) }
          ForEach(candidates, id: \.self) { space in
            let id = space["spaceId"].text
            Toggle(space.label, isOn: Binding(get: { ids.contains(id) }, set: { enabled in
              let selected = ids.filter { $0 != id } + (enabled ? [id] : [])
              patch(w, ["answerSources": selected.map { ["spaceId": $0] }])
            }))
          }
        }
      } else {
        ForEach(w["answerSources"].items, id: \.self) { Text($0.label) }
      }
    }
  }

  @ViewBuilder private func install(_ w: ChatValue) -> some View {
    let snippet = "<script src=\"" + w["scriptUrl"].text + "\" data-key=\"" + w["key"].text + "\" async></script>"
    Section(accountsText("web.install.title")) {
      Text(snippet).font(.footnote.monospaced()).textSelection(.enabled)
      ShareLink(item: snippet)
      Button(accountsText("web.install.rotate"), role: .destructive) { rotate = true }
        .confirmationDialog(accountsText("web.install.rotateTitle"), isPresented: $rotate, titleVisibility: .visible) {
          Button(accountsText("web.install.rotateConfirm"), role: .destructive) {
            action.run {
              try await api.get(path + "/key", "POST", [:])
              try Task.checkCancellation()
              reload()
            }
          }
        } message: { Text(accountsText("web.install.rotateBody")) }
      Button(accountsText("web.remove.action"), role: .destructive) { remove = true }
        .confirmationDialog(accountsText("web.remove.title", ["label": w.label]), isPresented: $remove, titleVisibility: .visible) {
          Button(accountsText("web.remove.confirm"), role: .destructive) {
            action.run {
              try await api.get(path, "DELETE", ["remove": true])
              try Task.checkCancellation()
              navigate(accountsHome)
            }
          }
        } message: { Text(accountsText("web.remove.body", ["label": w.label])) }
    }
  }

  var body: some View {
    if endpoint["canManage"].yes {
      AccountsLoad(load: { try await api.get(path) }) { original in
        let w = latest ?? original
        AccountsWidgetPreview(widget: w)
        appearance(w)
        AccountsWidgetLanguages(widget: w) { patch(w, ["appearance": ["localization": $0]]) }
        Section(accountsText("web.intake.title")) {
          ForEach(["name", "email"], id: \.self) { key in
            pick("web.intake." + key, choices: ["off", "optional", "required"], prefix: "web.intake.asks.", value: w["intake"][key].text) {
              patch(w, ["intake": [key: $0]])
            }
          }
          let consent = w["intake"]["consent"]
          Toggle(accountsText("web.intake.consent"), isOn: Binding(get: { consent["required"].yes }, set: {
            changeConsent(w, "required", $0)
          }))
          if consent["required"].yes {
            field("web.intake.consentText", value: consent["text"].text) { changeConsent(w, "text", $0) }
            field("web.intake.consentUrl", value: consent["url"].text) { changeConsent(w, "url", $0.isEmpty ? NSNull() as Any : $0) }
          }
        }
        answers(w)
        AccountsPeople(api: api, endpoint: endpoint, reload: reload)
        Section(accountsText("web.limits.title")) {
          field("web.limits.autoRepliesPerDay", value: String(w["limits"]["autoRepliesPerDay"].count)) {
            guard let n = Int($0), (1...10000).contains(n) else { action.error = accountsText("web.limits.autoRepliesRule"); return }
            patch(w, ["limits": ["autoRepliesPerDay": n]])
          }
          field("web.limits.domains", value: w["limits"]["allowedDomains"].items.map(\.text).joined(separator: "\n")) { text in
            patch(w, ["limits": ["allowedDomains": text.split(whereSeparator: \.isWhitespace).map(String.init)]])
          }
          Toggle(accountsText("web.limits.pause"), isOn: Binding(get: { w["limits"]["autoRepliesPaused"].yes },
            set: { patch(w, ["limits": ["autoRepliesPaused": $0]]) }))
          Toggle(accountsText("web.install.shown"), isOn: Binding(get: { !w["limits"]["hiddenOnWebsites"].yes },
            set: { patch(w, ["limits": ["hiddenOnWebsites": !$0]]) }))
        }
        install(w)
      }.disabled(action.busy)
      if let error = action.error { Text(error) }
    }
  }
  private func changeConsent(_ w: ChatValue, _ field: String, _ value: Any) {
    var consent = accountsJSON(w["intake"]["consent"]) as? [String: Any] ?? [:]
    consent[field] = value
    patch(w, ["intake": ["consent": consent]])
  }
}
