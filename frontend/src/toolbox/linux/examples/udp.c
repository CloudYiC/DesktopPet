#include <arpa/inet.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

static void fail(const char *what) {
    perror(what);
    exit(EXIT_FAILURE);
}

int main(int argc, char **argv) {
    if (argc != 2 || (strcmp(argv[1], "recv") && strcmp(argv[1], "send"))) {
        fprintf(stderr, "Usage: ./udp recv | ./udp send\n");
        return 1;
    }
    struct sockaddr_in addr = {
        .sin_family = AF_INET,
        .sin_addr.s_addr = htonl(INADDR_LOOPBACK),  // 127.0.0.1
        .sin_port = htons(19001)
    };
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0) fail("socket");

    if (strcmp(argv[1], "recv") == 0) {
        if (bind(fd, (struct sockaddr *)&addr, sizeof addr) < 0) fail("bind");
        puts("Waiting on 127.0.0.1:19001");
        unsigned char buf[128];
        struct sockaddr_in from;
        socklen_t len = sizeof from;
        ssize_t n = recvfrom(fd, buf, sizeof buf, 0, (struct sockaddr *)&from, &len);
        if (n < 0) fail("recvfrom");
        printf("From %s:%u, %zd bytes:", inet_ntoa(from.sin_addr),
               (unsigned)ntohs(from.sin_port), n);
        for (ssize_t i = 0; i < n; i++) printf(" %02X", (unsigned)buf[i]);
        putchar('\n');
    } else {
        // 直接发送 4 个字节，不是字符串 "FE 01 00 4A"。
        const unsigned char data[] = {0xFE, 0x01, 0x00, 0x4A};
        ssize_t n = sendto(fd, data, sizeof data, 0, (struct sockaddr *)&addr, sizeof addr);
        if (n < 0) fail("sendto");
        printf("Sent %zd bytes\n", n);
    }
    close(fd);
    return 0;
}
