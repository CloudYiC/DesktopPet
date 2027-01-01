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

// TCP 是字节流。循环发送，再只关闭写方向，用 EOF 标记这条消息结束。
static void send_text(int fd, const char *text) {
    size_t left = strlen(text);
    while (left > 0) {
        ssize_t n = send(fd, text, left, MSG_NOSIGNAL);
        if (n <= 0) fail("send");
        text += n;
        left -= (size_t)n;
    }
    if (shutdown(fd, SHUT_WR) < 0) fail("shutdown");
}

static void receive_text(int fd) {
    char buf[128];
    ssize_t n;
    while ((n = recv(fd, buf, sizeof buf, 0)) > 0)
        fwrite(buf, 1, (size_t)n, stdout);
    if (n < 0) fail("recv");
}

int main(int argc, char **argv) {
    if (argc != 2 || (strcmp(argv[1], "server") && strcmp(argv[1], "client"))) {
        fprintf(stderr, "Usage: ./tcp server | ./tcp client\n");
        return 1;
    }
    struct sockaddr_in addr = {
        .sin_family = AF_INET,
        .sin_addr.s_addr = htonl(INADDR_LOOPBACK),  // 127.0.0.1
        .sin_port = htons(19000)
    };
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) fail("socket");

    if (strcmp(argv[1], "server") == 0) {
        int yes = 1;
        if (setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes) < 0)
            fail("SO_REUSEADDR");
        if (bind(fd, (struct sockaddr *)&addr, sizeof addr) < 0) fail("bind");
        if (listen(fd, 1) < 0) fail("listen");
        puts("Listening on 127.0.0.1:19000");
        int peer = accept(fd, NULL, NULL);
        if (peer < 0) fail("accept");
        receive_text(peer);
        send_text(peer, "OK\n");
        close(peer);
    } else {
        if (connect(fd, (struct sockaddr *)&addr, sizeof addr) < 0) fail("connect");
        send_text(fd, "STATUS\n");
        receive_text(fd);
    }
    close(fd);
    return 0;
}
