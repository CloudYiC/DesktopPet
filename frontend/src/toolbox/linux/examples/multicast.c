#define _DEFAULT_SOURCE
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
        fprintf(stderr, "Usage: ./multicast recv | ./multicast send\n");
        return 1;
    }
    struct sockaddr_in group = {
        .sin_family = AF_INET,
        .sin_addr.s_addr = inet_addr("239.10.10.10"),
        .sin_port = htons(24576)
    };
    struct in_addr loop = { .s_addr = htonl(INADDR_LOOPBACK) };
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0) fail("socket");

    if (strcmp(argv[1], "recv") == 0) {
        // Linux：只接收本套接字在回环接口上加入的组。
        int all = 0;
        if (setsockopt(fd, IPPROTO_IP, IP_MULTICAST_ALL, &all, sizeof all) < 0)
            fail("IP_MULTICAST_ALL");
        if (bind(fd, (struct sockaddr *)&group, sizeof group) < 0) fail("bind");
        struct ip_mreq req = { .imr_multiaddr = group.sin_addr, .imr_interface = loop };
        if (setsockopt(fd, IPPROTO_IP, IP_ADD_MEMBERSHIP, &req, sizeof req) < 0)
            fail("IP_ADD_MEMBERSHIP");
        puts("Joined 239.10.10.10:24576 on lo");
        char buf[128];
        ssize_t n = recv(fd, buf, sizeof buf, 0);
        if (n < 0) fail("recv");
        fwrite(buf, 1, (size_t)n, stdout);
    } else {
        // 只走回环接口，TTL 为 0。任一设置失败都不发包。
        int ttl = 0;
        if (setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, &loop, sizeof loop) < 0)
            fail("IP_MULTICAST_IF");
        if (setsockopt(fd, IPPROTO_IP, IP_MULTICAST_TTL, &ttl, sizeof ttl) < 0)
            fail("IP_MULTICAST_TTL");
        const char msg[] = "hello group\n";
        if (sendto(fd, msg, sizeof msg - 1, 0, (struct sockaddr *)&group, sizeof group) < 0)
            fail("sendto");
        puts("Sent on lo");
    }
    close(fd);  // 接收端关闭后自动退组
    return 0;
}
