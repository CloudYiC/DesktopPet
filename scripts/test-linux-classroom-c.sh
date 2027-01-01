#!/usr/bin/env bash
# Run on Linux: bash scripts/test-linux-classroom-c.sh [prebuilt-example-directory]
# Only synthetic data, /dev/pts, lo and the current network namespace are used.
set -euo pipefail
if (( $# )); then
    cd "$1"
else
    src=$(cd "$(dirname "$0")/../frontend/src/toolbox/linux/examples" && pwd)
    work=$(mktemp -d)
    echo "Building examples in $work"
    cd "$work"
    for file in "$src"/*.c; do
        cc -std=c11 -Wall -Wextra -Werror -O2 "$file" -o "$(basename "$file" .c)"
    done
fi

expect() {
    local text=$1 actual
    shift
    actual=$(timeout 5 "$@")
    if [[ $actual != *"$text"* ]]; then
        echo "Expected $text, got $actual" >&2
        exit 1
    fi
}
reject() {
    if "$@" 2>/dev/null; then
        echo "Invalid input accepted: $*" >&2
        exit 1
    fi
}
expect 'E4 BA 91 E4 BE 9D' ./hex encode '云依'
expect '云依' ./hex decode 'E4 BA 91 E4 BE 9D'
expect '254 1 0 74' ./hex decimal 'FE 01 00 4A'
reject ./hex decode 'F'
expect '%E4%B8%B2%E5%8F%A3%20A%2FB' ./url component '串口 A/B'
expect 'A/B C+D' ./url decode 'A%2FB%20C+D'
expect 'A/B C+D' ./url form 'A%2FB+C%2BD'
reject ./url decode '%A'
expect 'little=1465 big=47365' ./packet B9 05
expect 'little=1.5' ./packet 00 00 C0 3F
expect 'little=264.83313' ./packet 53 E1 45 80 54 8D 70 40
reject ./packet 00 01 02
expect '235 (0x00EB)' ./modbus 01 03 02 00 EB F8 0B
expect '300 (0x012C)' ./modbus 01 03 04 00 EB 01 2C 8A 4A
reject ./modbus 01 03 02 00 EB F8 0A
expect '127.0.0.1' ./interfaces lo
reject ./ports 0
reject ./ports 65536
reject ./ports 80x
expect '6 bytes: FE 01 00 4A 0D 0A' ./serial
echo 'PASS: Hex, URL, fields, RTU, IPv4, port validation, pseudo-terminal'

# Do not send if a listener could not start. The timeout bounds every wait.
pair() {
    local program=$1 listen=$2 send=$3 want=$4 reply=$5
    local listener output
    output=$(
        timeout 7 "./$program" "$listen" &
        listener=$!
        sleep 0.3
        kill -0 "$listener" || exit 1
        if [[ $program == tcp ]]; then
            expect '19000: LISTEN' ./ports 19000
        fi
        expect "$reply" "./$program" "$send"
        wait "$listener"
    )
    [[ $output == *"$want"* ]]
    echo "PASS: $program on loopback"
}
pair tcp server client STATUS OK
pair udp recv send '4 bytes: FE 01 00 4A' 'Sent 4 bytes'
pair multicast recv send 'hello group' 'Sent on lo'
