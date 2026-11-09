#include "pipe.h"
#include <cstdint>

namespace nessie::kelpie {
namespace {
bool Exact(HANDLE handle, void* data, DWORD size, bool write) {
  auto* current = static_cast<char*>(data);
  while (size) {
    DWORD count = 0;
    const BOOL ok = write ? WriteFile(handle, current, size, &count, nullptr) : ReadFile(handle, current, size, &count, nullptr);
    if (!ok || !count) return false;
    current += count;
    size -= count;
  }
  return true;
}
HANDLE Take(DWORD name, DWORD access) {
  HANDLE original = GetStdHandle(name), owned = INVALID_HANDLE_VALUE;
  if (!original || original == INVALID_HANDLE_VALUE || GetFileType(original) != FILE_TYPE_PIPE) return owned;
  if (!DuplicateHandle(GetCurrentProcess(), original, GetCurrentProcess(), &owned, 0, FALSE, DUPLICATE_SAME_ACCESS)) return INVALID_HANDLE_VALUE;
  // Other native code and future CEF children receive NUL, never the host protocol stream.
  HANDLE sink = CreateFileW(L"NUL", access, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
  SetStdHandle(name, sink);
  CloseHandle(original);
  return owned;
}
}
Pipe::Pipe() { input_ = Take(STD_INPUT_HANDLE, GENERIC_READ); output_ = Take(STD_OUTPUT_HANDLE, GENERIC_WRITE); }
Pipe::~Pipe() { if (input_ != INVALID_HANDLE_VALUE) CloseHandle(input_); if (output_ != INVALID_HANDLE_VALUE) CloseHandle(output_); }
bool Pipe::Read(nlohmann::json* value) {
  std::uint32_t length = 0;
  if (!Exact(input_, &length, sizeof(length), false) || !length || length > 24'576) return false;
  std::string text(length, '\0');
  if (!Exact(input_, text.data(), length, false)) return false;
  *value = nlohmann::json::parse(text, nullptr, false);
  return !value->is_discarded() && value->is_object();
}
void Pipe::Send(const nlohmann::json& value) {
  std::string text = value.dump();
  if (text.size() > 2'048) return;
  const auto length = static_cast<std::uint32_t>(text.size());
  std::lock_guard lock(output_mutex_);
  auto prefix = length;
  if (!Exact(output_, &prefix, sizeof(prefix), true)) return;
  Exact(output_, text.data(), length, true);
}
}
