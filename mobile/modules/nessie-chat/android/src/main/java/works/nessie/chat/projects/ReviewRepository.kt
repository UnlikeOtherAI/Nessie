package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val TOKEN_IN_ADDRESS = Regex("^https?://[^/]*@", RegexOption.IGNORE_CASE)
private val FULL_ADDRESS = Regex("""^(https?://|ssh://|git@)\S+""", RegexOption.IGNORE_CASE)
private val SHORT_ADDRESS = Regex("""^[\w.-]+(/[\w.-]+)+$""")

internal data class RepositoryValue(
    val address: String = "", val branch: String = "main", val host: String = "github", val token: String = "",
)

/** The repository a project has had reviewed, as the server describes it. */
internal data class SavedRepository(val host: String, val label: String, val branch: String, val hasToken: Boolean) {
    companion object {
        fun of(project: JSONObject): SavedRepository? = project.optJSONObject("repository")?.let {
            SavedRepository(it.text("host"), it.text("label"), it.text("branch"), it.optBoolean("hasToken"))
        }
    }
}

/**
 * An address a repository can be fetched from, or the `owner/name` GitHub and GitLab use for one. A token
 * inside an address would be shown wherever the address is, so it belongs in its own field.
 */
internal fun isAddress(value: RepositoryValue): Boolean {
    val given = value.address.trim()
    if (TOKEN_IN_ADDRESS.containsMatchIn(given)) return false
    return FULL_ADDRESS.containsMatchIn(given) || value.host != "git" && SHORT_ADDRESS.matches(given)
}

/** What a value still needs, against the repository reviewed so far. */
internal class RepositoryCheck(value: RepositoryValue, saved: SavedRepository?, security: Boolean) {
    /** It is not the repository that was reviewed so far, so permission is asked for. */
    val another = saved == null || saved.label != value.address.trim() || saved.host != value.host

    /** The token given for one repository is never used for another. */
    val tokenKept = saved?.hasToken == true && !another

    /** A security project's code is never public; an ordinary project's may be. */
    val tokenNeeded = security && !tokenKept
    val complete = isAddress(value) && value.branch.isNotBlank() && (!tokenNeeded || value.token.isNotBlank())
}

internal class RepositoryForm(val saved: SavedRepository?, private val security: Boolean) {
    var value by mutableStateOf(
        saved?.let { RepositoryValue(address = it.label, branch = it.branch, host = it.host) } ?: RepositoryValue(),
    )
        private set
    var allowed by mutableStateOf(false)

    val check get() = RepositoryCheck(value, saved, security)
    val ready get() = check.let { it.complete && (!it.another || allowed) }

    fun change(next: RepositoryValue) {
        if (next.address != value.address || next.host != value.host) allowed = false
        value = next
    }

    fun forgetToken() {
        value = value.copy(token = "")
    }

    fun body(): JSONObject {
        val body = JSONObject().put("branch", value.branch.trim()).put("host", value.host)
            .put("repository", value.address.trim())
        if (value.token.isNotBlank()) body.put("token", value.token.trim())
        return body
    }
}

/** Where the code is and how DeepTest may read it: the same fields wherever a repository is named. */
@Composable
internal fun RepositoryFields(session: PageSession, form: RepositoryForm, enabled: Boolean = true) {
    val value = form.value
    val check = form.check
    NessieSection(title = session.deep("new.repository.host")) {
        listOf("github", "gitlab", "git").forEach { host ->
            NessieChoiceRow(
                session.deep("host.$host"), isSelected = value.host == host,
                onClick = { form.change(value.copy(host = host)) },
                detail = session.deep("new.repository.${host}Text"), enabled = enabled,
            )
        }
    }
    NessiePageMargin {
        val label = session.deep("new.repository.address")
        NessieFormField(label, isRequired = true, help = session.deep("new.repository.addressHelp")) {
            NessieTextField(value.address, { form.change(value.copy(address = it)) }, label, enabled = enabled)
        }
    }
    SecretOnScreen(value.token.isNotEmpty())
    NessiePageMargin {
        NessieFormField(session.deep("new.repository.token"), isRequired = check.tokenNeeded) {
            NessieTextField(
                value.token, { form.change(value.copy(token = it)) }, session.deep("new.repository.token"),
                isSecure = true, enabled = enabled,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.deep("new.repository.branch"), isRequired = true) {
            NessieTextField(
                value.branch, { form.change(value.copy(branch = it)) }, session.deep("new.repository.branch"),
                enabled = enabled,
            )
        }
    }
    val note = when {
        check.tokenKept -> session.deep("repository.tokenKept")
        check.tokenNeeded -> ""
        else -> session.deep("repository.tokenOptional")
    }
    NessiePageMargin {
        NessieText(
            listOf(note, session.deep("new.repository.tokenHelp")).filter(String::isNotEmpty).joinToString(" "),
            role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
        )
    }
}

/** The fields, and the permission that a repository named for the first time needs. */
@Composable
internal fun RepositoryFormFields(session: PageSession, form: RepositoryForm, enabled: Boolean) {
    RepositoryFields(session, form, enabled)
    if (form.check.another) {
        NessieSection {
            NessieSwitchRow(
                session.deep("repository.allowed"), value = form.allowed,
                onChange = { if (enabled) form.allowed = it },
            )
        }
    }
}

internal data class InferenceOption(val id: String, val available: Boolean)

/** What is offered while DeepTest has not said: the same as when it offers no choice. */
private val DEFAULT_INFERENCE = listOf(InferenceOption("external", true), InferenceOption("nessie", false))

@Composable
internal fun readInference(session: PageSession): List<InferenceOption> {
    val read = readPage("deep-inference", 0) {
        session.projObj("$DEEP_TEST/inference").rows("options").map {
            InferenceOption(it.id, it.optBoolean("available"))
        }
    }
    return read.value?.takeIf { it.isNotEmpty() } ?: DEFAULT_INFERENCE
}

/**
 * Where a review's AI runs. It names the place and never a model: which models read the code is DeepTest's
 * to choose. A place that is not available yet stays on the list, greyed out.
 */
@Composable
internal fun InferenceChoice(
    session: PageSession, options: List<InferenceOption>, value: String, enabled: Boolean, change: (String) -> Unit,
) {
    NessieSection(title = session.deep("inference.label")) {
        options.forEach { option ->
            val text = session.deep("inference.${option.id}.text")
            NessieChoiceRow(
                session.deep("inference.${option.id}.label"), isSelected = value == option.id,
                onClick = { change(option.id) },
                detail = if (option.available) text else session.deep("inference.later", "what" to text),
                enabled = enabled && option.available,
            )
        }
    }
}
