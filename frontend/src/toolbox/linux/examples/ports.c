#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// 只读 Linux 本地 TCP 表：1 表示看到监听，0 表示未看到，-1 表示无法确认。
static int listening(const char *path, unsigned target) {
    FILE *f = fopen(path, "r");
    if (!f) {
        perror(path);
        return -1;
    }
    char *line = NULL;
    size_t size = 0;
    int result = 0;
    if (getline(&line, &size, f) < 0) result = -1;  // 跳过表头
    while (result == 0 && getline(&line, &size, f) >= 0) {
        // 跳过序号、本地地址和对端，仅读取十六进制本地端口及状态。
        unsigned port, state;
        if (sscanf(line, "%*s %*32[0-9a-fA-F]:%4x %*s %2x", &port, &state) != 2)
            result = -1;
        else if (port == target && state == 0x0A)  // TCP_LISTEN
            result = 1;
    }
    if (result == 0 && !feof(f)) result = -1;
    free(line);
    fclose(f);
    return result;
}

int main(int argc, char **argv) {
    if (argc != 2 || !argv[1][0] || strspn(argv[1], "0123456789") != strlen(argv[1])) {
        fprintf(stderr, "Usage: ./ports 8080\n");
        return 1;
    }
    unsigned long n = strtoul(argv[1], NULL, 10);
    if (n < 1 || n > 65535) {
        fprintf(stderr, "Port must be 1..65535\n");
        return 1;
    }
    int v4 = listening("/proc/net/tcp", (unsigned)n);
    int v6 = listening("/proc/net/tcp6", (unsigned)n);
    if (v4 == 1 || v6 == 1)
        printf("TCP %lu: LISTEN\n", n);
    else if (v4 < 0 || v6 < 0) {
        fprintf(stderr, "TCP %lu: incomplete data\n", n);
        return 1;
    } else
        printf("TCP %lu: no listener found\n", n);
    return 0;
}
