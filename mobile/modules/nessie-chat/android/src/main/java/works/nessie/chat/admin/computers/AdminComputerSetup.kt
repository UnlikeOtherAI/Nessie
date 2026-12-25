package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

private const val RELEASES = "https://github.com/UnlikeOtherAI/nessie-computer/releases/latest/download/"

/** How to put Nessie Computer on a machine: the words, the downloads and the guide. */
@Composable
internal fun AdminComputerSetup(session: AdminSession) {
    val intro = listOf(
        session.adminText("computersHome.install.intro.lead"),
        adminComputerPlain(session.adminText("computersHome.install.intro.app")),
        session.adminText("computersHome.install.intro.choose"),
        session.adminText("computersHome.install.phone"),
    ).joinToString("\n\n")
    NessieSection {
        NessieListRow(
            session.adminText("computersHome.steps.install"), subtitle = intro, titleLines = 4, subtitleLines = 30,
        )
        AdminComputerLink(
            session, session.adminText("computersHome.download.mac.label"),
            session.adminText("computersHome.download.mac.requirement"),
            "${RELEASES}Nessie-Computer-macOS-Apple-Silicon.dmg",
        )
        AdminComputerLink(
            session, session.adminText("computersHome.download.windows.label"),
            session.adminText("computersHome.download.windows.requirement"),
            "${RELEASES}Nessie-Computer-Windows-x64.msi",
        )
        AdminComputerLink(
            session, session.adminText("computersHome.download.page"), null, "https://nessie.works/download#computer",
        )
        AdminComputerLink(
            session, session.adminText("computersHome.add.installed.guide"), null,
            "https://nessie.works/docs/executor-setup",
        )
    }
}

@Composable
private fun AdminComputerLink(session: AdminSession, title: String, detail: String?, url: String) {
    NessieListRow(
        title, subtitle = detail, accessory = NessieRowAccessory.Chevron, titleLines = 3, subtitleLines = 4,
        onClick = { session.openExternal(url) },
    )
}
