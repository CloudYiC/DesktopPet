#include <ctype.h>
#include <stdio.h>
#include <string.h>

static int digit(int c) {
    return c <= '9' ? c - '0' : toupper(c) - 'A' + 10;
}

static int decode(unsigned char *data, int form) {
    /* Decode once and validate the whole input before printing. */
    size_t n = 0;
    for (unsigned char *p = data; *p; ++p) {
        if (*p == '%') {
            if (!isxdigit(p[1]) || !isxdigit(p[2])) {
                fputs("Expected two hex digits after %\n", stderr);
                return 1;
            }
            data[n++] = (unsigned char)(digit(p[1]) * 16 + digit(p[2]));
            p += 2;
        } else {
            data[n++] = (form && *p == '+') ? ' ' : *p;
        }
    }
    for (size_t i = 0; i < n; ++i) {
        unsigned c = data[i];
        if (c < 32 || c == 127) printf("\\x%02X", c);
        else putchar((int)c);
    }
    putchar('\n');
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 3 || (strcmp(argv[1], "component") && strcmp(argv[1], "url")
                      && strcmp(argv[1], "decode") && strcmp(argv[1], "form"))) {
        fputs("Usage: url component|url|decode|form DATA\n", stderr);
        return 1;
    }
    unsigned char *data = (unsigned char *)argv[2];
    int form = !strcmp(argv[1], "form");
    if (form || !strcmp(argv[1], "decode")) return decode(data, form);

    int url = !strcmp(argv[1], "url");
    for (unsigned char *p = data; *p; ++p) {
        int c = *p;
        if (isalnum(c) || strchr("-._~", c) || (url && strchr(":/?#[]@!$&'()*+,;=", c)))
            putchar(c);
        else
            printf("%%%02X", (unsigned)c);
    }
    putchar('\n');
    return 0;
}
