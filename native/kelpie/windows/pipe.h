#pragma once
#include <windows.h>
#include <mutex>
#include <string>
#include <nlohmann/json.hpp>

namespace nessie::kelpie {
// Anonymous pipes inherited from the containing app, never named or exposed to browser pages.
class Pipe {
 public:
  Pipe();
  ~Pipe();
  bool valid() const { return input_ != INVALID_HANDLE_VALUE && output_ != INVALID_HANDLE_VALUE; }
  bool Read(nlohmann::json* value);
  void Send(const nlohmann::json& value);
 private:
  HANDLE input_ = INVALID_HANDLE_VALUE, output_ = INVALID_HANDLE_VALUE;
  std::mutex output_mutex_;
};
}
