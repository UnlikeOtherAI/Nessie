import UIKit

/// Plain typing remains usable with Full Access off. No keystrokes are stored.
final class KeyboardKeys: UIStackView {
    var insert: ((String) -> Void)?
    var delete: (() -> Void)?
    var configureGlobe: ((UIButton) -> Void)? { didSet { rebuild() } }
    var dismiss: (() -> Void)?
    private var mode = 0
    private var shifted = false
    private var lockedShift = false
    private var lastShift = Date.distantPast
    private var deletion: Timer?
    private func text(_ key: String) -> String { NSLocalizedString(key, comment: "") }
    init() {
        super.init(frame: .zero)
        axis = .vertical; spacing = 6
        rebuild()
    }
    required init(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    func stopRepeating() { deletion?.invalidate(); deletion = nil }
    private func key(_ title: String, label: String? = nil, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.accessibilityLabel = label ?? title
        button.titleLabel?.font = .systemFont(ofSize: title.count == 1 ? 22 : 15)
        button.backgroundColor = .secondarySystemGroupedBackground
        button.layer.cornerRadius = 7
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }
    private func row() -> UIStackView {
        let value = UIStackView(); value.spacing = 5; value.distribution = .fillEqually
        addArrangedSubview(value); return value
    }
    private func rebuild() {
        stopRepeating()
        arrangedSubviews.forEach { $0.removeFromSuperview() }
        let letters = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
        let numbers = ["1234567890", "-/:;()$&@\"", ".,?!'"]
        let symbols = ["[]{}#%^*+=", "_\\|~<>€£¥•", ".,?!'"]
        for (index, characters) in (mode == 0 ? letters : mode == 1 ? numbers : symbols).enumerated() {
            let line = row()
            if index == 2 {
                let title = mode == 0 ? (lockedShift ? "⇪" : "⇧") : (mode == 1 ? "#+=" : "123")
                let label = text(mode == 0 ? "shift" : mode == 1 ? "symbols" : "numbers")
                line.addArrangedSubview(key(title, label: label) { [weak self] in
                    guard let self else { return }
                    if self.mode == 0 {
                        self.lockedShift = Date().timeIntervalSince(self.lastShift) < 0.35
                        self.shifted = self.lockedShift || !self.shifted
                        self.lastShift = Date()
                    } else { self.mode = self.mode == 1 ? 2 : 1 }
                    self.rebuild()
                })
            }
            for character in characters {
                let value = shifted && mode == 0 ? String(character).uppercased() : String(character)
                let button = key(value) { [weak self] in
                    self?.insert?(value)
                    if self?.lockedShift == false && self?.shifted == true {
                        self?.shifted = false; self?.rebuild()
                    }
                }
                let accents: [String: String] = ["a": "áàâäãå", "c": "čç", "d": "ď", "e": "éěèêë",
                    "i": "íìîï", "n": "ñň", "o": "óòôöõ", "r": "ř", "s": "šß",
                    "t": "ť", "u": "úůùûü", "y": "ýÿ", "z": "ž"]
                if mode == 0, let variants = accents[String(character)] {
                    button.menu = UIMenu(children: variants.map { accent in
                        let value = shifted ? String(accent).uppercased() : String(accent)
                        return UIAction(title: value) { [weak self] _ in self?.insert?(value) }
                    })
                }
                line.addArrangedSubview(button)
            }
            if index == 2 {
                let backspace = key("⌫", label: text("delete")) { [weak self] in self?.delete?() }
                backspace.addGestureRecognizer(
                    UILongPressGestureRecognizer(target: self, action: #selector(repeatDelete)))
                line.addArrangedSubview(backspace)
            }
        }
        let bottom = row()
        let modeKey = mode == 0 ? "numbers" : "letters"
        bottom.addArrangedSubview(key(mode == 0 ? "123" : "ABC", label: text(modeKey)) { [weak self] in
            guard let self else { return }; self.mode = self.mode == 0 ? 1 : 0; self.rebuild()
        })
        let globe = key("◎", label: text("next")) {}
        configureGlobe?(globe)
        bottom.addArrangedSubview(globe)
        bottom.addArrangedSubview(key(text("space")) { [weak self] in self?.insert?(" ") })
        bottom.addArrangedSubview(key("↵", label: text("return")) { [weak self] in self?.insert?("\n") })
        bottom.addArrangedSubview(key("⌄", label: text("hide")) { [weak self] in self?.dismiss?() })
    }
    @objc private func repeatDelete(_ gesture: UILongPressGestureRecognizer) {
        if gesture.state == .began {
            delete?()
            deletion = Timer.scheduledTimer(withTimeInterval: 0.09, repeats: true) { [weak self] _ in self?.delete?() }
        } else if gesture.state != .changed { stopRepeating() }
    }
}
