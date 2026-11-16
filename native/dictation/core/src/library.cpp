#include "storage.hpp"
#include <algorithm>
#include <vector>
using namespace nd;
namespace {
std::string text(sqlite3_stmt *row, int column) {
    auto p = sqlite3_column_text(row, column);
    return p ? reinterpret_cast<const char *>(p) : "";
}
std::string field(nd_core *c, const char *payload, const char *path, const char *type) {
    Statement q(c->db, "SELECT json_extract(?1,?2),json_type(?1,?2)");
    q.bind(1, payload); q.bind(2, path);
    if (sqlite3_step(q.value) != SQLITE_ROW || text(q.value, 1) != type)
        throw std::runtime_error("request");
    return text(q.value, 0);
}
std::string bounded(nd_core *c, const char *p, const char *key, size_t max, bool empty = false) {
    auto value = field(c, p, key, "text");
    if ((!empty && value.empty()) || value.size() > max || value.find('\0') != std::string::npos)
        throw std::runtime_error("request");
    return value;
}
std::string id(nd_core *c, const char *p) {
    auto value = field(c, p, "$.id", "integer");
    if (value.empty() || value[0] == '-' || value == "0") throw std::runtime_error("request");
    return value;
}
void changed(nd_core *c) {
    if (!sqlite3_changes(c->db)) throw std::runtime_error("not_found");
}
std::string notes(nd_core *c, const char *p, bool single) {
    const auto key = single ? id(c, p) : bounded(c, p, "$.query", 500, true);
    Statement q(c->db, single
        ? "SELECT id,created_at,title,duration_seconds,text FROM notes WHERE id=?"
        : "SELECT id,created_at,title,duration_seconds,substr(text,1,200) FROM notes"
          " WHERE instr(lower(title),lower(?1)) OR instr(lower(text),lower(?1)) OR ?1=''"
          " ORDER BY created_at DESC,id DESC LIMIT 200");
    q.bind(1, key.c_str());
    std::string result;
    int row;
    while ((row = sqlite3_step(q.value)) == SQLITE_ROW) {
        if (!result.empty()) result += ',';
        result += "{\"id\":" + text(q.value, 0) + ",\"createdAt\":" + text(q.value, 1)
            + ",\"title\":" + quote(text(q.value, 2)) + ",\"durationSeconds\":" + text(q.value, 3)
            + (single ? ",\"text\":" : ",\"preview\":") + quote(text(q.value, 4)) + "}";
    }
    if (row != SQLITE_DONE) throw std::runtime_error("storage");
    if (single && result.empty()) throw std::runtime_error("not_found");
    return single ? result : "[" + result + "]";
}
std::string dictionary(nd_core *c) {
    Statement q(c->db, "SELECT id,word,heard_as FROM dictionary ORDER BY word COLLATE NOCASE");
    std::string result = "[";
    int row;
    while ((row = sqlite3_step(q.value)) == SQLITE_ROW) {
        if (result.size() > 1) result += ',';
        result += "{\"id\":" + text(q.value, 0) + ",\"word\":" + quote(text(q.value, 1))
            + ",\"heardAs\":" + text(q.value, 2) + "}";
    }
    if (row != SQLITE_DONE) throw std::runtime_error("storage");
    return result + "]";
}
void save_word(nd_core *c, const char *p) {
    auto word = bounded(c, p, "$.word", 200);
    auto aliases = field(c, p, "$.heardAs", "array");
    Statement validate(c->db, "SELECT count(*),coalesce(max(type!='text' OR length(value)=0 OR length(value)>200),0) FROM json_each(?)");
    validate.bind(1, aliases.c_str());
    if (sqlite3_step(validate.value) != SQLITE_ROW || sqlite3_column_int(validate.value, 0) > 20
        || sqlite3_column_int(validate.value, 1)) throw std::runtime_error("request");
    Statement kind(c->db, "SELECT json_type(?,'$.id')"); kind.bind(1, p);
    if (sqlite3_step(kind.value) != SQLITE_ROW) throw std::runtime_error("request");
    bool create = text(kind.value, 0) == "null";
    if (create) {
        Statement count(c->db, "SELECT count(*) FROM dictionary");
        if (sqlite3_step(count.value) != SQLITE_ROW || sqlite3_column_int(count.value, 0) >= 1000)
            throw std::runtime_error("limit");
    }
    const auto key = create ? "" : id(c, p);
    Statement save(c->db, create ? "INSERT INTO dictionary(word,heard_as) VALUES(?1,?2)"
        : "UPDATE dictionary SET word=?1,heard_as=?2 WHERE id=?3");
    save.bind(1, word.c_str()); save.bind(2, aliases.c_str());
    if (!create) save.bind(3, key.c_str());
    save.done(); changed(c);
}
bool flag(nd_core *c, const char *p, const char *key) {
    Statement q(c->db, "SELECT json_type(?1,?2)");
    q.bind(1, p); q.bind(2, key);
    if (sqlite3_step(q.value) != SQLITE_ROW) throw std::runtime_error("request");
    const auto type = text(q.value, 0);
    if (type != "true" && type != "false") throw std::runtime_error("request");
    return type == "true";
}
std::string token_hash(nd_core *c, const char *p) {
    auto value = field(c, p, "$.tokenHash", "text");
    if (value.size() != 64 || value.find_first_not_of("0123456789abcdef") != std::string::npos)
        throw std::runtime_error("request");
    return value;
}
// Device rows never return their digest: lookups only answer which phone it is.
std::string devices(nd_core *c, const char *p, bool find) {
    Statement q(c->db, find ? "SELECT id,created_at,name FROM paired_devices WHERE token_hash=?"
        : "SELECT id,created_at,name FROM paired_devices ORDER BY created_at,id");
    std::string key;
    if (find) { key = token_hash(c, p); q.bind(1, key.c_str()); }
    std::string result;
    int row;
    while ((row = sqlite3_step(q.value)) == SQLITE_ROW) {
        if (!result.empty()) result += ',';
        result += "{\"id\":" + text(q.value, 0) + ",\"createdAt\":" + text(q.value, 1)
            + ",\"name\":" + quote(text(q.value, 2)) + "}";
    }
    if (row != SQLITE_DONE) throw std::runtime_error("storage");
    if (find && result.empty()) throw std::runtime_error("not_found");
    return find ? result : "[" + result + "]";
}
void add_device(nd_core *c, const char *p) {
    const auto name = bounded(c, p, "$.name", 80), hash = token_hash(c, p);
    Statement count(c->db, "SELECT count(*) FROM paired_devices");
    if (sqlite3_step(count.value) != SQLITE_ROW || sqlite3_column_int(count.value, 0) >= 20)
        throw std::runtime_error("limit");
    Statement add(c->db, "INSERT INTO paired_devices(name,token_hash) VALUES(?,?)");
    add.bind(1, name.c_str()); add.bind(2, hash.c_str()); add.done();
}
unsigned char fold(unsigned char c) { return c >= 'A' && c <= 'Z' ? c + ('a' - 'A') : c; }
bool word_byte(unsigned char c) {
    // Non-ASCII UTF-8 bytes are word constituents: never replace part of a
    // non-English word. The current English model uses ASCII case folding.
    return c >= 128 || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
        || (c >= '0' && c <= '9') || c == '_' || c == '\'';
}
}
namespace nd {
std::string apply_dictionary(nd_core *c, const std::string &input) {
    Statement q(c->db, "SELECT word,word FROM dictionary UNION ALL"
        " SELECT d.word,j.value FROM dictionary d,json_each(d.heard_as) j");
    std::vector<std::pair<std::string, std::string>> words;
    int row;
    while ((row = sqlite3_step(q.value)) == SQLITE_ROW) words.emplace_back(text(q.value, 1), text(q.value, 0));
    if (row != SQLITE_DONE) throw std::runtime_error("storage");
    std::stable_sort(words.begin(), words.end(), [](const auto &a, const auto &b) { return a.first.size() > b.first.size(); });
    std::string output;
    for (size_t i = 0; i < input.size();) {
        bool found = false;
        if (!i || !word_byte(input[i - 1])) for (const auto &entry : words) {
            const auto &source = entry.first;
            const auto end = i + source.size();
            if (source.empty() || end > input.size() || (end < input.size() && word_byte(input[end]))) continue;
            if (!std::equal(source.begin(), source.end(), input.begin() + i,
                [](unsigned char a, unsigned char b) { return fold(a) == fold(b); })) continue;
            output += entry.second; i = end; found = true; break;
        }
        if (!found) output += input[i++];
        if (output.size() > ND_TRANSCRIPT_BYTES) throw std::runtime_error("transcription");
    }
    return output;
}
}
extern "C" char *nd_dictionary_apply(nd_core *c, const char *input) {
    char *result = nullptr;
    guard(c, [&] {
        if (!input || std::strlen(input) > ND_TRANSCRIPT_BYTES) throw std::runtime_error("request");
        result = copy(apply_dictionary(c, input));
    });
    return result;
}
extern "C" char *nd_library(nd_core *c, const char *action, const char *payload) {
    char *result = nullptr;
    guard(c, [&] {
        if (!action || !payload || std::strlen(payload) > 100000) throw std::runtime_error("request");
        Statement valid(c->db, "SELECT json_valid(?)"); valid.bind(1, payload);
        if (sqlite3_step(valid.value) != SQLITE_ROW || !sqlite3_column_int(valid.value, 0))
            throw std::runtime_error("request");
        const std::string command(action);
        std::string output = "{}";
        if (command == "notes" || command == "note") output = notes(c, payload, command == "note");
        else if (command == "dictionary") output = dictionary(c);
        else if (command == "revision") {
            Statement version(c->db, "PRAGMA data_version");
            if (sqlite3_step(version.value) != SQLITE_ROW) throw std::runtime_error("storage");
            output = "[" + std::to_string(sqlite3_total_changes64(c->db)) + "," + text(version.value, 0) + "]";
        }
        else if (command == "pairedDevices" || command == "pairedDeviceFind")
            output = devices(c, payload, command == "pairedDeviceFind");
        else if (command == "modelPins") {
            Statement pins(c->db, "SELECT coalesce(json_group_array(json(descriptor)),'[]') FROM model_pins");
            if (sqlite3_step(pins.value) != SQLITE_ROW) throw std::runtime_error("storage");
            output = text(pins.value, 0);
        }
        else {
            if (c->readonly) throw std::runtime_error("not_ready");
            if (command == "modelPin") {
                const auto key = bounded(c, payload, "$.id", 200), descriptor = field(c, payload, "$.descriptor", "object");
                Statement pin(c->db, "INSERT INTO model_pins(id,descriptor) VALUES(?,?) ON CONFLICT(id) DO NOTHING");
                pin.bind(1, key.c_str()); pin.bind(2, descriptor.c_str()); pin.done();
            } else if (command == "modelSelect") {
                const auto value = bounded(c, payload, "$.id", 200);
                set(c, "activeModel", value.c_str());
            } else if (command == "languages") {
                const auto value = field(c, payload, "$.languages", "array");
                set(c, "languages", value.c_str());
            } else if (command == "localApi" || command == "phoneKeyboard" || command == "systemWide") {
                set(c, command.c_str(), flag(c, payload, "$.enabled") ? "1" : "0");
            } else if (command == "pairedDeviceAdd") {
                add_device(c, payload);
                output = "{\"id\":" + std::to_string(sqlite3_last_insert_rowid(c->db)) + "}";
            } else if (command == "dictionarySave") save_word(c, payload);
            else if (command == "noteCreate") {
                execute(c->db, "INSERT INTO notes DEFAULT VALUES");
                output = "{\"id\":" + std::to_string(sqlite3_last_insert_rowid(c->db)) + "}";
            } else if (command == "noteSave") {
                const auto key = id(c, payload), title = bounded(c, payload, "$.title", 500, true);
                Statement save(c->db, "UPDATE notes SET title=? WHERE id=?");
                save.bind(1, title.c_str()); save.bind(2, key.c_str()); save.done(); changed(c);
            } else if (command == "noteAppend") {
                const auto key = id(c, payload), raw = bounded(c, payload, "$.text", 65536, true);
                const auto seconds = field(c, payload, "$.seconds", "integer");
                if (std::stoll(seconds) < 0 || std::stoll(seconds) > 55) throw std::runtime_error("request");
                auto corrected = apply_dictionary(c, raw);
                Statement save(c->db, "UPDATE notes SET text=text||CASE WHEN text='' OR ?1='' THEN '' ELSE ' ' END||?1,"
                    " duration_seconds=duration_seconds+?2 WHERE id=?3 AND length(text)+length(?1)<=4000000");
                save.bind(1, corrected.c_str()); save.bind(2, seconds.c_str()); save.bind(3, key.c_str());
                save.done(); changed(c);
                output = "{\"text\":" + quote(corrected) + "}";
            } else if (command == "noteRemove" || command == "dictionaryRemove" || command == "pairedDeviceRemove") {
                const auto key = id(c, payload);
                Statement remove(c->db, command == "noteRemove" ? "DELETE FROM notes WHERE id=?"
                    : command == "dictionaryRemove" ? "DELETE FROM dictionary WHERE id=?"
                    : "DELETE FROM paired_devices WHERE id=?");
                remove.bind(1, key.c_str()); remove.done(); changed(c);
            } else throw std::runtime_error("request");
        }
        result = copy(output);
    });
    return result;
}
