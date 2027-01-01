#include <ctype.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* CRC-16/MODBUS over the address, function, count and data bytes. */
static uint16_t rtu_crc(const uint8_t *bytes, int n)
{
    uint16_t crc = 0xffff;
    for (int i = 0; i < n; ++i) {
        crc ^= bytes[i];
        for (int bit = 0; bit < 8; ++bit)
            crc = (crc >> 1) ^ ((crc & 1) ? 0xa001 : 0);
    }
    return crc;
}

int main(int argc, char **argv)
{
    uint8_t frame[255]; /* 3 header + up to 125 registers + 2 CRC */
    int n = argc - 1;
    if (n < 7 || n > (int)sizeof frame) {
        fputs("Usage: ./modbus 01 03 02 00 EB F8 0B\n", stderr);
        return 1;
    }
    for (int i = 0; i < n; ++i) {
        const char *s = argv[i + 1];
        if (strlen(s) != 2 || !isxdigit((unsigned char)s[0]) ||
            !isxdigit((unsigned char)s[1])) {
            fprintf(stderr, "Invalid hex byte at offset %d\n", i);
            return 1;
        }
        frame[i] = (uint8_t)strtoul(s, NULL, 16);
    }

    if (frame[0] < 1 || frame[0] > 247 || frame[1] != 3 ||
        frame[2] % 2 != 0 || n != 3 + frame[2] + 2) {
        fputs("Expected one complete RTU function 03 read response\n", stderr);
        return 1;
    }
    /* CRC is low byte first; register data is high byte first. */
    unsigned expected = frame[n - 2] | ((unsigned)frame[n - 1] << 8);
    if (rtu_crc(frame, n - 2) != expected) {
        fputs("CRC mismatch\n", stderr);
        return 1;
    }
    printf("Unit %u, function 03, CRC OK\n", (unsigned)frame[0]);
    for (int i = 0; i < frame[2] / 2; ++i) {
        int pos = 3 + 2 * i;
        unsigned value = ((unsigned)frame[pos] << 8) | frame[pos + 1];
        printf("Register[%d] = %u (0x%04X)\n", i, value, value);
    }
    return 0;
}
