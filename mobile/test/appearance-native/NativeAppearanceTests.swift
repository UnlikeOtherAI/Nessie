import XCTest

final class NativeTabletTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func nativeButton(_ title: String) -> XCUIElement? {
        app.buttons.matching(identifier: title).allElementsBoundByIndex.first {
            $0.isHittable && $0.frame.midY > app.frame.height * 0.8
        }
    }

    private func waitForOrder(_ titles: [String]) {
        let ready = NSPredicate { [self] _, _ in
            let buttons = titles.compactMap { nativeButton($0) }
            return buttons.count == titles.count && zip(buttons, buttons.dropFirst()).allSatisfy { pair in
                pair.0.frame.midX < pair.1.frame.midX
            }
        }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: ready, evaluatedWith: app)], timeout: 90), .completed,
                       app.debugDescription)
    }

    func testAppearanceNativeTabs() throws {
        continueAfterFailure = false
        app.launch()
        let retry = app.buttons["Retry"]
        if retry.waitForExistence(timeout: 3) { retry.tap() }
        XCTAssertTrue(app.buttons["Admin"].waitForExistence(timeout: 90))
        let remove = app.buttons["Remove Website launch shortcut"]
        if remove.exists { remove.tap() }
        if let clients = nativeButton("Clients"), let channels = nativeButton("Channels"),
           clients.frame.midX < channels.frame.midX {
            app.buttons["Move Channels up"].tap()
        }
        waitForOrder(["Admin", "Channels", "Clients", "Projects", "More"])
        capture("native-before-reorder")
        let move = app.buttons["Move Clients up"]
        XCTAssertTrue(move.waitForExistence(timeout: 30))
        move.tap()
        waitForOrder(["Admin", "Clients", "Channels", "Projects", "More"])
        capture("native-after-reorder")
        app.buttons["Add project"].tap()
        let choose = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Choose a project")).firstMatch
        XCTAssertTrue(choose.waitForExistence(timeout: 15))
        choose.tap()
        let option = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Website launch")).allElementsBoundByIndex.first {
            $0.isHittable
        }
        try XCTUnwrap(option).tap()
        app.buttons["Add shortcut"].tap()
        let up = app.buttons["Move Website launch up"]
        XCTAssertTrue(up.waitForExistence(timeout: 30))
        for step in 0..<6 {
            XCTAssertTrue(up.isEnabled)
            up.tap()
            if step < 5 {
                let saved = NSPredicate { _, _ in up.isEnabled }
                XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: saved, evaluatedWith: app)], timeout: 15), .completed)
            }
        }
        waitForOrder(["Website launch", "Admin", "Clients", "Channels", "More"])
        capture("native-project-shortcut")
        try XCTUnwrap(nativeButton("Website launch")).tap()
        XCTAssertTrue(try XCTUnwrap(nativeButton("More")).isHittable)
        let opened = NSPredicate { [self] _, _ in
            app.staticTexts.matching(identifier: "Website launch").allElementsBoundByIndex.contains {
                $0.isHittable && $0.frame.midY < 200
            }
        }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: opened, evaluatedWith: app)], timeout: 30), .completed)
        let documents = app.links.matching(NSPredicate(format: "label CONTAINS %@",
            "The knowledge this project writes down and searches.")).firstMatch
        XCTAssertTrue(documents.waitForExistence(timeout: 30), app.debugDescription)
        capture("native-project-opened")
    }
}
