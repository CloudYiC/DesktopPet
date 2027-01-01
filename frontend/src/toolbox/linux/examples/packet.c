#include <ctype.h>
#include <float.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Linux targets with IEEE 754 floats and matching integer/float byte order. */
_Static_assert(FLT_RADIX == 2 && sizeof(float) == 4 && FLT_MANT_DIG == 24 &&
               sizeof(double) == 8 && DBL_MANT_DIG == 53, "Expected binary32/64");

int main(int argc, char **argv)
{
    int n = argc - 1;
    if (n != 2 && n != 4 && n != 8) {
        fputs("Give 2, 4 or 8 hex bytes, e.g. ./packet B9 05\n", stderr);
        return 1;
    }

    /* In little-endian order the first byte occupies the lowest 8 bits. */
    uint64_t bits = 0;
    for (int i = 0; i < n; ++i) {
        const char *s = argv[i + 1];
        if (strlen(s) != 2 || !isxdigit((unsigned char)s[0]) ||
            !isxdigit((unsigned char)s[1])) {
            fprintf(stderr, "Invalid hex byte at offset %d\n", i);
            return 1;
        }
        bits |= (uint64_t)strtoul(s, NULL, 16) << (8 * i);
    }

    /* Copy the bit pattern, not a numeric conversion to floating point. */
    if (n == 2) {
        unsigned big = (unsigned)((bits & 255) << 8) | (unsigned)(bits >> 8);
        printf("uint16 little=%u big=%u\n", (unsigned)bits, big);
    } else if (n == 4) {
        uint32_t word = (uint32_t)bits;
        float value;
        memcpy(&value, &word, sizeof value);
        printf("float little=%.9g\n", value);
    } else {
        double value;
        memcpy(&value, &bits, sizeof value);
        printf("double little=%.17g\n", value);
    }
    return 0;
}
