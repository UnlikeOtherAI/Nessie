#include "nessie_dictation.h"
#undef NDEBUG
#include <cassert>
#include <cstring>
#include <string>
std::string request(nd_core *core, const char *action, const char *payload) {
    auto value = nd_library(core, action, payload);
    assert(value); std::string result(value); nd_free(value); return result;
}
int main() {
    auto core = nd_open(":memory:", 0); assert(core);
    request(core, "dictionarySave", R"({"id":null,"word":"Nessie","heardAs":["nessy","ness"]})");
    request(core, "dictionarySave", R"({"id":null,"word":"Loch Ness","heardAs":["lock ness"]})");
    auto value = nd_dictionary_apply(core, "NESSY business lock ness cafénessy nessy's ness.");
    assert(value && std::strcmp(value, "Nessie business Loch Ness cafénessy nessy's Nessie.") == 0); nd_free(value);
    assert(!nd_library(core, "dictionarySave", R"({"id":null,"word":"nessie","heardAs":[]})"));
    assert(!nd_library(core, "dictionarySave", R"({"id":null,"word":"x","heardAs":[2]})"));
    assert(!nd_library(core, "dictionarySave", R"({"id":44,"word":"x","heardAs":[]})"));
    assert(!nd_library(core, "note", "invalid JSON"));
    assert(request(core, "noteCreate", "{}") == "{\"id\":1}");
    request(core, "noteAppend", R"({"id":1,"text":"nessy","seconds":30})");
    request(core, "noteAppend", R"({"id":1,"text":"lock ness","seconds":15})");
    request(core, "noteSave", R"({"id":1,"title":"An interview"})");
    auto note = request(core, "note", R"({"id":1})");
    assert(note.find("Nessie Loch Ness") != std::string::npos && note.find("\"durationSeconds\":45") != std::string::npos);
    assert(request(core, "notes", R"({"query":"interview"})").find("An interview") != std::string::npos);
    assert(request(core, "notes", R"({"query":"no match"})") == "[]");
    assert(!nd_library(core, "noteAppend", R"({"id":1,"text":"x","seconds":-1})"));
    request(core, "noteRemove", R"({"id":1})");
    assert(!nd_library(core, "note", R"({"id":1})"));
    assert(!nd_library(core, "noteAppend", R"({"id":1,"text":"late callback","seconds":1})"));
    nd_close(core);
}
