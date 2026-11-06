import XCTest

final class NativeTabletTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func account() -> XCUIElement? {
        app.buttons.matching(identifier: "Account menu").allElementsBoundByIndex.first { $0.isHittable }
    }

    private func orient(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let landscape = orientation == .landscapeLeft || orientation == .landscapeRight
        let resized = NSPredicate { [self] _, _ in (app.frame.width > app.frame.height) == landscape }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: resized, evaluatedWith: app)], timeout: 15), .completed)
    }

    func testTabletUserMenu() throws {
        try checkTabletUserMenu([.portrait])
    }

    func testTabletLandscapeMenu() throws {
        try checkTabletUserMenu([.landscapeLeft])
    }

    private func checkTabletUserMenu(_ orientations: [UIDeviceOrientation]) throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app.launch()
        let retry = app.buttons["Retry"]
        if retry.waitForExistence(timeout: 5) { retry.tap() }
        let ready = NSPredicate { [self] _, _ in account() != nil }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: ready, evaluatedWith: app)], timeout: 90), .completed, app.debugDescription)
        for orientation in orientations {
            orient(orientation)
            let button = try XCTUnwrap(account())
            XCTAssertGreaterThan(button.frame.midX, app.frame.width * 0.7)
            XCTAssertLessThan(button.frame.midY, 140)
            XCTAssertEqual(app.buttons.matching(identifier: "Account menu").allElementsBoundByIndex.filter { $0.isHittable }.count, 1)
            button.tap()
            let signOut = app.buttons["Sign out"]
            XCTAssertTrue(signOut.waitForExistence(timeout: 10))
            capture(orientation == .portrait ? "tablet-menu-portrait" : "tablet-menu-landscape")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.6)).tap()
            XCTAssertFalse(signOut.isHittable)
            XCTAssertTrue(app.webViews.staticTexts["Agents"].firstMatch.waitForExistence(timeout: 10))
            capture(orientation == .portrait ? "tablet-portrait" : "tablet-landscape")
        }
        XCUIDevice.shared.orientation = .portrait
    }

    func testPhoneTabs() {
        continueAfterFailure = false
        app.launch()
        let projects = app.buttons["Projects"]
        XCTAssertTrue(projects.waitForExistence(timeout: 90))
        XCTAssertGreaterThan(projects.frame.midY, app.frame.height * 0.8)
        capture("phone-tabs")
    }

    func testCaptureBase() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app.launch()
        let baseAccount = app.descendants(matching: .any).matching(identifier: "Account menu").firstMatch
        let ready = NSPredicate { _, _ in baseAccount.exists && baseAccount.isHittable }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: ready, evaluatedWith: app)], timeout: 90), .completed, app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Agents"].firstMatch.waitForExistence(timeout: 10))
        for orientation in [UIDeviceOrientation.portrait] {
            orient(orientation)
            capture(orientation == .portrait ? "tablet-before-portrait" : "tablet-before-landscape")
            baseAccount.tap()
            XCTAssertTrue(app.buttons["Sign out"].waitForExistence(timeout: 10))
            capture(orientation == .portrait ? "tablet-before-menu-portrait" : "tablet-before-menu-landscape")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.6)).tap()
        }
        XCUIDevice.shared.orientation = .portrait
    }
}
