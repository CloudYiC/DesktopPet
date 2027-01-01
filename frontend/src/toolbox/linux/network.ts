import type { LinuxLesson } from './model';
import { networkExamples, serialExamples } from './ioExamples';
import modbusSource from './examples/modbus.c?raw';
import packetSource from './examples/packet.c?raw';

export const networkLessons: Record<string, LinuxLesson> = {
  'network-debugger': {
    cExamples: networkExamples,
    summary: '在同一台 Linux 电脑上开两个终端，一边接收，另一边发送。127.0.0.1 只指本机。各练习独立进行，用 Ctrl+C 结束等待。',
    topics: [
      {
        title: 'TCP 客户端',
        exampleFile: 'tcp.c',
        requirement: '需要 OpenBSD 版 nc（netcat-openbsd）。先让终端 1 模拟设备，再让终端 2 主动连接。',
        steps: [
          {
            title: '终端 1 · 等待连接，自动返回状态',
            command: `printf 'OK\\n' | nc -N -l 127.0.0.1 9000`,
            hint: '空白表示正在等连接。若提示地址已占用，请给两条命令换同一个空闲端口。',
          },
          {
            title: '终端 2 · 连接并发一行文字',
            command: `printf 'STATUS\\n' | nc -N 127.0.0.1 9000`,
            hint: '终端 1 收到 STATUS，终端 2 收到预设的 OK。-N 让 nc 在输入结束后关闭发送方向，仍能接收对方的数据。',
          },
        ],
        note: '此处 OK 是连接后自动发出的示例，不代表设备理解了指令。若连接被拒绝，检查终端 1 是否还在监听。',
      },
      {
        title: 'TCP 服务端',
        exampleFile: 'tcp.c',
        requirement: '需要 OpenBSD 版 nc 和 iproute2 的 ss。这次让设备先上报，本机只接收。',
        steps: [
          {
            title: '终端 1 · 启动本机监听',
            command: 'nc -l 127.0.0.1 9000',
            hint: '保持这个终端打开。-l 表示等待客户端接入，还没有设备连上。',
          },
          {
            title: '终端 2 · 核对监听地址',
            command: `ss -ltn 'sport = :9000'`,
            hint: '看到 LISTEN 和 127.0.0.1:9000 即可继续。这个地址不接受其他电脑的连接。',
          },
          {
            title: '终端 2 · 模拟设备主动上报',
            command: `printf 'temp=23.5\\n' | nc -N 127.0.0.1 9000`,
            hint: '回到终端 1 看 temp=23.5。要再次演练，先重新运行监听命令。谁先发起连接，谁就是客户端。',
          },
        ],
      },
      {
        title: 'UDP',
        exampleFile: 'udp.c',
        requirement: '需要 OpenBSD 版 nc 和 iproute2。先试单播，再查看网卡的广播地址，不向局域网发送。',
        steps: [
          {
            title: '终端 1 · 等待本机 UDP 数据',
            command: 'nc -u -l 127.0.0.1 9000',
            hint: '-u 表示 UDP。这里绑定本地端口收数据，不需要像 TCP 那样建立连接。',
          },
          {
            title: '终端 2 · 单播一条消息',
            command: `printf 'hello UDP\\n' | nc -u -w 1 127.0.0.1 9000`,
            hint: '终端 1 显示 hello UDP 才说明收到了。终端 2 空闲约 1 秒会退出，仅凭退出不能判断送达。',
          },
          {
            title: '终端 2 · 分清单播与广播',
            command: 'ip -4 address show',
            hint: '例如 inet 192.168.1.8/24 后的 brd 192.168.1.255 是该网段的广播地址。普通设备地址是单播，不要只看最后一段。',
          },
        ],
      },
      {
        title: 'UDP 组播',
        exampleFile: 'multicast.c',
        requirement: '需要 socat 和 iproute2。仅在 Linux 回环接口 lo 上演练，使用组地址 239.10.10.10、端口 24576。',
        steps: [
          {
            title: '终端 1 · 绑定端口并在 lo 加组',
            command: 'socat -u UDP4-RECV:24576,bind=239.10.10.10,ip-add-membership=239.10.10.10:127.0.0.1,range=127.0.0.1/32 -',
            hint: '保留终端 1 等待消息。ip-add-membership 指定加组的接口，range 仅接收本机 127.0.0.1 发来的数据。',
          },
          {
            title: '终端 2 · 检查加组结果',
            command: 'ip maddress show dev lo',
            hint: '在 inet 行找 239.10.10.10。这里只说明接口上有组成员，仍需核对接收端口。',
          },
          {
            title: '终端 2 · 通过 lo 发一条消息',
            command: `printf 'hello group\\n' | socat -u - UDP4-DATAGRAM:239.10.10.10:24576,bind=127.0.0.1,ip-multicast-if=127.0.0.1,ip-multicast-loop=1,ip-multicast-ttl=0`,
            hint: '终端 1 应显示 hello group，按 Ctrl+C 停止接收并退组。发送方不必加组。TTL 为 0，仅在本机验证，不能证明其他设备能收到。',
          },
        ],
      },
    ],
  },
  'serial-debugger': {
    cExamples: serialExamples,
    summary: '先确认 Linux 给串口分配的设备名，再核对波特率、数据位、校验和停止位。没有设备也可以练习文本与 HEX 的区别。',
    topics: [
      {
        title: '找串口',
        requirement: '常见 USB 转串口使用 ttyUSB 或 ttyACM 名称；下面以 /dev/ttyUSB0 为例，请换成实际设备。',
        steps: [
          {
            title: '查看已识别的 USB 串口',
            command: `find /dev -maxdepth 1 \\( -name 'ttyUSB*' -o -name 'ttyACM*' \\)`,
            hint: '例如 /dev/ttyUSB0。没有输出表示没找到这两类名称，板载串口可能是 /dev/ttyS0 等。',
          },
          {
            title: '区分多台转接器',
            command: 'ls -l /dev/serial/by-id/',
            hint: '查看每个名称后面箭头指向哪个 tty。系统没有生成稳定链接时，这个目录可能不存在。',
          },
          {
            title: '核对设备权限',
            command: 'ls -l /dev/ttyUSB0',
            hint: '查看左侧读写权限和所属组。很多发行版使用 dialout，也可能是其他组。',
          },
          {
            title: '查看当前用户的组',
            command: 'id -nG',
            hint: '和上一步对照。若遇到 Permission denied，联系管理员核对组或设备授权。',
          },
        ],
      },
      {
        title: '参数与接收',
        requirement: '需要 GNU coreutils。仅在允许打开的空闲测试串口上查看；打开串口本身可能改变控制线、触发设备复位。',
        steps: [
          {
            title: '查看哪些进程正在使用串口',
            command: 'fuser -v /dev/ttyUSB0',
            hint: '需要 psmisc 的 fuser。查看 PID 和 COMMAND；没有输出也可能是权限不足，不能据此断定端口空闲。',
          },
          {
            title: '确认端口可用后查看当前设置',
            command: 'stty -F /dev/ttyUSB0 -a',
            hint: '例如 speed 115200 baud、cs8、-parenb、-cstopb 分别对应 115200、8 数据位、无校验、1 停止位，即 115200 8N1。',
          },
          {
            title: '仅在已设原始模式、关闭回显时接收',
            command: 'timeout 5s dd if=/dev/ttyUSB0 bs=1 count=64 status=none | od -An -tx1 -v',
            hint: '使用现有设置，最多读 64 字节或等 5 秒，结束后按 HEX 显示。设备须能自动上报；若启用 echo 或 icanon，请跳过此步。',
          },
        ],
        note: '参数只能说明本机的设置，不能识别 RS-232、422 或 485 的电气接口，仍要核对设备手册和转接器。',
      },
      {
        title: '文本与 HEX',
        requirement: '只用 printf 和 od 在终端查看字节，不打开串口，不给设备发数据。',
        steps: [
          {
            title: '把 41 当作两个字符',
            command: `printf '%s' '41' | od -An -tx1`,
            hint: '得到 34 31，这两个字节分别表示字符 4 和 1。',
          },
          {
            title: '把 41 当作一个十六进制字节',
            command: `printf 'A' | od -An -tx1`,
            hint: '得到 41。设备手册写的是字节 0x41 时，HEX 模式填 41，文本模式填 A，效果相同。',
          },
          {
            title: '核对行尾',
            command: `printf 'A\\r\\n' | od -An -tx1`,
            hint: '得到 41 0d 0a，多出的两字节是回车和换行。是否追加要看协议。',
          },
        ],
      },
    ],
  },
  'mqtt-debugger': {
    summary: '先启动本机 Broker，再订阅主题，最后发布一条测试消息。Broker 负责按主题把消息转给订阅者。',
    topics: [
      {
        title: '本机发布与订阅',
        requirement: '需要 Mosquitto 2.x 和 mosquitto-clients。开三个终端，只用空闲的本机测试端口 18883，勿连接业务 Broker。',
        steps: [
          {
            title: '终端 1 · 启动临时 Broker',
            command: 'mosquitto -p 18883 -v',
            hint: '2.x 不指定配置文件时默认只允许本机连接。看到启动日志后保留此终端；若端口被占用，停止练习或给三条命令统一换端口。',
          },
          {
            title: '终端 2 · 等待一条状态消息',
            command: `mosquitto_sub -h 127.0.0.1 -p 18883 -t 'lesson/+/state' -v -C 1`,
            hint: '引号内的 + 匹配一层主题。等终端 1 显示订阅记录后再发布，-v 会同时打印主题和内容。',
          },
          {
            title: '终端 3 · 发布温度',
            command: `mosquitto_pub -h 127.0.0.1 -p 18883 -t 'lesson/device1/state' -m '{"temp":23.5}'`,
            hint: '终端 2 应出现 lesson/device1/state 和温度 JSON，然后退出。若没收到，检查订阅顺序、端口和主题大小写。',
          },
        ],
        note: '本例不保留消息。再试一次时先重新订阅。练习结束回到终端 1 按 Ctrl+C 关闭临时 Broker。',
      },
    ],
  },
  'modbus-debugger': {
    cExamples: [{
      title: '校验 RTU 响应，读出保持寄存器',
      filename: 'modbus.c',
      source: modbusSource,
      requirement: '离线解析一帧功能码 03 的正常读响应，每个参数是两位 HEX。程序不打开串口，也不连接模拟器。',
      steps: [
        {
          title: '读取一个寄存器',
          command: './modbus 01 03 02 00 EB F8 0B',
          hint: '看到 CRC OK 和 235。数据区 00 EB 高字节在前，末尾校验值 F8 0B 则是低字节在前。',
        },
        {
          title: '读取两个寄存器',
          command: './modbus 01 03 04 00 EB 01 2C 8A 4A',
          hint: '数据长度为 4 字节，结果为 235 和 300。下标 0、1 是本次返回的顺序，起始寄存器地址要看请求帧。',
        },
      ],
      note: '若报 CRC mismatch，先检查是否复制完整。不要带上日志时间、方向标记，也不要混入 Modbus TCP 报文。',
    }],
    summary: '把手册上的寄存器编号换成协议地址，再按寄存器类型读取。以下例子只读，不写设备。',
    topics: [
      {
        title: 'Modbus TCP 读寄存器',
        requirement: '需要 mbpoll、ss 和已运行的本机 Modbus TCP 测试模拟器。示例端口 1502、设备 ID 1，保持寄存器 0 和 1 可读。',
        steps: [
          {
            title: '确认模拟器已启动',
            command: `ss -ltn 'sport = :1502'`,
            hint: '应能看到对应的监听端口。请确认它是你的测试模拟器；若没启动，可以先看「离线读报文」。',
          },
          {
            title: '读两个保持寄存器',
            command: 'mbpoll -m tcp -p 1502 -a 1 -t 4 -0 -r 0 -c 2 -1 127.0.0.1',
            hint: '-t 4 选保持寄存器，对应功能码 03。-0 让地址从 0 起算，-r 0 从第一个读，-c 2 读两个，-1 只轮询一次。',
          },
          {
            title: '按十六进制复查',
            command: 'mbpoll -m tcp -p 1502 -a 1 -t 4:hex -0 -r 0 -c 2 -1 127.0.0.1',
            hint: '若模拟器的值是 235，则对应 0x00EB。若返回 Illegal Data Address，核对手册中的起始地址和范围。',
          },
        ],
        note: '常见五位参考编号 40001 对应保持寄存器的协议地址 0。不要在命令末尾追加数值，mbpoll 会将其视为写入数据。',
      },
      {
        title: '离线读报文',
        requirement: '需要 xxd 和支持 --endian 的 GNU od。用一条完整的 RTU 读响应演示字段位置，不连设备；要校验 CRC 可看 C 示例。',
        steps: [
          {
            title: '检查站号、功能码和字节数',
            command: `printf '%s' '01 03 02 00 EB F8 0B' | xxd -r -p | od -An -tu1 -N 3`,
            hint: '输出 1 3 2：站号 1，功能码 03，接下来有 2 个数据字节，即一个寄存器。',
          },
          {
            title: '从数据区取出一个值',
            command: `printf '%s' '01 03 02 00 EB F8 0B' | xxd -r -p | od -An -j 3 -N 2 -tu2 --endian=big`,
            hint: '00 EB 按大端无符号数读得 235。仅当手册定义单位为 0.1 ℃ 时才表示 23.5 ℃。末尾两个字节是 CRC，不属于测量值。',
          },
        ],
      },
    ],
  },
  'packet-inspector': {
    cExamples: [{
      title: '从串口 HEX 读出整数、单精度和双精度',
      filename: 'packet.c',
      source: packetSource,
      requirement: '适用于常见 Linux 平台（IEEE 754，浮点与整数字节序一致）。把单个字段按原顺序传入，每个字节写两位 HEX，以空格分隔。',
      steps: [
        {
          title: '两字节 · 比较无符号整数',
          command: './packet B9 05',
          hint: '小端值为 1465，大端值为 47365。取哪个值由手册决定。',
        },
        {
          title: '四字节 · 小端 float',
          command: './packet 00 00 C0 3F',
          hint: '得到 1.5。程序把字节拼成位模式再用 memcpy 复制，不会把整数的值强转成浮点数。',
        },
        {
          title: '八字节 · 小端 double',
          command: './packet 53 E1 45 80 54 8D 70 40',
          hint: '得到约 264.83313。切换到其他报文时，先核对字段偏移、类型、字节序和单位。',
        },
      ],
      note: '示例按参数个数选择演示类型，不能从长度自动判断协议字段的含义。',
    }],
    summary: '按手册确认起点、偏移、长度、字节序和类型。同一组字节按不同规则会得出不同的值。',
    topics: [
      {
        title: '按字段解码',
        requirement: '需要 xxd 和支持 --endian 的 GNU od。把第二组单引号里的 HEX 换成一个完整字段，每字节写两位，不带时间或 ASCII 列。',
        steps: [
          {
            title: '读两字节无符号整数',
            command: `printf '%s' 'B9 05' | xxd -r -p | od -An -tu2 --endian=little`,
            hint: 'xxd 把 HEX 还原为字节，od 按小端读取，得到 1465。改为 --endian=big 则得到 47365。',
          },
          {
            title: '读四字节单精度浮点数',
            command: `printf '%s' '00 00 C0 3F' | xxd -r -p | od -An -tf4 --endian=little`,
            hint: '得到 1.5。f4 表示每 4 字节解读为一个浮点数。若手册规定大端，改为 --endian=big。',
          },
          {
            title: '读八字节双精度浮点数',
            command: `printf '%s' '53 E1 45 80 54 8D 70 40' | xxd -r -p | od -An -tf8 --endian=little`,
            hint: '得到约 264.83313。只有手册确认这 8 字节是以度为单位的小端双精度航向字段，才能读作 264.83313°。',
          },
        ],
      },
      {
        title: '定位字节偏移',
        requirement: '需要支持 --endian 的 GNU od。frame.bin 是从帧头开始的原始二进制文件，不是写着十六进制字符的文本。',
        steps: [
          {
            title: '按十六进制偏移预览前 64 字节',
            command: 'od -Ax -tx1 -v -N 64 frame.bin',
            hint: '左列是从 0 开始的偏移，后面每两位是 1 字节。-v 会展开连续重复的行。',
          },
          {
            title: '跳过开头 4 字节，读 2 字节',
            command: 'od -An -tx1 -j 4 -N 2 frame.bin',
            hint: '对应偏移 4、5，也就是第 5 和第 6 个字节。若手册的偏移从载荷起算，还要加上帧头长度。',
          },
          {
            title: '直接从相同位置读小端整数',
            command: 'od -An -j 4 -N 2 -tu2 --endian=little frame.bin',
            hint: '上一步须看到完整的两个字节，再按 u2 读两字节无符号整数。od 对不足一个数的末尾可能补零，先确认长度再判断结果。',
          },
        ],
      },
    ],
  },
};
