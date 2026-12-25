package works.nessie.chat

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

private val signaturePictureTypes = arrayOf("image/png", "image/jpeg", "image/webp", "image/gif")
private const val SIGNATURE_PICTURE_LIMIT = 500_000L

private val signatureExactKeyboard =
    KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)

/** Layout, accent, pictures and small print of a signature. */
@Composable
internal fun SignatureAppearanceFields(
    session: AdminSession, design: SignatureDesignDraft, onChange: (SignatureDesignDraft) -> Unit,
    onInlineImage: (String) -> Unit, disabled: Boolean,
) {
    val accentName = session.adminText("emailSignatures.design.accent")
    AppsStack {
        SignaturePictureUpload(
            session, signaturePictureTitle(session, "inline", present = false), disabled, onInlineImage,
        )
        if (!disabled) {
            NessiePageMargin {
                NessieSegmentedControl(
                    session.adminText("emailSignatures.design.layout"), design.layout,
                    { onChange(design.copy(layout = it)) },
                    listOf(
                        NessieOption("stacked", session.adminText("emailSignatures.design.stacked")),
                        NessieOption("sideBySide", session.adminText("emailSignatures.design.sideBySide")),
                    ),
                )
            }
        }
        NessieSection {
            NessieSwitchRow(
                accentName, design.accent != null,
                { if (!disabled) onChange(design.copy(accent = if (it) "#285d9a" else null)) },
            )
            NessieSwitchRow(
                session.adminText("emailSignatures.design.divider"), design.divider,
                { if (!disabled) onChange(design.copy(divider = it)) },
            )
        }
        design.accent?.let { accent ->
            SignatureExactField(accentName, accent, disabled) { onChange(design.copy(accent = it)) }
        }
        SignatureLogoControls(session, design, onChange, disabled)
        SignatureBannerControls(session, design, onChange, disabled)
        NessiePageMargin {
            NessieFormField(session.adminText("emailSignatures.design.smallPrint")) {
                NessieTextArea(
                    design.smallPrint, { onChange(design.copy(smallPrint = it)) }, placeholder = "",
                    minLines = 2, maxLines = 6, enabled = !disabled,
                )
            }
        }
    }
}

@Composable
private fun SignatureExactField(label: String, value: String, disabled: Boolean, onValue: (String) -> Unit) {
    NessiePageMargin {
        NessieFormField(label) {
            NessieTextField(
                value, onValue, placeholder = "", enabled = !disabled, keyboardOptions = signatureExactKeyboard,
            )
        }
    }
}

private fun signaturePictureName(session: AdminSession, kind: String): String = when (kind) {
    "logo" -> session.adminText("emailSignatures.design.logo")
    "banner" -> session.adminText("emailSignatures.design.banner")
    else -> session.adminText("common.attachmentImage.image")
}

private fun signaturePictureTitle(session: AdminSession, kind: String, present: Boolean): String {
    val picture = signaturePictureName(session, kind)
    return if (present) {
        session.adminText("emailSignatures.design.replacePicture", "picture" to picture)
    } else {
        session.adminText("emailSignatures.design.uploadPicture", "picture" to picture)
    }
}

@Composable
private fun SignatureLogoControls(
    session: AdminSession, design: SignatureDesignDraft, onChange: (SignatureDesignDraft) -> Unit,
    disabled: Boolean,
) {
    val logo = design.logo
    SignaturePictureUpload(
        session, signaturePictureTitle(session, "logo", present = logo != null), disabled,
    ) { id -> onChange(design.copy(logo = logo?.copy(attachmentId = id) ?: SignaturePicture(id))) }
    if (logo == null) return
    AppsAction(
        session.adminText(
            "emailSignatures.design.removePicture", "picture" to signaturePictureName(session, "logo"),
        ),
        disabled = disabled,
    ) { onChange(design.copy(logo = null)) }
    SignatureExactField(session.adminText("emailSignatures.design.logoWidth"), logo.width, disabled) {
        onChange(design.copy(logo = logo.copy(width = it)))
    }
    SignatureExactField(session.adminText("emailSignatures.design.logoLink"), logo.link, disabled) {
        onChange(design.copy(logo = logo.copy(link = it)))
    }
}

@Composable
private fun SignatureBannerControls(
    session: AdminSession, design: SignatureDesignDraft, onChange: (SignatureDesignDraft) -> Unit,
    disabled: Boolean,
) {
    val banner = design.banner
    SignaturePictureUpload(
        session, signaturePictureTitle(session, "banner", present = banner != null), disabled,
    ) { id -> onChange(design.copy(banner = banner?.copy(attachmentId = id) ?: SignaturePicture(id))) }
    if (banner == null) return
    AppsAction(
        session.adminText(
            "emailSignatures.design.removePicture", "picture" to signaturePictureName(session, "banner"),
        ),
        disabled = disabled,
    ) { onChange(design.copy(banner = null)) }
    SignatureExactField(session.adminText("emailSignatures.design.bannerLink"), banner.link, disabled) {
        onChange(design.copy(banner = banner.copy(link = it)))
    }
    SignatureExactField(
        session.adminText("emailSignatures.design.bannerDescription"), banner.description, disabled,
    ) { onChange(design.copy(banner = banner.copy(description = it))) }
}

/** Picking one picture and uploading it privately, at most 500 KB. */
@Composable
private fun SignaturePictureUpload(
    session: AdminSession, title: String, disabled: Boolean, onUploaded: (String) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    val uploaded by rememberUpdatedState(onUploaded)
    var picked by remember { mutableStateOf<Uri?>(null) }
    var failed by remember { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) picked = uri
    }
    LaunchedEffect(picked) {
        val uri = picked ?: return@LaunchedEffect
        failed = false
        try {
            val (name, mime) = withContext(Dispatchers.IO) {
                val columns = arrayOf(OpenableColumns.DISPLAY_NAME)
                val found = resolver.query(uri, columns, null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }
                found.orEmpty().ifEmpty { "image.png" } to (resolver.getType(uri) ?: "image/png")
            }
            val answer = session.page.upload(uri.toString(), name, mime, maxBytes = SIGNATURE_PICTURE_LIMIT)
            if (answer.id.isEmpty()) failed = true else uploaded(answer.id)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        } finally {
            picked = null
        }
    }
    AppsAction(
        if (picked != null) session.adminText("emailSignatures.design.uploading") else title,
        disabled = disabled || picked != null,
    ) { picker.launch(signaturePictureTypes) }
    if (failed) {
        AppsFailure(
            session.adminText("emailSignatures.design.uploadError") + " " +
                session.adminText("emailSignatures.design.pictureTooLarge", "max" to "500"),
        )
    }
}
