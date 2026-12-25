package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.BitmapPainter
import org.json.JSONObject
import works.nessie.ui.*

/** One picture of a grid, read when its tile is first drawn: a team's file or one of Nessie's. */
@Composable
private fun NewsletterPictureThumbnail(
    session: PageSession, name: String, source: String, isSelected: Boolean, modifier: Modifier,
    listed: List<JSONObject>?, pick: () -> Unit,
) {
    val reader = LocalNewsletterPictures.current
    var picture by remember(source) { mutableStateOf<NessiePictureState>(NessiePictureState.Loading) }
    LaunchedEffect(source) {
        picture = reader.tile(session, source, listed)?.let { NessiePictureState.Ready(BitmapPainter(it)) }
            ?: NessiePictureState.Failed
    }
    NessiePictureTile(name, picture, pick, modifier, isSelected)
}

@Composable
private fun NewsletterTeamPictures(
    session: PageSession, pictures: List<JSONObject>, selected: String, pick: (String) -> Unit,
) {
    NessiePageMargin {
        NessiePictureGrid(pictures) { page, modifier ->
            key(page.id) {
                NewsletterPictureThumbnail(session, page.clientMarketingLabel(), "picture:${page.id}",
                    page.id == selected, modifier, pictures) { pick(page.id) }
            }
        }
    }
}

/** The team's own pictures, from its folder in Documents, with Upload, which puts the file in that folder. */
@Composable
private fun NewsletterTeamChoice(
    session: PageSession, folder: JSONObject?, pictures: List<JSONObject>?, selected: String,
    upload: NewsletterPictureUpload, pick: (String) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    if (folder == null) {
        PageNote(label("builder.pictures.noFolder"))
        return
    }
    PageNote(newsletterCopy(session, "builder.pictures.folderLine", "path" to folder.text("path")))
    upload.failure?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (pictures != null) PageNote(newsletterCount(session, "builder.pictures.count", pictures.size))
    NessiePageMargin {
        NessieButton(
            label(if (upload.uploading) "builder.pictures.uploading" else "builder.pictures.upload"), upload.start,
            variant = NessieButtonVariant.Secondary, enabled = !upload.uploading,
        )
    }
    if (pictures?.isEmpty() == true) PageNote(label("builder.pictures.empty"))
    NewsletterTeamPictures(session, pictures.orEmpty(), selected, pick)
}

/** Choose a picture, as the web's `PicturePicker` does: one of the team's own, or one of Nessie's by trade. */
@Composable
internal fun NewsletterPictureChooser(
    session: PageSession, catalogue: JSONObject, folder: JSONObject?, pictures: List<JSONObject>?,
    pictureId: String, stockId: String, upload: NewsletterPictureUpload, pick: (String, Boolean) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    var source by remember { mutableStateOf(if (stockId.isNotEmpty() && pictureId.isEmpty()) "stock" else "team") }
    var chosenIndustry by remember { mutableStateOf(stockId.substringBefore('/', "")) }
    val industries = catalogue.newsletterItems("industries").map { it.toString() }
    val industry = chosenIndustry.ifEmpty { industries.firstOrNull().orEmpty() }
    ClientMarketingChoice(label("builder.pictures.source"), source,
        listOf("team" to label("builder.pictures.team"), "stock" to label("builder.pictures.stock"))) { source = it }
    if (source == "team") {
        NewsletterTeamChoice(session, folder, pictures, pictureId, upload) { pick(it, false) }
    } else {
        ClientMarketingChoice(label("designs.brand.trade"), industry,
            industries.map { it to label("builder.pictures.industries.$it") }) { chosenIndustry = it }
        NessiePageMargin {
            NessiePictureGrid(catalogue.newsletterItems("slots").map { it.toString() }) { slot, modifier ->
                val id = "$industry/$slot"
                key(id) {
                    NewsletterPictureThumbnail(session, label("builder.pictures.slots.$slot"), "stock:$id",
                        id == stockId, modifier, null) { pick(id, true) }
                }
            }
        }
    }
}

/** One of the brand's pictures: the team's own by definition, so only its folder is offered. */
@Composable
internal fun NewsletterBrandPicture(
    session: PageSession, title: String, folder: JSONObject, pictures: List<JSONObject>?, value: String,
    changed: () -> Unit, select: (String) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    var choosing by remember { mutableStateOf(false) }
    fun pick(next: String) {
        choosing = false
        select(next)
    }
    val chosen = if (value.isEmpty()) label("designs.brand.clearPicture")
    else pictures?.firstOrNull { it.id == value }?.clientMarketingLabel().orEmpty()
    val upload = rememberNewsletterPictureUpload(session, folder, changed, ::pick)
    NessieListRow(title, subtitle = chosen, accessory = NessieRowAccessory.Chevron, onClick = { choosing = true })
    NessieSheet(title = title, isPresented = choosing, onClose = { choosing = false }) {
        if (value.isNotEmpty()) NessiePageMargin {
            NessieButton(label("designs.brand.clearPicture"), { pick("") }, variant = NessieButtonVariant.Secondary)
        }
        NewsletterTeamChoice(session, folder, pictures, value, upload, ::pick)
    }
}
