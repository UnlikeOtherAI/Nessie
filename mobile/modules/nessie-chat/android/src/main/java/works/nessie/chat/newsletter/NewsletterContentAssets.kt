package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun NewsletterContentAssets(
    session: PageSession, actions: PageActions,
    canChoose: Boolean = false, chooseFolder: (() -> Unit)? = null,
): List<JSONObject> {
    val resolver = LocalContext.current.contentResolver
    val settings = readPage("newsletter-asset-settings", actions.version) { session.get("$newsletterApi/settings") }
    if (settings.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    val value = settings.value ?: return emptyList()
    val folder = value.optJSONObject("picturesFolder")
    if (folder == null) {
        if (chooseFolder != null && !settings.failed) {
            PageButton(newsletterCopy(session, "settings.pictures.choose"), canChoose) { chooseFolder() }
        }
        return emptyList()
    }
    val space = segment(folder.text("spaceId"))
    val parent = folder.text("pageId")
    if (space.isEmpty() || segment(parent).isEmpty()) return emptyList()
    val pictures = newsletterFolderPictures(session, actions, space, parent)
    if (chooseFolder == null) return pictures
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
    return pictures
}

@Composable
internal fun newsletterFolderPictures(
    session: PageSession, actions: PageActions, space: String, parent: String,
): List<JSONObject> {
    val read = readPage(space to parent, actions.version) {
        session.page("/api/v1/knowledge/spaces/$space/page-summaries").rows("data").filter {
            it.text("kind") == "file" && it.text("parentPageId") == parent && !it.isNull("latestVersion") &&
                it.text("mime") in listOf("image/png", "image/jpeg", "image/gif", "image/webp")
        }
    }
    if (read.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    return read.value.orEmpty()
}
