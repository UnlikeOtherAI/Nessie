import XCTest

final class NativeTabletTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")

    private func nativeButton(_ title: String) -> XCUIElement? {
        app.buttons.matching(identifier: title).allElementsBoundByIndex.first {
            $0.isHittable && $0.frame.midY > app.frame.height * 0.8
        }
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testProjectIcons() throws {
        continueAfterFailure = false
        app.launch()
        let retry = app.buttons["Retry"]
        if retry.waitForExistence(timeout: 3) { retry.tap() }
        let update = app.buttons["Update"]
        if update.waitForExistence(timeout: 8), update.isHittable { update.tap() }
        if !app.buttons["Reorder Design system"].waitForExistence(timeout: 12) {
            try XCTUnwrap(nativeButton("More")).tap()
            let admin = app.descendants(matching: .any).matching(identifier: "Admin")
                .allElementsBoundByIndex.first { $0.isHittable }
            try XCTUnwrap(admin).tap()
            let appearance = app.links.matching(NSPredicate(format: "label BEGINSWITH %@", "Appearance")).firstMatch
            XCTAssertTrue(appearance.waitForExistence(timeout: 20), app.debugDescription)
            if !appearance.isHittable { app.swipeUp() }
            appearance.tap()
            app.buttons["Sections"].tap()
        }
        let titles = ["Website launch", "Design system", "Internal tools", "Channels", "More"]
        let ready = NSPredicate { [self] _, _ in
            let buttons = titles.compactMap { nativeButton($0) }
            return buttons.count == titles.count && zip(buttons, buttons.dropFirst()).allSatisfy {
                $0.0.frame.midX < $0.1.frame.midX
            } && app.buttons["Reorder Design system"].exists
        }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: ready, evaluatedWith: app)], timeout: 90), .completed,
                       app.debugDescription)
        capture("native-project-icons")
        try XCTUnwrap(nativeButton("Design system")).tap()
        let settings = app.links.matching(NSPredicate(format: "label BEGINSWITH %@", "Settings ")).firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 30), app.debugDescription)
        capture("native-project-icons-selected")
        XCTAssertTrue(try XCTUnwrap(nativeButton("More")).isHittable)
    }
}
