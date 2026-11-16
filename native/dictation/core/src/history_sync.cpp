#include "storage.hpp"
#include <algorithm>
using namespace nd;
namespace {
std::string column(sqlite3_stmt *row, int n) {
    auto p = sqlite3_column_text(row, n);
    return p ? reinterpret_cast<const char *>(p) : "";
}
}
// Immutable global IDs plus delete-wins tombstones make offline replay safe.
// This API is called only by the native Apple adapter, never by remote page tools.
extern "C" char *nd_sync(nd_core *c, const char *action, const char *payload) {
    char *result = nullptr;
    guard(c, [&] {
        if (!action || !payload || std::strlen(payload) > 100000) throw std::runtime_error("request");
        const std::string command(action);
        std::string output = "{}";
        if (command == "export") {
            Statement q(c->db, "SELECT global_id,created_at,text,deleted FROM transcripts ORDER BY id");
            output = "["; int row;
            while ((row = sqlite3_step(q.value)) == SQLITE_ROW) {
                if (output.size() > 1) output += ',';
                output += "{\"id\":" + quote(column(q.value, 0)) + ",\"createdAt\":" + column(q.value, 1)
                    + ",\"text\":" + quote(column(q.value, 2)) + ",\"deleted\":" + column(q.value, 3) + "}";
            }
            if (row != SQLITE_DONE) throw std::runtime_error("storage");
            output += ']';
        } else if (command == "account") {
            output = quote(setting(c, "syncAccount"));
        } else if (command == "bind") {
            if (c->readonly || !*payload || std::strlen(payload) > 8192) throw std::runtime_error("request");
            if (setting(c, "syncAccount") == payload) { result = copy(output); return; }
            // Atomic across the app and any other local connection.
            Statement bind(c->db, "UPDATE settings SET value=?1 WHERE key='syncAccount' AND (value='' OR value=?1)");
            bind.bind(1, payload); bind.done();
            if (!sqlite3_changes(c->db)) throw std::runtime_error("icloud_account_changed");
        } else if (command == "merge") {
            if (c->readonly) throw std::runtime_error("not_ready");
            Statement q(c->db, "SELECT json_extract(?1,'$.id'),json_extract(?1,'$.createdAt'),"
                "json_extract(?1,'$.text'),json_extract(?1,'$.deleted'),"
                "json_type(?1,'$.id'),json_type(?1,'$.createdAt'),json_type(?1,'$.text'),json_type(?1,'$.deleted')");
            q.bind(1, payload);
            if (sqlite3_step(q.value) != SQLITE_ROW || column(q.value, 4) != "text"
                || column(q.value, 5) != "integer" || column(q.value, 6) != "text"
                || column(q.value, 7) != "integer") throw std::runtime_error("request");
            const auto id = column(q.value, 0), created = column(q.value, 1), text = column(q.value, 2);
            const int deleted = sqlite3_column_int(q.value, 3);
            if (id.size() != 32 || !std::all_of(id.begin(), id.end(), [](char ch) {
                    return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'); })
                || sqlite3_column_int64(q.value, 1) < 0 || text.size() > ND_TRANSCRIPT_BYTES
                || (deleted != 0 && deleted != 1) || (deleted && !text.empty())) throw std::runtime_error("request");
            // History off on this device means nothing new is kept here, from any
            // device. Deletions still apply so a later re-enable cannot revive them.
            if (!deleted && setting(c, "history") != "1") { result = copy(output); return; }
            Statement save(c->db, "INSERT INTO transcripts(global_id,created_at,text,deleted) VALUES(?1,?2,?3,?4)"
                " ON CONFLICT(global_id) DO UPDATE SET text=CASE WHEN excluded.deleted=1 THEN '' ELSE transcripts.text END,"
                " deleted=max(transcripts.deleted,excluded.deleted) WHERE excluded.deleted>transcripts.deleted");
            save.bind(1, id.c_str()); save.bind(2, created.c_str()); save.bind(3, text.c_str());
            save.bind(4, deleted ? "1" : "0"); save.done();
        } else throw std::runtime_error("request");
        result = copy(output);
    });
    return result;
}
