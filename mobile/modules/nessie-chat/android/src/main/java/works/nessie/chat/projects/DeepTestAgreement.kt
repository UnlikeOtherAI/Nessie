package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The organisation's agreement in full, and at its end the signature. Anybody may read it; somebody whose
 * identity is verified may sign it.
 */
@Composable
internal fun DeepTestAgreement(
    session: PageSession, actions: PageActions, access: JSONObject, document: JSONObject, verifyFirst: () -> Unit,
) {
    val organisation = access.text("organisation")
    val agreement = access.obj("agreement")
    val signed = agreement.text("state") == "signed"
    NessieSection {
        NessieListRow(
            organisation,
            subtitle = session.deep(
                "agreement.version", "version" to document.text("version"),
                "date" to session.copy.date(document.text("revisedAt")),
            ),
            accessory = NessieRowAccessory.Pill(
                session.deep(if (signed) "agreement.stateSigned" else "agreement.stateUnsigned"),
                if (signed) NessieTone.Success else NessieTone.Neutral,
            ),
        )
    }
    NessiePageMargin {
        NessieNotice(
            session.deep("agreement.description", "organisation" to organisation) + " " +
                session.deep("agreement.readsOnly"),
        )
    }
    if (document.optBoolean("draft")) {
        NessiePageMargin { NessieNotice(session.deep("agreement.draft"), tone = NessieTone.Warning) }
    }
    document.rows("sections").forEachIndexed { index, section ->
        NessiePageMargin {
            NessieCard {
                NessieCardHeader("${index + 1}. ${section.text("title")}")
                section.words("paragraphs").forEach { NessieText(it) }
            }
        }
    }
    val identity = access.obj("identity")
    when {
        signed -> NessiePageMargin {
            NessieNotice(
                session.deep(
                    "agreement.signed", "by" to agreement.text("by"), "role" to agreement.text("role"),
                    "date" to session.copy.date(agreement.text("at")), "organisation" to organisation,
                ),
                tone = NessieTone.Success,
            )
        }
        identity.text("state") != "verified" -> NessiePageMargin {
            NessieNotice(session.deep("agreement.verifyFirst.text")) {
                NessieButton(
                    session.deep("agreement.verifyFirst.action"), onClick = verifyFirst,
                    variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                )
            }
        }
        else -> DeepTestSign(session, actions, identity, organisation, document.text("version"))
    }
}

@Composable
private fun DeepTestSign(
    session: PageSession, actions: PageActions, identity: JSONObject, organisation: String, version: String,
) {
    var role by remember { mutableStateOf("") }
    var authority by remember { mutableStateOf(false) }
    var scope by remember { mutableStateOf(false) }
    val ready = role.trim().length > 1 && authority && scope
    val named = "organisation" to organisation
    NessieSectionHeader(session.deep("agreement.sign.title", named))
    NessiePageMargin {
        NessieNotice(
            session.deep(
                "agreement.sign.as", "name" to identity.text("name"),
                "date" to session.copy.date(identity.text("at")),
            ).replace("<strong>", "").replace("</strong>", ""),
        )
    }
    NessiePageMargin {
        NessieFormField(
            session.deep("agreement.sign.role", named), isRequired = true,
            help = session.deep("agreement.sign.roleHelp"),
        ) {
            NessieTextField(role, { role = it }, session.deep("agreement.sign.role", named), maxLength = 120)
        }
    }
    NessieSection {
        NessieChoiceRow(
            session.deep("agreement.sign.authority", named), isSelected = authority,
            onClick = { authority = !authority }, kind = NessieChoiceKind.Multiple,
        )
        NessieChoiceRow(
            session.deep("agreement.sign.scope", named), isSelected = scope,
            onClick = { scope = !scope }, kind = NessieChoiceKind.Multiple,
        )
    }
    NessiePageMargin {
        NessieButton(
            session.deep("agreement.sign.action", named),
            onClick = {
                actions.submit("deep-sign", session.deep("agreement.sign.failed")) {
                    session.post(
                        "$DEEP_TEST/agreement/sign",
                        JSONObject().put("role", role.trim()).put("version", version),
                    )
                    actions.refresh()
                }
            },
            variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy == "deep-sign",
            enabled = ready,
        )
    }
    NessiePageMargin {
        NessieNotice(
            session.deep(if (ready) "agreement.sign.records" else "agreement.sign.missing", "version" to version),
        )
    }
}

/** Hands the agreement to the person who can sign for the organisation. */
@Composable
internal fun DeepTestAskToSign(session: PageSession, organisation: String, close: () -> Unit) {
    val actions = rememberActions()
    var chosen by remember { mutableStateOf("") }
    val people = readPage("deep-people", actions.version) { session.deepColleagues() }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        NessiePageMargin { NessieNotice(session.deep("ask.text", "organisation" to organisation)) }
        if (people.failed) {
            NessieErrorState(session.proj("common.forms.actionFailed"), onRetry = actions::refresh)
        }
        people.value?.let { found ->
            NessiePageMargin {
                NessieFormField(session.deep("ask.person")) {
                    NessieSelect(
                        session.deep("ask.search"), value = chosen, onChange = { chosen = it },
                        options = listOf(NessieOption("", session.deep("ask.search"))) +
                            found.map { NessieOption(it.id, it.text("displayName")) },
                    )
                }
            }
        }
        NessiePageMargin { NessieNotice(session.deep("ask.next")) }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessiePageMargin {
            NessieButton(
                session.deep("ask.action"),
                onClick = {
                    actions.submit("deep-ask", session.deep("ask.failed")) {
                        session.post("$DEEP_TEST/agreement/ask", JSONObject().put("userId", chosen))
                        close()
                    }
                },
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy != null,
                enabled = chosen.isNotEmpty(),
            )
        }
    }
}
