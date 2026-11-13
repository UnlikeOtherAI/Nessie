#include "nessie_dictation.h"
#include <sqlite3.h>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <new>
#include <stdexcept>
#include <string>

struct nd_core {
    sqlite3 *db = nullptr;
    std::mutex mutex;
    bool ready = false;
    nd_session active = 0;
    nd_session generation = 0;
    bool readonly = false;
    std::string error;
};
namespace {
char *copy(const std::string &value) {
    auto result = static_cast<char *>(std::malloc(value.size() + 1));
    if (result) std::memcpy(result, value.c_str(), value.size() + 1);
    return result;
}
void execute(sqlite3 *db, const char *sql) {
    if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) != SQLITE_OK)
        throw std::runtime_error("storage");
}
struct Statement {
    sqlite3_stmt *value = nullptr;
    Statement(sqlite3 *db, const char *sql) {
        if (sqlite3_prepare_v2(db, sql, -1, &value, nullptr) != SQLITE_OK)
            throw std::runtime_error("storage");
    }
    ~Statement() { sqlite3_finalize(value); }
    void bind(int index, const char *text) {
        if (sqlite3_bind_text(value, index, text, -1, SQLITE_TRANSIENT) != SQLITE_OK)
            throw std::runtime_error("storage");
    }
    void done() {
        if (sqlite3_step(value) != SQLITE_DONE) throw std::runtime_error("storage");
    }
};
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
template<class F> int guard(nd_core *c, F action) {
    if (!c) return 0;
    std::lock_guard<std::mutex> lock(c->mutex);
    try { c->error.clear(); action(); return 1; }
    catch (const std::exception &e) { c->error = e.what(); return 0; }
    catch (...) { c->error = "runtime"; return 0; }
}
}
extern "C" {
nd_core *nd_open(const char *path, int readonly) {
    if (!path || !*path) return nullptr;
    auto c = new (std::nothrow) nd_core;
    if (!c) return nullptr;
    c->readonly = readonly != 0;
    try {
        int flags = (readonly ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE)
            | SQLITE_OPEN_FULLMUTEX;
        if (sqlite3_open_v2(path, &c->db, flags, nullptr) != SQLITE_OK)
            throw std::runtime_error("storage");
        sqlite3_busy_timeout(c->db, 3000);
        if (!readonly) {
            execute(c->db, "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;");
            execute(c->db, "BEGIN IMMEDIATE");
        }
        Statement version(c->db, "PRAGMA user_version");
        if (sqlite3_step(version.value) != SQLITE_ROW) throw std::runtime_error("schema");
        int number = sqlite3_column_int(version.value, 0);
        if (number > 1 || (readonly && number != 1)) throw std::runtime_error("schema");
        if (!readonly && number == 0) {
            execute(c->db,
                "CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);"
                "INSERT INTO settings VALUES('enabled','1'),('history','1'),('shortcut','Control+Shift+Space');"
                "CREATE TABLE transcripts(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " created_at INTEGER NOT NULL DEFAULT (unixepoch()), text TEXT NOT NULL);"
                "PRAGMA user_version=1;");
        }
        if (!readonly) execute(c->db, "COMMIT");
        return c;
    } catch (...) { nd_close(c); return nullptr; }
}
void nd_close(nd_core *c) { if (c) { sqlite3_close_v2(c->db); delete c; } }
void nd_free(char *text) { std::free(text); }
char *nd_copy_text(const char *text) {
    if (!text) return nullptr;
    auto result = static_cast<char *>(std::malloc(std::strlen(text) + 1));
    if (result) std::memcpy(result, text, std::strlen(text) + 1);
    return result;
}
char *nd_error(nd_core *c) {
    if (!c) return copy("storage");
    std::lock_guard<std::mutex> lock(c->mutex);
    return copy(c->error);
}
char *nd_settings(nd_core *c) {
    char *result = nullptr;
    guard(c, [&] {
        result = copy("{\"enabled\":" + std::string(setting(c, "enabled") == "1" ? "true" : "false")
            + ",\"retainHistory\":" + (setting(c, "history") == "1" ? "true" : "false")
            + ",\"shortcut\":" + quote(setting(c, "shortcut")) + "}");
    });
    return result;
}
int nd_set_enabled(nd_core *c, int value) {
    return guard(c, [&] { set(c, "enabled", value ? "1" : "0"); if (!value) c->active = 0; });
}
int nd_set_history(nd_core *c, int value) {
    return guard(c, [&] { set(c, "history", value ? "1" : "0"); });
}
int nd_set_shortcut(nd_core *c, const char *value) {
    return guard(c, [&] {
        // OS registration is the adapter's responsibility; only store a bounded binding.
        if (!value || !*value || std::strlen(value) > 100) throw std::runtime_error("shortcut");
        set(c, "shortcut", value);
    });
}
char *nd_history(nd_core *c) {
    char *result = nullptr;
    guard(c, [&] {
        Statement query(c->db, "SELECT id,created_at,text FROM transcripts ORDER BY id DESC LIMIT 200");
        std::string json = "[";
        int row;
        while ((row = sqlite3_step(query.value)) == SQLITE_ROW) {
            if (json.size() > 1) json += ',';
            json += "{\"id\":" + std::to_string(sqlite3_column_int64(query.value, 0))
                + ",\"createdAt\":" + std::to_string(sqlite3_column_int64(query.value, 1))
                + ",\"text\":" + quote(reinterpret_cast<const char *>(sqlite3_column_text(query.value, 2))) + "}";
        }
        if (row != SQLITE_DONE) throw std::runtime_error("storage");
        result = copy(json + "]");
    });
    return result;
}
int nd_clear_history(nd_core *c) {
    return guard(c, [&] { execute(c->db, "DELETE FROM transcripts"); });
}
int nd_model_ready(nd_core *c, int ready) {
    return guard(c, [&] { c->ready = ready != 0; if (!ready) c->active = 0; });
}
nd_session nd_begin(nd_core *c, size_t samples, int rate) {
    nd_session session = 0;
    guard(c, [&] {
        if (c->readonly || !c->ready || setting(c, "enabled") != "1") throw std::runtime_error("not_ready");
        if (c->active) throw std::runtime_error("busy");
        if (rate != 16000 || samples == 0 || samples > 55 * 16000) throw std::runtime_error("audio");
        if (c->generation == UINT64_MAX) throw std::runtime_error("session_exhausted");
        session = c->active = ++c->generation;
    });
    return session;
}
int nd_complete(nd_core *c, nd_session session, const char *text) {
    return guard(c, [&] {
        if (!session || c->active != session) throw std::runtime_error("cancelled");
        c->active = 0;
        if (!text || std::strlen(text) > 65536) throw std::runtime_error("transcription");
        if (!*text || setting(c, "enabled") != "1" || setting(c, "history") != "1") return;
        execute(c->db, "BEGIN IMMEDIATE");
        try {
            Statement insert(c->db, "INSERT INTO transcripts(text) VALUES(?)");
            insert.bind(1, text); insert.done();
            execute(c->db, "DELETE FROM transcripts WHERE id NOT IN (SELECT id FROM transcripts ORDER BY id DESC LIMIT 200)");
            execute(c->db, "COMMIT");
        } catch (...) { sqlite3_exec(c->db, "ROLLBACK", nullptr, nullptr, nullptr); throw; }
    });
}
int nd_cancel(nd_core *c, nd_session session) {
    return guard(c, [&] {
        if (!session || c->active != session) throw std::runtime_error("cancelled");
        c->active = 0;
    });
}
char *nd_transcribe(nd_core *c, const int16_t *pcm, size_t count, nd_recognize recognize, void *context) {
    if (!pcm || !recognize) return nullptr;
    const auto session = nd_begin(c, count, 16000);
    if (!session) return nullptr;
    char *text = nullptr;
    int success = 0;
    try { success = recognize(context, session, pcm, count, &text); }
    catch (...) { /* A native callback must not unwind through the C ABI. */ }
    if (!success || !text) {
        nd_free(text);
        guard(c, [&] {
            if (c->active != session) throw std::runtime_error("cancelled");
            c->active = 0;
            throw std::runtime_error("transcription");
        });
        return nullptr;
    }
    if (!nd_complete(c, session, text)) { nd_free(text); return nullptr; }
    return text;
}
}
