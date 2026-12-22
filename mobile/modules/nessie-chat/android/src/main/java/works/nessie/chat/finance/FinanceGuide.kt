package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import works.nessie.ui.*

@Composable
internal fun FinanceBar(session: PageSession, title: String, help: Boolean) {
    val label = session.finance("common.helpRail.title")
    var visible by remember { mutableStateOf(false) }
    val actions = if (help) listOf(NessieBarAction(NessieIconName.CircleHelp, label) { visible = true }) else emptyList()
    NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") }, actions = actions)
    if (!visible || !help) return
    val topic = remember(session) { session.financeGuide() }
    val urls = LocalUriHandler.current
    NessieSheet(label, true, { visible = false }, size = NessieSheetSize.Large) {
        NessieSection(title = session.finance(topic.title)) { NessieNotice(session.finance(topic.summary)) }
        for (index in topic.groups) {
            val group = financeGuideGroups[index]
            NessieSection(title = session.finance(group.title)) {
                for ((term, meaning) in group.facts) {
                    NessieListRow(session.finance(term), subtitle = session.finance(meaning),
                        titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE)
                }
            }
        }
        NessiePageMargin {
            NessieButton(session.finance("common.helpRail.guide"), {
                urls.openUri("https://nessie.works/docs/clients#team-finance")
            })
        }
    }
}
