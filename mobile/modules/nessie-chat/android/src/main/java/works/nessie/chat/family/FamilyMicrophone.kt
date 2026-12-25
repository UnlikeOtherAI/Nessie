package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

/** The chat's microphone beside a Family field: Cancel while it listens, then Dictate or Stop. */
@Composable
internal fun FamilyMicrophone(mic: DictationControl?) {
    mic?.cancel?.let { NessieIconButton(it.icon, it.label, it.onClick, size = NessieButtonSize.Compact) }
    mic?.action?.let {
        NessieIconButton(it.icon, it.label, it.onClick, size = NessieButtonSize.Compact, enabled = it.enabled)
    }
}

internal fun familyDictated(current: String, words: String): String =
    listOf(current, words).map(String::trim).filter(String::isNotEmpty).joinToString(" ")
