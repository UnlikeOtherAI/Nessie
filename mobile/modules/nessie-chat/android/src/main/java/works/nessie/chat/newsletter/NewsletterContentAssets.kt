package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun NewsletterContentAssets(
    session: PageSession, actions: PageActions, allowUpload: Boolean,
): List<JSONObject> {
    val resolver = LocalContext.current.contentResolver
    val settings = readPage("newsletter-asset-settings", actions.version) { session.get("$newsletterApi/settings") }
    if (settings.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    val folder = settings.value?.obj("picturesFolder") ?: return emptyList()
    val space = segment(folder.text("spaceId"))
    val parent = folder.text("pageId")
    if (space.isEmpty() || segment(parent).isEmpty()) return emptyList()
    val read = readPage(space to parent, actions.version) {
        session.page("/api/v1/knowledge/spaces/$space/page-summaries").rows("data").filter {
            it.text("kind") == "file" && it.text("parentPageId") == parent && !it.isNull("latestVersion") &&
                it.text("mime") in listOf("image/png", "image/jpeg", "image/gif", "image/webp")
        }
    }
    if (read.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    if (!allowUpload) return read.value.orEmpty()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.submit("newsletter-picture", newsletterCopy(session, "native.pictureLimit")) {
            val file = clientsImageFile(resolver, uri, 25L * 1024 * 1024)
            session.upload(uri.toString(), file.name, file.mime, clientMarketingQuery(
                "/api/v1/knowledge/spaces/$space/files", "parentPageId" to parent,
            ))
            actions.refresh()
        }
    }
    PageButton(newsletterCopy(session, "builder.pictures.upload"), actions.busy == null) {
        picker.launch(arrayOf("image/png", "image/jpeg", "image/gif", "image/webp"))
    }
    return read.value.orEmpty()
}
