import XCTest

/// Project shortcuts keep their own icons in the tab bar and open their project.
final class NativeTabletTests: InstalledAppCase {
    func testProjectIcons() throws {
        continueAfterFailure = false
        launchSignedIn()
        waitForTabs(inOrder: ["Website launch", "Design system", "Internal tools", "Channels", "More"])
        capture("native-project-icons")
        try XCTUnwrap(tabButton("Design system")).tap()
        XCTAssertTrue(element("nessie.native.projects").waitForExistence(timeout: 30), app.debugDescription)
        waitUntil(30) { [self] in
            app.staticTexts.matching(identifier: "Design system").allElementsBoundByIndex.contains {
                $0.isHittable && $0.frame.midY < app.frame.height * 0.5
            }
        }
        capture("native-project-icons-selected")
        XCTAssertNotNil(tabButton("More"), app.debugDescription)
    }
}
