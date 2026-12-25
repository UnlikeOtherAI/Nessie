package works.nessie.chat

// The refusal codes of facades/comms-customer-imports/errors.ts, grouped by the sentence a person reads.
private val IMPORT_REFUSALS: Map<String, String> = listOf(
    "unavailable" to "IMPORT_NOT_FOUND",
    "busy" to "IMPORT_STILL_READING PARSER_BUSY IMPORT_BUSY IMPORT_LEASE_LOST",
    "signInEnded" to "IMPORT_REMOTE_UNAUTHORIZED",
    "remoteBusy" to "IMPORT_REMOTE_BUSY",
    "remoteFailed" to "IMPORT_REMOTE_FAILED IMPORT_REMOTE_UNAVAILABLE IMPORT_SOURCE_NOT_CONFIGURED",
    "remoteTooLarge" to "IMPORT_REMOTE_TOO_LARGE",
    "textUnavailable" to "IMPORT_TEXT_UNAVAILABLE",
    "textFailed" to "IMPORT_TEXT_FAILED",
    "textTooLong" to "IMPORT_TEXT_TOO_LONG",
    "textNoPeople" to "IMPORT_TEXT_NO_PEOPLE",
    "archiveTable" to "ARCHIVE_TABLE",
    "listGone" to "CONTACT_LIST_NOT_FOUND",
    "authorityChanged" to "CRM_SCOPE_NOT_FOUND CRM_AUTHORITY_CHANGED IMPORT_AUTHORITY_CHANGED",
    "sourceAccess" to "IMPORT_SOURCE_UNAVAILABLE IMPORT_SOURCE_DENIED SOURCE_ACCESS_REVOKED",
    "disclosure" to ("IMPORT_DISCLOSURE_WIDENING SOURCE_DISCLOSURE_REFUSED IMPORT_SOURCE_DISCLOSURE " +
        "PRIVATE_SOURCE"),
    "permission" to "IMPORT_HUMAN_REQUIRED CRM_UNAUTHORIZED CRM_PROPERTY_DENIED CRM_FORBIDDEN FORBIDDEN",
    "sourceChanged" to "IMPORT_SOURCE_CHANGED",
    "expired" to "IMPORT_STAGING_GONE IMPORT_EXPIRED",
    "immutable" to "IMPORT_IMMUTABLE",
    "source" to "IMPORT_SELECTION_REQUIRED INVALID_SELECTION INVALID_SOURCE INVALID_ARCHIVE",
    "mapping" to ("IMPORT_MAPPING_REQUIRED IMPORT_NOT_READY INVALID_MAPPING DUPLICATE_MAPPING " +
        "PROPERTY_NOT_WRITABLE PROPERTY_EXISTS REQUIRED_MAPPING INVALID_PROPERTY_LABEL " +
        "PROPERTY_CONFLICT IMPORT_MAPPING_INVALID VALIDATION_ERROR"),
    "empty" to "EMPTY_SELECTION EMPTY_SOURCE",
    "failed" to "IMPORT_PROVIDER_UNAVAILABLE CRM_UNAVAILABLE CRM_INVALID_RESPONSE CRM_UPSTREAM_ERROR",
    "uncertain" to ("IMPORT_RETRY_INELIGIBLE IMPORT_RECEIPT_UNCERTAIN UNCERTAIN_WRITES CRM_UNCERTAIN " +
        "WRITE_UNCERTAIN"),
    "rowRefused" to "CRM_CREATE_REFUSED",
    "duplicate" to "CRM_DUPLICATE FILE_DUPLICATE EXISTING_RECORD DUPLICATE_IDENTITY EXISTING_IDENTITY",
    "identityLookup" to "IDENTITY_LOOKUP_FAILED",
    "propertyUnavailable" to "CRM_PROPERTY_UNAVAILABLE",
    "propertyUncertain" to "PROPERTY_WRITE_UNCERTAIN",
    "limits" to "INPUT_TOO_LARGE ARCHIVE_LIMIT SHEET_LIMIT TABLE_LIMIT CELL_LIMIT PARSER_LIMIT",
    "format" to "UNSUPPORTED_FORMAT",
    "encoding" to "INVALID_ENCODING",
    "delimited" to "INVALID_DELIMITED_SOURCE",
    "encrypted" to "ENCRYPTED_SOURCE",
    "cellError" to "CELL_ERROR",
    "parseTimeout" to "PARSER_TIMEOUT",
    "cancelled" to "IMPORT_CANCELLED",
    "schemaChanged" to "IMPORT_SCHEMA_CHANGED SCHEMA_CHANGED",
    "approval" to "CRM_APPROVAL_REQUIRED",
    "inputRequired" to "CRM_INPUT_REQUIRED",
    "mappingChanged" to "IMPORT_MAPPING_CHANGED",
    "model" to "MODEL_UNAVAILABLE INVALID_MODEL_OUTPUT IMPORT_MODEL_UNAVAILABLE IMPORT_MODEL_INVALID",
    "requiredValue" to "REQUIRED_VALUE INVALID_NAME",
    "invalidEmail" to "INVALID_EMAIL",
    "invalidPhone" to "INVALID_PHONE",
    "longValue" to "TEXT_TOO_LONG",
    "value" to "INVALID_OPTION INVALID_ENUM UNSUPPORTED_TYPE",
    "invalidDate" to "INVALID_DATETIME INVALID_DATE",
    "multi" to "INVALID_MULTI_VALUE",
    "identityLimit" to "IDENTITY_LIMIT",
    "invalidNumber" to "INVALID_NUMBER",
    "invalidBoolean" to "INVALID_BOOLEAN",
    "formula" to "UNCACHED_FORMULA",
).flatMap { (key, codes) -> codes.split(" ").map { it to key } }.toMap()

/** Sources an import loses access to; what they showed must leave the screen. */
private val IMPORT_CONTEXT_LOST = setOf(
    "IMPORT_NOT_FOUND", "IMPORT_SOURCE_UNAVAILABLE", "IMPORT_SOURCE_DENIED", "IMPORT_DISCLOSURE_WIDENING",
    "IMPORT_SOURCE_CHANGED", "IMPORT_AUTHORITY_CHANGED",
)

/** A refusal the app found itself, before asking the server; `key` is under `import.errors`. */
internal class ImportRefusal(val key: String) : Exception(key)

internal fun PageSession.importCodeText(code: String?): String =
    contacts("import.errors." + (IMPORT_REFUSALS[code] ?: "failed"))

/** Why an import request failed, in the reader's language. Server English is never shown. */
internal fun PageSession.importFailure(error: Exception): String =
    if (error is ImportRefusal) contacts("import.errors." + error.key) else importCodeText(error.refusalCode)

internal fun importContextLost(error: Exception): Boolean = error.refusalCode in IMPORT_CONTEXT_LOST

/** `key_one`, `key_few` or `key_other` for a count, the count written the reader's way. */
internal fun PageSession.contactsCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val shown = java.text.NumberFormat.getIntegerInstance(copy.locale).format(count)
    val suffixed = key + "_" + tablesPluralForm(count, copy.locale.language)
    val all = arrayOf<Pair<String, Any?>>("shown" to shown, "count" to shown, *values)
    val text = contacts(suffixed, *all)
    return if (text != suffixed) text else contacts(key, *all)
}

/** Words the web marks up (a link, a bold name) as plain words. */
internal fun plainWords(text: String): String = text.replace(Regex("</?[a-z]+>"), "")
