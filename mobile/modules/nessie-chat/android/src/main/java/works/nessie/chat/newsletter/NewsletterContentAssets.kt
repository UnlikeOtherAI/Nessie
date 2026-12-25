package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The team folder's pictures, or null while they are being read; a team with no folder has none. */
@Composable
internal fun NewsletterContentAssets(
    session: PageSession, actions: PageActions,
    canChoose: Boolean = false, chooseFolder: (() -> Unit)? = null,
): List<JSONObject>? {
    val settings = readPage("newsletter-asset-settings", actions.version) { session.get("$newsletterApi/settings") }
    if (settings.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    val value = settings.value ?: return null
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
    return newsletterFolderPictures(session, actions, space, parent)
}

@Composable
internal fun newsletterFolderPictures(
    session: PageSession, actions: PageActions, space: String, parent: String,
): List<JSONObject>? {
    val read = readPage(space to parent, actions.version) { newsletterFolderFiles(session, space, parent) }
    if (read.failed) NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
    return read.value
}

/** The pictures in a folder of the team's Documents: only the kinds an email can show. */
internal suspend fun newsletterFolderFiles(session: PageSession, space: String, parent: String): List<JSONObject> =
    session.page("/api/v1/knowledge/spaces/$space/page-summaries").rows("data").filter {
        it.text("kind") == "file" && it.text("parentPageId") == parent && !it.isNull("latestVersion") &&
            it.text("mime") in listOf("image/png", "image/jpeg", "image/gif", "image/webp")
    }
