#include "storage.hpp"
#include <new>
using namespace nd;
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
        if (number > 6 || (readonly && number != 6)) throw std::runtime_error("schema");
        if (!readonly && number == 0) {
            execute(c->db,
                "CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);"
                "INSERT INTO settings VALUES('enabled','1'),('history','1'),('shortcut','Control+Shift+Space');"
                "CREATE TABLE transcripts(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " created_at INTEGER NOT NULL DEFAULT (unixepoch()), text TEXT NOT NULL);"
                "PRAGMA user_version=1;");
        }
        if (!readonly && number < 2) {
            execute(c->db,
                "CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " created_at INTEGER NOT NULL DEFAULT (unixepoch()), title TEXT NOT NULL DEFAULT '',"
                " duration_seconds INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL DEFAULT '');"
                "CREATE TABLE dictionary(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " word TEXT NOT NULL UNIQUE COLLATE NOCASE, heard_as TEXT NOT NULL);"
                "PRAGMA user_version=2;");
        }
        if (!readonly && number < 3) {
            execute(c->db,
                "ALTER TABLE transcripts ADD COLUMN global_id TEXT;"
                "ALTER TABLE transcripts ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;"
                "UPDATE transcripts SET global_id=lower(hex(randomblob(16)));"
                "CREATE UNIQUE INDEX transcripts_global_id ON transcripts(global_id);"
                "INSERT INTO settings VALUES('syncAccount','');"
                "PRAGMA user_version=3;");
        }
        if (!readonly && number < 4) {
            execute(c->db, "INSERT INTO settings VALUES('activeModel','parakeet-unified-en-0.6b-4b50b6dd862b'),('languages','[\"en\"]'); PRAGMA user_version=4;");
        }
        if (!readonly && number < 5) {
            execute(c->db, "CREATE TABLE model_pins(id TEXT PRIMARY KEY, descriptor TEXT NOT NULL); PRAGMA user_version=5;");
        }
        if (!readonly && number < 6) {
            // The loopback API is on by default; the LAN phone keyboard waits for an explicit choice.
            // Paired phones are stored only as SHA-256 digests of their bearer tokens.
            execute(c->db,
                "INSERT INTO settings VALUES('localApi','1'),('phoneKeyboard','0'),"
                " ('machineId',lower(hex(randomblob(16))));"
                "CREATE TABLE paired_devices(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " created_at INTEGER NOT NULL DEFAULT (unixepoch()), name TEXT NOT NULL,"
                " token_hash TEXT NOT NULL UNIQUE);"
                "PRAGMA user_version=6;");
        }
        if (!readonly) {
            execute(c->db, "INSERT OR IGNORE INTO settings VALUES('systemWide','ask');");
            execute(c->db, "COMMIT");
        }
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
        // An older read-only keyboard may open the store before its host has
        // added this optional setting. It does not change the database schema.
        Statement scope(c->db, "SELECT CASE max(value) WHEN '1' THEN 'true' WHEN '0' THEN 'false'"
            " ELSE 'null' END FROM settings WHERE key='systemWide'");
        if (sqlite3_step(scope.value) != SQLITE_ROW) throw std::runtime_error("storage");
        const std::string system_wide = reinterpret_cast<const char *>(sqlite3_column_text(scope.value, 0));
        result = copy("{\"enabled\":" + std::string(setting(c, "enabled") == "1" ? "true" : "false")
            + ",\"systemWide\":" + system_wide
            + ",\"retainHistory\":" + (setting(c, "history") == "1" ? "true" : "false")
            + ",\"shortcut\":" + quote(setting(c, "shortcut"))
            + ",\"activeModel\":" + quote(setting(c, "activeModel"))
            + ",\"languages\":" + setting(c, "languages")
            + ",\"localApi\":" + (setting(c, "localApi") == "1" ? "true" : "false")
            + ",\"phoneKeyboard\":" + (setting(c, "phoneKeyboard") == "1" ? "true" : "false")
            + ",\"machineId\":" + quote(setting(c, "machineId")) + "}");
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
        Statement query(c->db, "SELECT id,created_at,text FROM transcripts WHERE deleted=0 ORDER BY created_at DESC,id DESC LIMIT 200");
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
    return guard(c, [&] { execute(c->db, "UPDATE transcripts SET text='',deleted=1 WHERE deleted=0"); });
}
int nd_model_ready(nd_core *c, int ready) {
    return guard(c, [&] { c->ready = ready != 0; if (!ready) c->active = 0; });
}
nd_session nd_begin(nd_core *c, size_t samples, int rate) {
    nd_session session = 0;
    guard(c, [&] {
        if (c->readonly || !c->ready || setting(c, "enabled") != "1") throw std::runtime_error("not_ready");
        if (c->active) throw std::runtime_error("busy");
        if (rate != 16000 || samples == 0 || samples > ND_DICTATION_SECONDS * 16000) throw std::runtime_error("audio");
        if (c->generation == UINT64_MAX) throw std::runtime_error("session_exhausted");
        session = c->active = ++c->generation;
    });
    return session;
}
char *nd_complete_transcript(nd_core *c, nd_session session, const char *text) {
    char *result = nullptr;
    guard(c, [&] {
        if (!session || c->active != session) throw std::runtime_error("cancelled");
        c->active = 0;
        if (!text || std::strlen(text) > ND_TRANSCRIPT_BYTES) throw std::runtime_error("transcription");
        const auto corrected = apply_dictionary(c, text);
        if (!corrected.empty() && setting(c, "enabled") == "1" && setting(c, "history") == "1") {
            Statement insert(c->db, "INSERT INTO transcripts(text,global_id) VALUES(?,lower(hex(randomblob(16))))");
            insert.bind(1, corrected.c_str()); insert.done();
        }
        result = copy(corrected);
    });
    return result;
}
int nd_complete(nd_core *c, nd_session session, const char *text) {
    char *result = nd_complete_transcript(c, session, text);
    const int success = result != nullptr;
    nd_free(result);
    return success;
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
    auto corrected = nd_complete_transcript(c, session, text);
    nd_free(text);
    return corrected;
}
}
