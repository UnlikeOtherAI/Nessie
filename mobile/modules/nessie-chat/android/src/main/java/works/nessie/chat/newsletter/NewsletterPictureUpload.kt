package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject

/** Reads the team's pictures again where they are listed, after one was added. */
internal val LocalNewsletterPicturesChanged = staticCompositionLocalOf<() -> Unit> { {} }

internal class NewsletterPictureUpload(val uploading: Boolean, val failure: String?, val start: () -> Unit)

/**
 * Adds a file to the team's pictures folder, as the web's `PicturePicker` does, and answers with the new
 * picture's id. Held outside the sheet that offers it, so the file that comes back still finds it.
 */
@Composable
internal fun rememberNewsletterPictureUpload(
    session: PageSession, folder: JSONObject?, changed: () -> Unit, added: (String) -> Unit,
): NewsletterPictureUpload {
    val actions = rememberActions()
    val resolver = LocalContext.current.contentResolver
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && folder != null) actions.submitRecovering("newsletter-picture", { error ->
            newsletterCopy(session,
                if (error is IllegalArgumentException) "native.pictureLimit" else "builder.pictures.uploadFailed")
        }) {
            val file = clientsImageFile(resolver, uri, 25L * 1024 * 1024)
            val space = segment(folder.text("spaceId"))
            val page = session.upload(uri.toString(), file.name, file.mime, clientMarketingQuery(
                "/api/v1/knowledge/spaces/$space/files", "parentPageId" to folder.text("pageId"),
            ))
            changed()
            added(page.id)
        }
    }
    return NewsletterPictureUpload(actions.busy != null, actions.error) {
        picker.launch(arrayOf("image/png", "image/jpeg", "image/gif", "image/webp"))
    }
}
