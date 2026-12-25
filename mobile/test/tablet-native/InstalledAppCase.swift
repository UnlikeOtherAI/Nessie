import XCTest

/// The installed app against the loopback fixture, signed in the way a person signs in.
/// `create-ios-project.mjs` puts this file in front of every journey and names `fixtureSignInCode`.
class InstalledAppCase: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")

    private var codeDoor: XCUIElement { app.buttons["One-off login code"].firstMatch }

    /// The parts of the shell only a signed-in person sees: the phone's tabs, the unfolded phone's rail,
    /// and either list of the iPad's leading column.
    private var isSignedIn: Bool {
        app.tabBars.firstMatch.exists || app.descendants(matching: .any).matching(NSPredicate(format:
            "identifier BEGINSWITH 'duo-tab-' OR identifier BEGINSWITH 'nessie.interface.menu.'"
                + " OR identifier == 'nessie.interface.sections' OR identifier == 'nessie.interface.navigation'"
                + " OR identifier == 'nessie.channels.home'"
        )).firstMatch.exists
    }

    func launchSignedIn(_ arguments: [String] = []) {
        app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB"] + arguments
        app.launch()
        signInIfNeeded()
    }

    /// The sign-in stays in the Keychain, so only the first journey after an installation meets the screen.
    func signInIfNeeded() {
        waitUntil(90) { [self] in isSignedIn || codeDoor.exists }
        if isSignedIn { return }
        for _ in 0..<6 where !codeDoor.isHittable { app.swipeUp() }
        codeDoor.waitAndTap()
        let code = app.secureTextFields["One-off login code"].firstMatch
        code.waitAndTap()
        code.typeText(fixtureSignInCode)
        waitUntil { [self] in hittable("Sign in") != nil }
        hittable("Sign in")?.tap()
        waitUntil(60) { [self] in isSignedIn }
    }

    func waitUntil(_ seconds: TimeInterval = 15, _ ready: @escaping () -> Bool) {
        let met = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in ready() }, object: app)
        XCTAssertEqual(XCTWaiter.wait(for: [met], timeout: seconds), .completed, app.debugDescription)
    }

    /// The button of this name a person can press now. A screen under the current one may hold another.
    func hittable(_ title: String) -> XCUIElement? {
        app.buttons.matching(identifier: title).allElementsBoundByIndex.first { $0.isHittable }
    }

    /// The tab of this name at the bottom of the screen.
    func tabButton(_ title: String) -> XCUIElement? {
        app.buttons.matching(identifier: title).allElementsBoundByIndex.first {
            $0.isHittable && $0.frame.midY > app.frame.height * 0.8
        }
    }

    func waitForTabs(inOrder titles: [String]) {
        waitUntil(90) { [self] in
            let tabs = titles.compactMap { tabButton($0) }
            return tabs.count == titles.count
                && zip(tabs, tabs.dropFirst()).allSatisfy { $0.0.frame.midX < $0.1.frame.midX }
        }
    }

    func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    func capture(_ name: String) {
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
    }
}

extension XCUIElement {
    func waitAndTap() {
        let tappable = NSPredicate { [self] _, _ in exists && isHittable && isEnabled }
        let ready = XCTNSPredicateExpectation(predicate: tappable, object: self)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 15), .completed)
        tap()
    }
}
