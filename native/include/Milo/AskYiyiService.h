#pragma once

#include <condition_variable>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <nlohmann/json.hpp>

namespace milo {
class ReminderStore;

// UI-thread entry points. The worker never holds a WebView or database pointer.
class AskYiyiService final {
 public:
  ~AskYiyiService();
  nlohmann::json Handle(const std::string& action, const nlohmann::json& input,
                        ReminderStore& settings);
  void Cancel();

 private:
  struct Job;
  void Run();
  std::shared_ptr<Job> job_;
  std::mutex mutex_;
  std::condition_variable ready_;
  std::shared_ptr<Job> pending_;
  bool stopping_{};
  std::thread worker_;
};
}  // namespace milo
