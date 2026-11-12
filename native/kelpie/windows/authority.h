#pragma once
#include <cstdint>
#include <mutex>

namespace nessie::kelpie {
// Shared by the pipe reader, queued work and grant publication. The epoch comes
// from Rust ingress, before spawn_blocking can reorder commands.
class Authority {
 public:
  using Epoch = std::uint64_t;
  template <typename Revoke>
  bool Ingress(Epoch epoch, Revoke revoke) {
    std::lock_guard lock(mutex_);
    if (retired_ || epoch < epoch_) return false;
    if (epoch > epoch_) { epoch_ = epoch; revoke(); }
    return true;
  }
  template <typename Publish>
  bool WithCurrent(Epoch epoch, Publish publish) {
    std::lock_guard lock(mutex_);
    if (retired_ || epoch != epoch_) return false;
    publish();
    return true;
  }
  template <typename Verify, typename Publish>
  bool VerifyAndPublish(Epoch epoch, Verify verify, Publish publish) {
    if (!WithCurrent(epoch, [] {})) return false;
    verify();
    return WithCurrent(epoch, publish);
  }
  template <typename Revoke>
  void Retire(Revoke revoke) {
    std::lock_guard lock(mutex_);
    retired_ = true;
    revoke();
  }
 private:
  std::mutex mutex_;
  Epoch epoch_ = 0;
  bool retired_ = false;
};
}
