package works.nessie.chat

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** A picture that travels inside the document, decoded on this device. Nothing is fetched to draw it. */
@Composable
internal fun DocsPicture(session: PageSession, source: String, alternate: String) {
    var image by remember(source) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(source) { mutableStateOf(false) }
    var attempt by remember(source) { mutableIntStateOf(0) }
    LaunchedEffect(source, attempt) {
        val decoded = readingImage(source, allowRemote = false, edge = 1600)
        if (decoded != null) image = decoded else failed = true
    }
    NessieAttachmentPreview(
        alternate, image, session.docs("state.loading"), Modifier.fillMaxWidth(),
        error = session.docs("picture.notShown").takeIf { failed },
        onRetry = {
            image = null
            failed = false
            attempt++
        },
    )
}

/** A dashboard widget the page refers to. The widget itself is drawn on its dashboard; this is the way there. */
@Composable
internal fun DocsEmbed(session: PageSession, identifier: String, open: (DocsDestination) -> Unit) {
    var projection by remember(identifier) { mutableStateOf<JSONObject?>(null) }
    var unavailable by remember(identifier) { mutableStateOf(false) }
    val grant = LocalGrantRevision.current
    LaunchedEffect(identifier, grant) {
        try {
            val answer = session.projObj("/api/v1/integrations/dashboard-embeds/${segment(identifier)}")
            if (answer.optBoolean("visible")) projection = answer.obj("projection") else unavailable = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            unavailable = true
        }
    }
    val shown = projection
    NessieCard(Modifier.fillMaxWidth()) {
        NessieCardHeader(
            shown?.obj("definition")?.obj("presentation")?.text("title") ?: session.docs("widget.title"),
        )
        when {
            shown != null -> {
                val state = shown.text("state").ifEmpty { "loading" }
                NessiePill(session.docs("widget.state.$state"), tone = NessieTone.Neutral)
                val project = segment(shown.text("projectId"))
                val dashboard = "/projects/$project/dashboards/${segment(shown.text("dashboardId"))}"
                NessieLink(session.docs("widget.openDashboard"), { open(DocsDestination.Address(dashboard)) },
                    icon = NessieIconName.ExternalLink)
            }
            unavailable -> NessieText(session.docs("widget.unavailable"), color = NessieColorRole.InkMuted)
            else -> NessieSpinner()
        }
    }
}
