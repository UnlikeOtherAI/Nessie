import UIKit
import SwiftUI

private struct DictationLaunch: View {
    @Environment(\.openURL) private var openURL
    let begin: () -> URL?
    var body: some View {
        Button {
            if let url = begin() { openURL(url) }
        } label: {
            Label(NSLocalizedString("dictate", comment: ""), systemImage: "mic.fill")
                .font(.headline).frame(maxWidth: .infinity, minHeight: 44)
        }.buttonStyle(.borderedProminent).tint(.primary)
    }
}

/// The containing app owns the microphone, including during an explicit background session.
final class DictationKeyboard: UIInputViewController {
    private let stack = UIStackView()
    private let message = UILabel()
    private let result = UIButton(type: .system)
    private let audioAction = UIButton(type: .system)
    private let endSession = UIButton(type: .system)
    private var audio: KeyboardAudioSession?
    private let discard = UIButton(type: .system)
    private let keys = KeyboardKeys()
    private var refresh: Timer?
    private var host: UIHostingController<DictationLaunch>?
    private var delivery: KeyboardDelivery?
    private func text(_ key: String) -> String { NSLocalizedString(key, comment: "") }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground
        stack.axis = .vertical; stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 6),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -6),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -4)
        ])
        let launch = UIHostingController(rootView: DictationLaunch(begin: { [weak self] in self?.begin() }))
        launch.view.backgroundColor = .clear
        addChild(launch); stack.addArrangedSubview(launch.view); launch.didMove(toParent: self); host = launch
        message.font = .preferredFont(forTextStyle: .footnote)
        message.adjustsFontForContentSizeCategory = true
        message.numberOfLines = 3; message.textAlignment = .center
        stack.addArrangedSubview(message)
        for button in [audioAction, endSession] {
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
            button.titleLabel?.adjustsFontForContentSizeCategory = true
            stack.addArrangedSubview(button)
        }
        audioAction.addTarget(self, action: #selector(controlAudio), for: .touchUpInside)
        endSession.setTitle(text("sessionEnd"), for: .normal)
        endSession.addTarget(self, action: #selector(endAudio), for: .touchUpInside)
        result.titleLabel?.numberOfLines = 2
        result.titleLabel?.font = .preferredFont(forTextStyle: .body)
        result.titleLabel?.adjustsFontForContentSizeCategory = true
        result.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        result.backgroundColor = .secondarySystemGroupedBackground; result.layer.cornerRadius = 8
        result.accessibilityHint = text("insertHint")
        result.addTarget(self, action: #selector(insertResult), for: .touchUpInside)
        stack.addArrangedSubview(result)
        discard.setTitle(text("cancel"), for: .normal)
        discard.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        discard.addTarget(self, action: #selector(cancel), for: .touchUpInside)
        stack.addArrangedSubview(discard)
        keys.insert = { [weak self] in self?.textDocumentProxy.insertText($0) }
        keys.delete = { [weak self] in self?.textDocumentProxy.deleteBackward() }
        keys.dismiss = { [weak self] in self?.dismissKeyboard() }
        keys.configureGlobe = { [weak self] button in
            button.addTarget(self, action: #selector(UIInputViewController.handleInputModeList(from:with:)),
                             for: .allTouchEvents)
        }
        stack.addArrangedSubview(keys)
    }
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        refresh?.invalidate(); update()
        refresh = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.update() }
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        refresh?.invalidate(); refresh = nil; keys.stopRepeating()
        delivery = nil; result.setTitle(nil, for: .normal)
    }
    private func begin() -> URL? {
        guard hasFullAccess, let store = KeyboardHandoff.shared() else { message.text = text("access"); return nil }
        do {
            let value = try store.begin()
            update()
            let scheme = Bundle.main.object(forInfoDictionaryKey: "NessieDictationScheme") as? String ?? "nessie"
            return URL(string: "\(scheme)://dictation?keyboard=\(value.id)")
        } catch { message.text = text("unavailable"); return nil }
    }
    private func update() {
        delivery = nil; audio = nil
        if hasFullAccess {
            do {
                delivery = try KeyboardHandoff.shared()?.current()
                audio = try KeyboardHandoff.shared()?.audioSession()
                message.text = text(delivery?.phase == "ready" ? "ready" : delivery?.phase == "empty" ? "empty"
                    : delivery == nil ? "handoff" : "waiting")
            } catch { message.text = text("unavailable") }
        } else { message.text = text("access") }
        result.isHidden = delivery?.phase != "ready"
        result.setTitle(delivery?.text, for: .normal)
        discard.isHidden = delivery == nil
        host?.view.isHidden = delivery != nil || audio != nil
        audioAction.isHidden = audio == nil || delivery?.phase == "ready" || delivery?.phase == "empty"
        endSession.isHidden = audio == nil
        if let audio {
            let phase = audio.phase
            audioAction.isEnabled = audio.command == nil && phase != "processing"
            audioAction.setTitle(text(phase == "recording" ? "sessionFinish" : "sessionRecord"), for: .normal)
            if delivery?.phase != "ready" && delivery?.phase != "empty" {
                let key = phase == "processing" ? "sessionProcessing" : phase == "recording" ? "sessionRecording"
                    : phase == "failed" ? "sessionFailed" : "sessionIdle"
                message.text = text(key).replacingOccurrences(of: "{seconds}", with:
                    String(max(0, Int(audio.expires - Date().timeIntervalSince1970))))
            }
        }
    }
    @objc private func insertResult() {
        guard hasFullAccess, let id = delivery?.id else { update(); return }
        do {
            if let value = try KeyboardHandoff.shared()?.consume(id) {
                textDocumentProxy.insertText(value)
                UIAccessibility.post(notification: .announcement, argument: text("inserted"))
            }
            update()
        } catch { message.text = text("unavailable") }
    }
    @objc private func controlAudio() {
        guard hasFullAccess, let audio else { update(); return }
        do {
            try KeyboardHandoff.shared()?.command(audio.phase == "recording" ? "stop" : "start")
            update()
        } catch { message.text = text("unavailable") }
    }
    @objc private func endAudio() {
        guard hasFullAccess else { update(); return }
        do { try KeyboardHandoff.shared()?.command("end"); update() } catch { message.text = text("unavailable") }
    }
    @objc private func cancel() {
        guard hasFullAccess, let id = delivery?.id else { update(); return }
        do {
            if audio != nil { try KeyboardHandoff.shared()?.command("cancel") }
            try KeyboardHandoff.shared()?.cancel(id); update()
        } catch { message.text = text("unavailable") }
    }
}
