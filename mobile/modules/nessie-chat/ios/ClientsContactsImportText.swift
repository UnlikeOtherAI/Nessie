import SwiftUI

/// The refusal codes of facades/comms-customer-imports/errors.ts, grouped by the sentence a person reads.
private let importRefusals: [String: String] = [
  "unavailable": "IMPORT_NOT_FOUND",
  "busy": "IMPORT_STILL_READING PARSER_BUSY IMPORT_BUSY IMPORT_LEASE_LOST",
  "signInEnded": "IMPORT_REMOTE_UNAUTHORIZED",
  "remoteBusy": "IMPORT_REMOTE_BUSY",
  "remoteFailed": "IMPORT_REMOTE_FAILED IMPORT_REMOTE_UNAVAILABLE IMPORT_SOURCE_NOT_CONFIGURED",
  "remoteTooLarge": "IMPORT_REMOTE_TOO_LARGE",
  "textUnavailable": "IMPORT_TEXT_UNAVAILABLE",
  "textFailed": "IMPORT_TEXT_FAILED",
  "textTooLong": "IMPORT_TEXT_TOO_LONG",
  "textNoPeople": "IMPORT_TEXT_NO_PEOPLE",
  "archiveTable": "ARCHIVE_TABLE",
  "listGone": "CONTACT_LIST_NOT_FOUND",
  "authorityChanged": "CRM_SCOPE_NOT_FOUND CRM_AUTHORITY_CHANGED IMPORT_AUTHORITY_CHANGED",
  "sourceAccess": "IMPORT_SOURCE_UNAVAILABLE IMPORT_SOURCE_DENIED SOURCE_ACCESS_REVOKED",
  "disclosure": "IMPORT_DISCLOSURE_WIDENING SOURCE_DISCLOSURE_REFUSED IMPORT_SOURCE_DISCLOSURE "
    + "PRIVATE_SOURCE",
  "permission": "IMPORT_HUMAN_REQUIRED CRM_UNAUTHORIZED CRM_PROPERTY_DENIED CRM_FORBIDDEN FORBIDDEN",
  "sourceChanged": "IMPORT_SOURCE_CHANGED",
  "expired": "IMPORT_STAGING_GONE IMPORT_EXPIRED",
  "immutable": "IMPORT_IMMUTABLE",
  "source": "IMPORT_SELECTION_REQUIRED INVALID_SELECTION INVALID_SOURCE INVALID_ARCHIVE",
  "mapping": "IMPORT_MAPPING_REQUIRED IMPORT_NOT_READY INVALID_MAPPING DUPLICATE_MAPPING "
    + "PROPERTY_NOT_WRITABLE PROPERTY_EXISTS REQUIRED_MAPPING INVALID_PROPERTY_LABEL "
    + "PROPERTY_CONFLICT IMPORT_MAPPING_INVALID VALIDATION_ERROR",
  "empty": "EMPTY_SELECTION EMPTY_SOURCE",
  "failed": "IMPORT_PROVIDER_UNAVAILABLE CRM_UNAVAILABLE CRM_INVALID_RESPONSE CRM_UPSTREAM_ERROR",
  "uncertain": "IMPORT_RETRY_INELIGIBLE IMPORT_RECEIPT_UNCERTAIN UNCERTAIN_WRITES CRM_UNCERTAIN "
    + "WRITE_UNCERTAIN",
  "rowRefused": "CRM_CREATE_REFUSED",
  "duplicate": "CRM_DUPLICATE FILE_DUPLICATE EXISTING_RECORD DUPLICATE_IDENTITY EXISTING_IDENTITY",
  "identityLookup": "IDENTITY_LOOKUP_FAILED",
  "propertyUnavailable": "CRM_PROPERTY_UNAVAILABLE",
  "propertyUncertain": "PROPERTY_WRITE_UNCERTAIN",
  "limits": "INPUT_TOO_LARGE ARCHIVE_LIMIT SHEET_LIMIT TABLE_LIMIT CELL_LIMIT PARSER_LIMIT",
  "format": "UNSUPPORTED_FORMAT",
  "encoding": "INVALID_ENCODING",
  "delimited": "INVALID_DELIMITED_SOURCE",
  "encrypted": "ENCRYPTED_SOURCE",
  "cellError": "CELL_ERROR",
  "parseTimeout": "PARSER_TIMEOUT",
  "cancelled": "IMPORT_CANCELLED",
  "schemaChanged": "IMPORT_SCHEMA_CHANGED SCHEMA_CHANGED",
  "approval": "CRM_APPROVAL_REQUIRED",
  "inputRequired": "CRM_INPUT_REQUIRED",
  "mappingChanged": "IMPORT_MAPPING_CHANGED",
  "model": "MODEL_UNAVAILABLE INVALID_MODEL_OUTPUT IMPORT_MODEL_UNAVAILABLE IMPORT_MODEL_INVALID",
  "requiredValue": "REQUIRED_VALUE INVALID_NAME",
  "invalidEmail": "INVALID_EMAIL",
  "invalidPhone": "INVALID_PHONE",
  "longValue": "TEXT_TOO_LONG",
  "value": "INVALID_OPTION INVALID_ENUM UNSUPPORTED_TYPE",
  "invalidDate": "INVALID_DATETIME INVALID_DATE",
  "multi": "INVALID_MULTI_VALUE",
  "identityLimit": "IDENTITY_LIMIT",
  "invalidNumber": "INVALID_NUMBER",
  "invalidBoolean": "INVALID_BOOLEAN",
  "formula": "UNCACHED_FORMULA"
]

private let importRefusalKeys: [String: String] = importRefusals.reduce(into: [:]) { keys, group in
  for code in group.value.split(separator: " ") { keys[String(code)] = group.key }
}

/// Codes after which what a source showed must leave the screen.
private let importContextLostCodes: Set<String> = [
  "IMPORT_NOT_FOUND", "IMPORT_SOURCE_UNAVAILABLE", "IMPORT_SOURCE_DENIED", "IMPORT_DISCLOSURE_WIDENING",
  "IMPORT_SOURCE_CHANGED", "IMPORT_AUTHORITY_CHANGED"
]

/// A refusal the app found itself, before asking the server; `key` is under `import.errors`.
struct ContactsImportRefusal: Error { let key: String }

func contactsImportCode(_ code: String) -> String {
  contactsText("import.errors." + (importRefusalKeys[code] ?? "failed"))
}

/// Why an import request failed, in the reader's language. Server English is never shown.
func contactsImportFailure(_ error: Error) -> String {
  if let refusal = error as? ContactsImportRefusal { return contactsText("import.errors." + refusal.key) }
  guard let failure = error as? ChatFailure, failure.status != nil else { return error.localizedDescription }
  return contactsImportCode(failure.code)
}

func contactsImportContextLost(_ error: Error) -> Bool {
  importContextLostCodes.contains((error as? ChatFailure)?.code ?? "")
}

/// `key_one`, `key_few` or `key_other` for a count, the count written the reader's way.
func contactsCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "_one" : language == "cs" && (2...4).contains(count) ? "_few" : "_other"
  let shown = count.formatted(.number.locale(chatLocale()))
  let all = values.merging(["shown": shown, "count": shown]) { given, _ in given }
  let text = contactsFill(key + form, all)
  return text == key + form ? contactsFill(key, all) : text
}

/// Words the web marks up (a link, a bold name) as plain words.
func contactsPlainWords(_ text: String) -> String {
  text.replacingOccurrences(of: "</?[a-z]+>", with: "", options: .regularExpression)
}

/// A quiet line under a control.
struct ContactsImportHint: View {
  let text: String
  var body: some View { Text(text).font(.footnote).foregroundStyle(.secondary) }
}
