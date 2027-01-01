#include <ctype.h>
#include <stdio.h>
#include <string.h>

static int digit(int c) {
    return c <= '9' ? c - '0' : toupper(c) - 'A' + 10;
}

int main(int argc, char **argv) {
    if (argc != 3 || (strcmp(argv[1], "encode") && strcmp(argv[1], "decode")
                      && strcmp(argv[1], "decimal"))) {
        fputs("Usage: hex encode|decode|decimal DATA\n", stderr);
        return 1;
    }

    unsigned char *bytes = (unsigned char *)argv[2];
    if (!strcmp(argv[1], "encode")) {
        for (size_t i = 0; bytes[i]; ++i)
            printf("%s%02X", i ? " " : "", (unsigned)bytes[i]);
    } else {
        /* Decode in place. Keep a length because 00 is valid data. */
        size_t n = 0;
        for (unsigned char *p = bytes; *p; ) {
            if (isspace(*p)) {
                ++p;
                continue;
            }
            if (!isxdigit(p[0]) || !isxdigit(p[1])) {
                fputs("Expected two hex digits per byte\n", stderr);
                return 1;
            }
            bytes[n++] = (unsigned char)(digit(p[0]) * 16 + digit(p[1]));
            p += 2;
        }
        int decimal = !strcmp(argv[1], "decimal");
        for (size_t i = 0; i < n; ++i) {
            unsigned c = bytes[i];
            if (decimal) printf("%s%u", i ? " " : "", c);
            else if (c < 32 || c == 127) printf("\\x%02X", c);
            else putchar((int)c);
        }
    }
    putchar('\n');
    return 0;
}
