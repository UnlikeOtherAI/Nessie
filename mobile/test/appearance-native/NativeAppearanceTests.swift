import XCTest

/// Reorders the tabs on the native Appearance page. Each run changes the fixture: start the server again before it.
final class NativeTabletTests: InstalledAppCase {
    private let project = "Website launch"
    private var page: XCUIElement { element("nessie.native.admin") }

    private func beginning(_ label: String, in root: XCUIElement) -> XCUIElement {
        root.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    private func openSections() {
        let account = app.buttons.matching(NSPredicate(format:
            "identifier == 'nessie.channels.account' OR label == 'Open account'"))
        waitUntil(30) { account.allElementsBoundByIndex.contains { $0.isHittable } }
        account.allElementsBoundByIndex.first { $0.isHittable }?.tap()
        beginning("Your settings", in: app).waitAndTap()
        let appearance = beginning("Appearance", in: app)
        XCTAssertTrue(appearance.waitForExistence(timeout: 20), app.debugDescription)
        for _ in 0..<6 where !appearance.isHittable { app.swipeUp() }
        appearance.waitAndTap()
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        page.buttons["Sections"].firstMatch.waitAndTap()
    }

    private func height(of section: String) -> CGFloat? {
        let row = page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", section)).firstMatch
        return row.exists ? row.frame.midY : nil
    }

    /// The More button that stands in the row of this section.
    private func more(of section: String) -> XCUIElement? {
        guard let middle = height(of: section) else { return nil }
        return page.buttons.matching(identifier: "More").allElementsBoundByIndex.first {
            $0.isHittable && abs($0.frame.midY - middle) < 24
        }
    }

    private func choose(_ command: String, for section: String) {
        // The rows have no More button while a change is saved.
        waitUntil(30) { [self] in page.buttons["More"].firstMatch.exists }
        for _ in 0..<6 where more(of: section) == nil { page.swipeUp() }
        for _ in 0..<12 where more(of: section) == nil { page.swipeDown() }
        more(of: section)?.tap()
        app.buttons[command].firstMatch.waitAndTap()
    }

    private func isFirst(_ section: String, before other: String) -> Bool {
        guard let first = height(of: section), let second = height(of: other) else { return false }
        return first < second
    }

    func testAppearanceNativeTabs() throws {
        continueAfterFailure = false
        launchSignedIn()
        waitForTabs(inOrder: ["Admin", "Channels", "Clients", "Projects", "More"])
        openSections()
        capture("native-before-reorder")
        choose("Move Clients up", for: "Clients")
        waitForTabs(inOrder: ["Admin", "Clients", "Channels", "Projects", "More"])
        capture("native-after-reorder")

        let add = page.buttons["Add project"].firstMatch
        for _ in 0..<6 where !add.isHittable { page.swipeDown() }
        add.waitAndTap()
        beginning(project, in: app).waitAndTap()
        XCTAssertTrue(app.textFields["Search projects"].firstMatch.waitForNonExistence(timeout: 15))
        // A new shortcut starts below the others.
        for _ in 0..<12 where !isFirst(project, before: "Admin") {
            let before = height(of: project)
            choose("Move \(project) up", for: project)
            waitUntil(30) { [self] in height(of: project) != before }
        }
        waitForTabs(inOrder: [project, "Admin", "Clients", "Channels", "More"])
        capture("native-project-shortcut")

        try XCTUnwrap(tabButton(project)).tap()
        waitUntil(30) { [self] in
            app.staticTexts.matching(identifier: project).allElementsBoundByIndex.contains {
                $0.isHittable && $0.frame.midY < app.frame.height * 0.5
            }
        }
        XCTAssertTrue(element("nessie.native.projects").exists, app.debugDescription)
        XCTAssertNotNil(hittable("Board"), app.debugDescription)
        XCTAssertNotNil(tabButton("More"))
        capture("native-project-opened")
    }
}
