#define _XOPEN_SOURCE 600
#define _DEFAULT_SOURCE
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <termios.h>
#include <unistd.h>

static void fail(const char *what) {
    perror(what);
    exit(EXIT_FAILURE);
}

int main(void) {
    // 创建一对临时伪终端：master 模拟设备，rx 模拟只读串口。
    int master = posix_openpt(O_RDWR | O_NOCTTY);
    if (master < 0) fail("posix_openpt");
    if (grantpt(master) < 0) fail("grantpt");
    if (unlockpt(master) < 0) fail("unlockpt");
    char *name = ptsname(master);
    if (!name) fail("ptsname");
    int rx = open(name, O_RDONLY | O_NOCTTY);
    if (rx < 0) fail("open");
    printf("RX: %s\n", name);

    // 原始模式保留 00、回车、换行等字节，不回显、不按行等待。
    struct termios opt;
    if (tcgetattr(rx, &opt) < 0) fail("tcgetattr");
    cfmakeraw(&opt);
    opt.c_cc[VMIN] = 0;
    opt.c_cc[VTIME] = 10;   // 每次 read 最多等 1 秒
    if (tcsetattr(rx, TCSANOW, &opt) < 0) fail("tcsetattr");

    // 数据只写入刚创建的虚拟主端，不操作物理设备。
    const unsigned char data[] = {0xFE, 0x01, 0x00, 0x4A, 0x0D, 0x0A};
    ssize_t sent = write(master, data, sizeof data);
    if (sent < 0) fail("write");

    // 一次 read 不一定读完一条报文。演示已知长度的接收。
    unsigned char buf[sizeof data];
    ssize_t used = 0;
    while (used < sent) {
        ssize_t n = read(rx, buf + used, (size_t)(sent - used));
        if (n < 0) fail("read");
        if (n == 0) break;
        used += n;
    }
    printf("%zd bytes:", used);
    for (ssize_t i = 0; i < used; i++) printf(" %02X", (unsigned)buf[i]);
    putchar('\n');
    close(rx);
    close(master);
    return (size_t)used == sizeof data ? 0 : 1;
}
