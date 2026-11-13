import UIKit
import SwiftUI

// The keyboard never opens the microphone or loads the model. Its only durable
// access is a read-only connection to the containing app's migrated database.
final class DictationKeyboard: UIInputViewController {
    private let stack = UIStackView()
    private var storage: NDStorage?
    private var refresh: Timer?
    private var lastHistory = ""
    private var host: UIHostingController<AnyView>?
    private let history = UIStackView()
    private func copy(_ key: String) -> String { NSLocalizedString(key, comment: "") }
    override func viewDidLoad() {
        super.viewDidLoad()
        stack.axis = .vertical; stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -8)
        ])
        // SwiftUI Link is a public URL-opening control. If iOS declines the
        // handoff, the adjacent instruction still gives a manual route. No
        // UIApplication responder traversal or private host-app identification.
        let scheme = Bundle.main.object(forInfoDictionaryKey: "NessieDictationScheme") as? String ?? "nessie"
        if let url = URL(string: "\(scheme)://dictation") {
            let link = UIHostingController(rootView: AnyView(Link(copy("dictate"), destination: url).padding()))
            addChild(link); stack.addArrangedSubview(link.view); link.didMove(toParent: self); host = link
        }
        let help = UILabel(); help.text = copy("handoff"); help.numberOfLines = 0
        help.font = .preferredFont(forTextStyle: .footnote); stack.addArrangedSubview(help)
        history.axis = .vertical; history.spacing = 4; stack.addArrangedSubview(history)
        let controls = UIStackView(); controls.distribution = .fillEqually
        let next = UIButton(type: .system); next.setTitle("🌐", for: .normal)
        next.accessibilityLabel = copy("next")
        next.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)
        controls.addArrangedSubview(next)
        for (title, action) in [("␣", #selector(space)), ("⌫", #selector(backspace)), ("↵", #selector(newline))] {
            let button = UIButton(type: .system); button.setTitle(title, for: .normal)
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            button.addTarget(self, action: action, for: .touchUpInside); controls.addArrangedSubview(button)
        }
        stack.addArrangedSubview(controls)
    }
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated); update()
        refresh = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.update() }
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated); refresh?.invalidate(); refresh = nil; storage = nil
    }
    private func update() {
        guard hasFullAccess,
              let group = Bundle.main.object(forInfoDictionaryKey: "NessieDictationAppGroup") as? String,
              let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
            showMessage(copy("access")); return
        }
        if storage == nil { storage = NDStorage(path: root.appendingPathComponent("dictation.sqlite3").path, readOnly: true) }
        guard let preferences = storage?.request("settings", value: "", session: ""),
              let bytes = preferences.data(using: .utf8),
              let settings = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any] else {
            showMessage(copy("open")); return
        }
        if settings["retainHistory"] as? Bool == false { showMessage(copy("historyOff")); return }
        guard let json = storage?.request("history", value: "", session: ""), let data = json.data(using: .utf8),
              let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else {
            showMessage(copy("open")); return
        }
        guard json != lastHistory else { return }
        lastHistory = json; clear()
        if rows.isEmpty { showMessage(copy("open")); return }
        for row in rows.prefix(3) {
            guard let text = row["text"] as? String else { continue }
            let button = UIButton(type: .system)
            button.setTitle(text, for: .normal); button.titleLabel?.numberOfLines = 2
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            button.addAction(UIAction { [weak self] _ in self?.textDocumentProxy.insertText(text) }, for: .touchUpInside)
            history.addArrangedSubview(button)
        }
    }
    private func clear() { history.arrangedSubviews.forEach { $0.removeFromSuperview() } }
    private func showMessage(_ value: String) {
        guard lastHistory != value else { return }; lastHistory = value; clear()
        let label = UILabel(); label.text = value; label.numberOfLines = 0
        label.font = .preferredFont(forTextStyle: .footnote); history.addArrangedSubview(label)
    }
    @objc private func space() { textDocumentProxy.insertText(" ") }
    @objc private func backspace() { textDocumentProxy.deleteBackward() }
    @objc private func newline() { textDocumentProxy.insertText("\n") }
}
