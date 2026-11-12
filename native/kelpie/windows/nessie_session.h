#pragma once
#include "account_transport.h"
#include "host_session.h"
#include "pipe.h"
#include "authority.h"
#include <condition_variable>
#include <functional>
#include <memory>
#include <optional>
#include <vector>

namespace nessie::kelpie {
using Json = nlohmann::json;
struct Grant {
  std::string subject, session, token;
  long long expires_at = 0;
  static Grant Decode(const Json& value);
};

class HostSession : public std::enable_shared_from_this<HostSession> {
 public:
  explicit HostSession(Grant grant, std::shared_ptr<Pipe> pipe, std::string nonce);
  HostSession(std::string subject, std::string binding, std::shared_ptr<Pipe> pipe, std::string nonce);
  static void VerifyOwner(const Grant& grant);
  std::shared_ptr<::kelpie::account::HostSession> Provider();
  using Verify = std::function<void(const Grant&)>;
  void Accept(Grant grant, const std::string& request, Authority& authority, Authority::Epoch epoch,
              const Verify& verify = VerifyOwner);
  void Reject(const std::string& request, int status);
  bool authorized() const;
  void Deauthorize();
  void Retire();
  std::string subject() const;
  std::string session_id() const;
  const std::string& local_binding() const { return local_binding_; }
 private:
  Grant Current(bool force = false);
  ::kelpie::account::AccountResponse Request(const std::string& path, const std::string& method,
                                            const std::string& body, const std::string& version);
  void Emit(const std::string& action);
  mutable std::mutex mutex_;
  std::condition_variable changed_;
  const std::string subject_, local_binding_;
  std::optional<Grant> grant_;
  bool retired_ = false;
  unsigned generation_ = 0;
  std::string pending_;
  int rejected_ = 0;
  std::shared_ptr<Pipe> pipe_;
  const std::string nonce_;
  std::vector<std::shared_ptr<::kelpie::account::AccountTransport>> active_;
};
}
