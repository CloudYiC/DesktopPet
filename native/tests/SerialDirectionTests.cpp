// Synthetic Win32 serial provider. Replace only device calls in a private copy
// of the transport; timers, the service worker and its public bridge are real.
#include <windows.h>
#include "Milo/SerialDebugService.h"
#include "Milo/SerialPortWin32.h"
#include <atomic>
#include <chrono>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <thread>

namespace {
typedef nlohmann::json Json;
std::atomic<DWORD> level(0), initial(0), queued(0), driverFaults(0), txLevel(0);
std::atomic<int> samples(0), reads(0), txCalls(0), switches(0), aborted(0);
std::atomic<bool> partial(false), failWrite(false), failSwitch(false);

BOOL Configure(const DCB* dcb) {
  initial = dcb->fRtsControl;
  return TRUE;
}
BOOL Control(DWORD command) {
  if (failSwitch) { SetLastError(ERROR_NOT_SUPPORTED); return FALSE; }
  level = command;
  ++switches;
  return TRUE;
}
BOOL Status(DWORD* flags, COMSTAT* stat) {
  *flags = driverFaults.exchange(0);
  if (stat) { stat->cbOutQue = queued; ++samples; }
  return TRUE;
}
BOOL Read(unsigned char* data, DWORD capacity, DWORD* count) {
  *count = 0;
  if (reads > 0) {
    std::memset(data, 0x41, capacity);
    *count = capacity;
    --reads;
  }
  return TRUE;
}
BOOL Write(DWORD count, DWORD* completed) {
  txLevel = level.load();
  ++txCalls;
  if (failWrite) { SetLastError(ERROR_WRITE_FAULT); return FALSE; }
  *completed = partial.exchange(false) ? count / 2 : count;
  return TRUE;
}
BOOL Purge(DWORD flags) {
  if (flags & PURGE_TXABORT) ++aborted;
  return TRUE;
}
void Check(bool ok, const char* label) {
  if (!ok) throw std::runtime_error(label);
}
template<typename Predicate> void Await(Predicate predicate, const char* label) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
  while (!predicate()) {
    Check(std::chrono::steady_clock::now() < deadline, label);
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
  }
}
}

#define CreateFileA(...) CreateEventW(NULL, TRUE, FALSE, NULL)
#define SetCommState(handle, dcb) Configure(dcb)
#define GetCommState(...) TRUE
#define SetCommTimeouts(...) TRUE
#define SetupComm(...) TRUE
#define PurgeComm(handle, flags) Purge(flags)
#define EscapeCommFunction(handle, command) Control(command)
#define ClearCommError(handle, flags, stat) Status(flags, stat)
#define ReadFile(handle, data, capacity, count, overlapped) Read(data, capacity, count)
#define WriteFile(handle, data, count, written, overlapped) Write(count, written)
#include "../src/SerialPortWin32.c"

int main() {
  try {
    milo::SerialDebugService service;
    const Json empty = Json::object();
    auto poll = [&] { return service.Handle("poll", empty); };
    auto stateIs = [&](const char* expected) {
      Await([&] { return poll()["snapshot"]["state"] == expected; }, expected);
    };
    auto start = [&](const char* direction) {
      service.Handle("start", {{"port", "COM8"}, {"interfaceType", "rs485"}, {"direction", direction}, {"rts", true}});
      stateIs("open");
    };
    auto send = [&] { service.Handle("send", {{"dataHex", "00112233"}}); };
    auto stop = [&] { service.Handle("stop", empty); stateIs("stopped"); };

    start("auto");
    send();
    Await([&] { return poll()["snapshot"]["txBytes"] == 4; }, "automatic write");
    stop();
    Check(switches == 0 && initial == RTS_CONTROL_ENABLE, "auto must not take over RTS");

    start("rtsHigh");
    Check(initial == RTS_CONTROL_DISABLE && level == CLRRTS, "high-active starts receiving");
    queued = 1;
    partial = true;
    const int before = switches;
    send();
    Await([&] { return samples > 0; }, "waits for queue after partial writes");
    Check(level == SETRTS && txLevel == SETRTS && switches == before + 1 && txCalls == 3, "no RTS glitch between partial writes");
    Check(poll()["snapshot"]["txBytes"] == 2, "final write not confirmed until drained");
    queued = 0;
    Await([&] { return poll()["snapshot"]["txBytes"] == 4; }, "queue drains");
    Check(level == CLRRTS, "releases bus before final TX acknowledgement");
    driverFaults = CE_FRAME | CE_RXPARITY | CE_RXOVER | CE_OVERRUN;
    Json result;
    Await([&] { result = poll(); return result["snapshot"]["frameErrors"] == 1; }, "driver error reported");
    Check(result["snapshot"]["overrunErrors"] == 1 && result["snapshot"]["parityErrors"] == 1 &&
      result["events"][0]["streamGap"] == true, "simultaneous overflow flags count once and break RX continuity");
    reads = 76;
    Await([&] { return reads == 0; }, "mock RX backlog");
    result = poll();
    Check(result["snapshot"]["droppedEvents"] > 0 && result["events"][0]["streamGap"] == true, "overflow separated from driver loss");
    Check(poll()["snapshot"]["droppedEvents"] == result["snapshot"]["droppedEvents"], "poll does not reset totals");
    stop();

    start("rtsLow");
    Check(initial == RTS_CONTROL_ENABLE && level == SETRTS, "low-active starts receiving");
    result = poll();
    Check(result["snapshot"]["droppedEvents"] == 0 && result["snapshot"]["parityErrors"] == 0, "reopen resets totals");
    queued = 1;
    send();
    Await([&] { return level == CLRRTS; }, "inverted TX");
    stop();
    Check(level == SETRTS && aborted == 1, "stop during drain purges output and releases bus");

    start("rtsHigh");
    send();
    stateIs("error");
    Check(level == CLRRTS && aborted == 2, "stalled driver times out and returns to RX");
    queued = 0;
    failWrite = true;
    start("rtsLow");
    send();
    stateIs("error");
    Check(level == SETRTS && aborted == 3, "write failure releases bus");
    failWrite = false;
    failSwitch = true;
    service.Handle("start", {{"port", "COM8"}, {"interfaceType", "rs485"}, {"direction", "rtsHigh"}});
    stateIs("error");
    Check(poll()["snapshot"]["txBytes"] == 0, "no write after unsupported RTS");
    service.Stop();
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "FAIL: " << error.what() << '\n';
    return 1;
  }
}
