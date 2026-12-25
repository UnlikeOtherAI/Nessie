package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import works.nessie.ui.*

/** The written help of a screen: what the web's help rail says, in the same words and order. */
@Composable
internal fun PageHelpText(copy: PageCopy, help: PageHelp) {
    val urls = LocalUriHandler.current
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s24)) {
        for (passage in help.passages) {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieText(passage.title, role = NessieTextRole.Heading, isHeading = true)
                for (text in passage.text) HelpWords(text)
                for (point in passage.points) Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                    point.icon?.let { NessieIcon(it, color = NessieColorRole.InkSubtle) }
                    HelpWords(point.text, Modifier.weight(1f))
                }
                for ((index, step) in passage.steps.withIndex()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                        NessieText("${index + 1}.")
                        HelpWords(step, Modifier.weight(1f))
                    }
                }
                for (text in passage.after) HelpWords(text)
                for (term in passage.terms) Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
                    NessieText(term.term, role = NessieTextRole.BodyStrong)
                    HelpWords(term.meaning)
                }
            }
        }
        if (help.guide.isNotEmpty()) {
            NessieButton(copy.assistant("helpRail.guide"), { runCatching { urls.openUri(help.guide) } },
                icon = NessieIconName.ExternalLink)
        }
    }
}

@Composable
private fun HelpWords(text: String, modifier: Modifier = Modifier) =
    NessieRichText(remember(text) { helpRuns(text) }, modifier, selectable = true, onLink = {})

/** The words mark what matters with `<strong>`, and nothing else. */
internal fun helpRuns(text: String): List<NessieRichRun> =
    text.split("<strong>").flatMapIndexed { index, part ->
        if (index == 0) return@flatMapIndexed listOf(NessieRichRun(part))
        listOf(NessieRichRun(part.substringBefore("</strong>"), bold = true),
            NessieRichRun(part.substringAfter("</strong>", "")))
    }.filter { it.text.isNotEmpty() }
