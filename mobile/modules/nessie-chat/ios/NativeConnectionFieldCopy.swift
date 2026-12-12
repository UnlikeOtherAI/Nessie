import Foundation

/// The words for an app's connection fields (`ConnectionField.kind`), the same copy the web cards use
/// (`apps:fields.<kind>`), so no field definition carries text for a person.
enum NativeConnectionFieldCopy {
  /// What the field is called.
  static func label(kind: String, app: String) -> String {
    switch kind {
    case "subdomain": return String(format: L("%@ subdomain"), app)
    case "host": return String(format: L("%@ server name"), app)
    case "store_domain": return L("Store domain")
    case "server_url": return String(format: L("%@ website address"), app)
    case "account_email": return L("Account email")
    case "database": return L("Database name")
    case "username": return String(format: L("%@ user name"), app)
    case "company_id": return String(format: L("%@ company ID"), app)
    case "mcp_url": return String(format: L("%@ MCP server address"), app)
    case "server_name": return String(format: L("%@ MCP server name"), app)
    case "database_name": return String(format: L("%@ database"), app)
    case "schema_name": return String(format: L("%@ schema"), app)
    case "account_id": return String(format: L("%@ account ID"), app)
    case "phone_number_id": return String(format: L("%@ phone number ID"), app)
    case "manager_account_id": return String(format: L("%@ manager account ID"), app)
    default: return ""
    }
  }

  /// What goes in it.
  static func help(kind: String, app: String, example: String) -> String {
    switch kind {
    case "subdomain": return String(format: L("The name at the start of your %@ address, before the first dot."), app)
    case "host": return String(format: L("The server name, without https:// or a path, such as %@."), example)
    case "store_domain": return String(format: L("Your store’s domain, such as %@."), example)
    case "server_url": return L("Starts with https://, with nothing after the address.")
    case "account_email": return String(format: L("The email address you sign in to %@ with."), app)
    case "database": return L("Add it only if your server asks for one.")
    case "username": return String(format: L("The user name you sign in to %@ with."), app)
    case "company_id": return String(format: L("The number %1$@ shows as your company ID, such as %2$@."), app, example)
    case "mcp_url":
      return String(format: L("Copy the whole address %@ shows for its MCP server, starting with https://."), app)
    case "server_name":
      return String(format: L("The name of the MCP server you set up in %1$@, such as %2$@."), app, example)
    case "database_name": return String(format: L("The database that holds the MCP server, such as %@."), example)
    case "schema_name": return String(format: L("The schema that holds the MCP server, such as %@."), example)
    case "account_id": return String(format: L("The ID %1$@ shows for your account, such as %2$@."), app, example)
    case "phone_number_id":
      return String(
        format: L(
          "The ID %1$@ shows for the phone number, not the number itself, such as %2$@."), app, example)
    case "manager_account_id":
      return String(
        format: L(
          "Only if you reach the account through a manager account: the manager account’s ID, such as %@."), example)
    default: return ""
    }
  }

  /// Why a typed value was refused.
  static func invalid(kind: String, app: String, example: String) -> String {
    switch kind {
    case "subdomain": return L("Enter only the subdomain: letters, numbers and hyphens, without dots or https://.")
    case "host": return String(format: L("Enter a server name such as %@, without https:// or a path."), example)
    case "store_domain": return String(format: L("Enter a domain such as %@, without https:// or a path."), example)
    case "server_url": return L("Enter an HTTPS website address without a path, password or query.")
    case "account_email": return L("Enter an email address.")
    case "database": return L("Enter a database name of up to 200 characters on one line.")
    case "username": return L("Enter the user name on one line, without a colon.")
    case "company_id": return String(format: L("Enter only the company ID, such as %@."), example)
    case "mcp_url":
      return String(format: L("Enter the whole https:// address %@ shows, without a password, ? or #."), app)
    case "server_name":
      return String(format: L("Enter only the server name, such as %@, without spaces or slashes."), example)
    case "database_name":
      return String(format: L("Enter only the database name, such as %@, without spaces or slashes."), example)
    case "schema_name":
      return String(format: L("Enter only the schema name, such as %@, without spaces or slashes."), example)
    case "account_id": return String(format: L("Enter only the account ID, such as %@."), example)
    case "phone_number_id": return String(format: L("Enter only the phone number ID, such as %@."), example)
    case "manager_account_id": return String(format: L("Enter the manager account ID, such as %@."), example)
    default: return ""
    }
  }
}
