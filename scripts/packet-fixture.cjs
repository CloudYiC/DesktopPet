// Synthetic Ethernet II / IPv4 / UDP frame. No captured device data.
const UDP_HEX = [
  '00 11 22 33 44 55 66 77 88 99 AA BB 08 00 45 00',
  '00 34 12 34 40 00 40 11 00 00 C0 A8 0B 66 C0 A8',
  '0B 9E 60 00 60 00 00 20 00 00 01 80 00 10 C0 A8',
  '0B 66 C0 A8 0B 9E 5D C2 01 3C 26 D8 9D F4 00 00',
  '00 01',
].join(' ');

module.exports = { UDP_HEX };
