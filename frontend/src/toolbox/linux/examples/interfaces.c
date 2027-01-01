#define _DEFAULT_SOURCE
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <stdio.h>
#include <string.h>

static const char *ipv4(const struct sockaddr *addr, char *out) {
    if (!addr || addr->sa_family != AF_INET) return "-";
    const struct sockaddr_in *v4 = (const struct sockaddr_in *)addr;
    return inet_ntop(AF_INET, &v4->sin_addr, out, INET_ADDRSTRLEN) ? out : "-";
}

int main(int argc, char **argv) {
    if (argc > 2 || (argc == 2 && !argv[1][0])) {
        fprintf(stderr, "Usage: ./interfaces [interface]\n");
        return 1;
    }
    struct ifaddrs *list = NULL;
    if (getifaddrs(&list) < 0) {
        perror("getifaddrs");
        return 1;
    }

    // 每个接口可能有多个地址；只展示 IPv4，每个地址单独一行。
    puts("Interface\tIPv4\t\tNetmask");
    int found = 0;
    for (struct ifaddrs *p = list; p; p = p->ifa_next) {
        if (!p->ifa_addr || p->ifa_addr->sa_family != AF_INET) continue;
        if (argc == 2 && strcmp(p->ifa_name, argv[1]) != 0) continue;
        char address[INET_ADDRSTRLEN], mask[INET_ADDRSTRLEN];
        printf("%-15s %-15s %s\n", p->ifa_name,
               ipv4(p->ifa_addr, address), ipv4(p->ifa_netmask, mask));
        found = 1;
    }
    freeifaddrs(list);
    if (!found) puts("No matching IPv4 address");
    return 0;
}
