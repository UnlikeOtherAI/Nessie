package works.nessie.chat

import org.json.JSONObject

/** A logo or banner: the private upload it shows and where it links. */
internal data class SignaturePicture(
    val attachmentId: String, val width: String = "120", val link: String = "", val description: String = "",
)

private val signatureLink = Regex("^(?:https?://|mailto:|tel:)\\S+$", RegexOption.IGNORE_CASE)
private val signatureColour = Regex("^#[0-9a-fA-F]{6}$")

private fun validSignatureLink(link: String): Boolean = link.isEmpty() || signatureLink.matches(link)

/** The look of a signature, as the editor holds it before it is saved. */
internal data class SignatureDesignDraft(
    val layout: String = "stacked", val accent: String? = null, val divider: Boolean = false,
    val smallPrint: String = "", val logo: SignaturePicture? = null, val banner: SignaturePicture? = null,
) {
    val valid: Boolean
        get() {
            if (accent != null && !signatureColour.matches(accent)) return false
            if (logo != null) {
                val width = logo.width.toIntOrNull() ?: return false
                if (width !in 24..300 || !validSignatureLink(logo.link)) return false
            }
            if (banner != null && !validSignatureLink(banner.link)) return false
            return smallPrint.length <= 2000
        }

    val hasPicture: Boolean get() = logo != null || banner != null

    fun json(): JSONObject = appsBody(
        "layout" to layout, "divider" to divider, "smallPrint" to smallPrint, "accentColor" to accent,
        "logo" to logo?.let {
            appsBody(
                "attachmentId" to it.attachmentId, "width" to (it.width.toIntOrNull() ?: 0),
                "link" to it.link.ifEmpty { null },
            )
        },
        "banner" to banner?.let {
            appsBody(
                "attachmentId" to it.attachmentId, "description" to it.description,
                "link" to it.link.ifEmpty { null },
            )
        },
    )

    companion object {
        fun of(design: JSONObject?): SignatureDesignDraft? {
            if (design == null) return null
            return SignatureDesignDraft(
                layout = design.appsText("layout") ?: "stacked",
                accent = design.appsText("accentColor"),
                divider = design.optBoolean("divider"),
                smallPrint = design.text("smallPrint"),
                logo = design.optJSONObject("logo")?.let {
                    SignaturePicture(
                        it.text("attachmentId"), width = it.optInt("width").toString(), link = it.text("link"),
                    )
                },
                banner = design.optJSONObject("banner")?.let {
                    SignaturePicture(
                        it.text("attachmentId"), link = it.text("link"), description = it.text("description"),
                    )
                },
            )
        }
    }
}

/** The four designs a signature can start from. */
internal enum class SignatureStart {
    Simple, LogoLeft, Banner, Compact;

    val sample: String
        get() = if (this == Compact) "**{FULL_NAME}**\n{EMAIL}" else "**{FULL_NAME}**\n{POSITION}\n{EMAIL}"

    fun name(session: AdminSession): String = when (this) {
        Simple -> session.adminText("emailSignatures.design.simple")
        LogoLeft -> session.adminText("emailSignatures.design.logoLeft")
        Banner -> session.adminText("emailSignatures.design.withBanner")
        Compact -> session.adminText("emailSignatures.design.compact")
    }

    fun applied(design: SignatureDesignDraft): SignatureDesignDraft = design.copy(
        layout = if (this == LogoLeft) "sideBySide" else "stacked",
        accent = if (this == Banner) "#285d9a" else null,
        divider = this == Simple || this == Banner,
    )
}
