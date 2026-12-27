import XCTest

/// Settings › Notifications › Live progress on the installed app: what is on the phone, Stop, the way to the work
/// and the switch. It is opened by the address a tap on the Live Activity hands to the app.
final class LiveProgressSettingsTests: InstalledAppCase {
    private let nothing = "Nothing is on your phone right now."

    func testLiveProgressSettings() throws {
        continueAfterFailure = false
        launchSignedIn()
        openByTap("/settings/notifications")
        answerFirstQuestions()
        let toggle = app.switches.matching(starts("Let agents show progress on my phone")).firstMatch
        for title in ["Release 2.4", "5 tickets", "Check the March totals"] {
            waitUntil(30) { [self] in stop(title).exists }
        }
        scroll(to: stop("Check the March totals"))
        XCTAssertTrue(says("Steps 4/8 · Translate the guides"), app.debugDescription)
        XCTAssertTrue(says("Tickets 2/5 · Fix the login page"), app.debugDescription)
        XCTAssertTrue(says("Tabitha · Waiting · Review"), app.debugDescription)
        capture("live-progress")

        stop("5 tickets").waitAndTap()
        waitUntil(30) { [self] in !stop("5 tickets").exists }
        XCTAssertTrue(stop("Release 2.4").isHittable, "Stop leaves the person on the page")
        capture("live-progress-stopped")

        app.buttons.matching(starts("Release 2.4")).firstMatch.waitAndTap()
        waitUntil(30) { [self] in !stop("Release 2.4").exists || !stop("Release 2.4").isHittable }
        capture("live-progress-work")

        XCUIDevice.shared.press(.home)
        openByTap("/settings/notifications")
        waitUntil(30) { [self] in stop("Release 2.4").exists }
        scroll(to: toggle)
        // The row carries the switch at its trailing edge.
        let control = toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
        control.tap()
        waitUntil(45) { [self] in says(nothing) && toggle.value as? String == "0" }
        capture("live-progress-off")
        control.tap()
        waitUntil { toggle.value as? String == "1" }
    }

    /// A fresh installation asks to send notifications, and lays the release notes over the page after the answer.
    private func answerFirstQuestions() {
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow"].firstMatch
        guard allow.waitForExistence(timeout: 10) else { return }
        allow.waitAndTap()
        guard app.staticTexts["Release notes"].firstMatch.waitForExistence(timeout: 10) else { return }
        app.buttons["Dismiss"].firstMatch.waitAndTap()
        waitUntil { [self] in !app.staticTexts["Release notes"].firstMatch.exists }
    }

    /// In short steps, so the rows above it stay in sight, and clear of the tabs.
    private func scroll(to element: XCUIElement) {
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
        for _ in 0..<30 where !element.isHittable || element.frame.midY > app.frame.height * 0.75 {
            from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.1)
        }
    }

    private func openByTap(_ path: String) {
        var address = URLComponents()
        address.scheme = "nessie"
        address.host = "live-progress"
        address.queryItems = [URLQueryItem(name: "path", value: path)]
        guard let url = address.url else { return XCTFail(path) }
        app.open(url)
    }

    private func starts(_ words: String) -> NSPredicate { NSPredicate(format: "label BEGINSWITH %@", words) }

    private func stop(_ title: String) -> XCUIElement {
        app.buttons["Take “\(title)” off your phone"].firstMatch
    }

    private func says(_ words: String) -> Bool {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.exists
    }
}
