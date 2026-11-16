#include "storage.hpp"
namespace nd {
char *copy(const std::string &value) {
    auto result = static_cast<char *>(std::malloc(value.size() + 1));
    if (result) std::memcpy(result, value.c_str(), value.size() + 1);
    return result;
}
void execute(sqlite3 *db, const char *sql) {
    if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) != SQLITE_OK)
        throw std::runtime_error("storage");
}
Statement::Statement(sqlite3 *db, const char *sql) {
    if (sqlite3_prepare_v2(db, sql, -1, &value, nullptr) != SQLITE_OK)
        throw std::runtime_error("storage");
}
Statement::~Statement() { sqlite3_finalize(value); }
void Statement::bind(int index, const char *text) {
    if (sqlite3_bind_text(value, index, text, -1, SQLITE_TRANSIENT) != SQLITE_OK)
        throw std::runtime_error("storage");
}
void Statement::done() {
    const int status = sqlite3_step(value);
    if (status == SQLITE_CONSTRAINT) throw std::runtime_error("duplicate");
    if (status != SQLITE_DONE) throw std::runtime_error("storage");
}
std::string setting(nd_core *c, const char *key) {
    Statement query(c->db, "SELECT value FROM settings WHERE key=?");
    query.bind(1, key);
    if (sqlite3_step(query.value) != SQLITE_ROW) throw std::runtime_error("storage");
    return reinterpret_cast<const char *>(sqlite3_column_text(query.value, 0));
}
void set(nd_core *c, const char *key, const char *value) {
    Statement query(c->db, "UPDATE settings SET value=? WHERE key=?");
    query.bind(1, value); query.bind(2, key); query.done();
}
std::string quote(const std::string &value) {
    std::string result = "\"";
    const char *hex = "0123456789abcdef";
    for (unsigned char c : value) {
        if (c == '"' || c == '\\') { result += '\\'; result += static_cast<char>(c); }
        else if (c < 32) { result += "\\u00"; result += hex[c >> 4]; result += hex[c & 15]; }
        else result += static_cast<char>(c);
    }
    return result + '"';
}
}
