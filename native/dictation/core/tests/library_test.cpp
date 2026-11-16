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
    // Sharing settings default to loopback on, LAN phone keyboard off, with a stable machine id.
    auto settings = nd_settings(core); assert(settings);
    std::string shown(settings); nd_free(settings);
    assert(shown.find("\"localApi\":true") != std::string::npos && shown.find("\"phoneKeyboard\":false") != std::string::npos);
    assert(shown.find("\"machineId\":\"") != std::string::npos);
    request(core, "phoneKeyboard", R"({"enabled":true})");
    assert(!nd_library(core, "localApi", R"({"enabled":1})"));
    settings = nd_settings(core); shown = settings; nd_free(settings);
    assert(shown.find("\"phoneKeyboard\":true") != std::string::npos);
    const std::string hash(64, 'a');
    assert(request(core, "pairedDeviceAdd", (R"({"name":"Phone","tokenHash":")" + hash + "\"}").c_str()) == "{\"id\":1}");
    assert(!nd_library(core, "pairedDeviceAdd", (R"({"name":"Again","tokenHash":")" + hash + "\"}").c_str()));
    assert(!nd_library(core, "pairedDeviceAdd", R"({"name":"Short","tokenHash":"abc"})"));
    auto found = request(core, "pairedDeviceFind", (R"({"tokenHash":")" + hash + "\"}").c_str());
    assert(found.find("\"name\":\"Phone\"") != std::string::npos && found.find(hash) == std::string::npos);
    assert(request(core, "pairedDevices", "{}").find("Phone") != std::string::npos);
    request(core, "pairedDeviceRemove", R"({"id":1})");
    assert(!nd_library(core, "pairedDeviceFind", (R"({"tokenHash":")" + hash + "\"}").c_str()));
    assert(request(core, "pairedDevices", "{}") == "[]");
    nd_close(core);
}
