import type { CExample } from './model';
import tcpSource from './examples/tcp.c?raw';
import udpSource from './examples/udp.c?raw';
import multicastSource from './examples/multicast.c?raw';
import serialSource from './examples/serial.c?raw';

export const networkExamples: CExample[] = [
  {
    title: 'TCP 客户端与服务端',
    filename: 'tcp.c',
    source: tcpSource,
    requirement: '在同一台 Linux 电脑的同一目录打开两个终端。先运行服务端，确保本机 TCP 端口 19000 空闲。',
    steps: [
      {
        title: '终端 1 · 服务端监听',
        command: './tcp server',
        hint: '看到 Listening on 127.0.0.1:19000 后保留终端。bind 绑定本机地址，listen 开始监听，accept 等待客户端。',
      },
      {
        title: '终端 2 · 客户端连接并请求状态',
        command: './tcp client',
        hint: '终端 1 显示 STATUS，终端 2 收到 OK。程序只处理一次连接，再试时先重新启动服务端。',
      },
    ],
    note: '本例用关闭写方向表示消息结束，读方向仍能收回复。TCP 本身没有消息边界，长连接通常按长度或分隔符区分报文。',
  },
  {
    title: 'UDP 单播',
    filename: 'udp.c',
    source: udpSource,
    requirement: '在同一台 Linux 电脑的同一目录打开两个终端。先运行接收端，确保本机 UDP 端口 19001 空闲。',
    steps: [
      {
        title: '终端 1 · 等待一个数据报',
        command: './udp recv',
        hint: '看到 Waiting on 127.0.0.1:19001 后再发送。recvfrom 会一起给出数据和来源地址。',
      },
      {
        title: '终端 2 · 发送 4 个二进制字节',
        command: './udp send',
        hint: '回到终端 1，核对 4 bytes: FE 01 00 4A。来源端口由系统分配，不必等于 19001。中间的 00 也算一个字节。',
      },
    ],
    note: 'Sent 只表示本机已提交发送。接收端收到一条就退出；如果先发后收，请在接收端等待时重新发送。按 Ctrl+C 结束等待。',
  },
  {
    title: 'UDP 组播',
    filename: 'multicast.c',
    source: multicastSource,
    requirement: '需要 Linux 的 lo 回环接口和空闲 UDP 端口 24576。在同一台电脑的同一目录打开两个终端，先让接收端加组。',
    steps: [
      {
        title: '终端 1 · 绑定端口并加入组播组',
        command: './multicast recv',
        hint: '看到 Joined 239.10.10.10:24576 on lo 后再发送。239.10.10.10 是组地址，lo 是接收接口。',
      },
      {
        title: '终端 2 · 从回环接口发送',
        command: './multicast send',
        hint: '终端 1 应显示 hello group，关闭套接字后自动退组。发送端只需指定出口和组地址，无需加组。',
      },
    ],
    note: '本例只走本机回环接口，TTL 为 0，不能用来验证交换机或其他设备。按 Ctrl+C 可结束等待。',
  },
];

export const serialExamples: CExample[] = [
  {
    title: '伪终端模拟串口接收',
    filename: 'serial.c',
    source: serialSource,
    requirement: '需要 Linux 的 /dev/ptmx 和 /dev/pts。只用一个终端，无需接入设备。程序自动创建一对伪终端，接收端只读。',
    steps: [
      {
        title: '模拟设备发送，按 HEX 查看接收结果',
        command: './serial',
        hint: '第一行是临时接收端路径，第二行应为 6 bytes: FE 01 00 4A 0D 0A。00 是数据，0D 0A 是回车和换行。',
      },
      {
        title: '检查退出状态',
        command: 'echo $?',
        hint: '在同一终端紧接着执行。0 表示读满 6 字节；非 0 时，先看上一条的错误信息和接收字节数。',
      },
    ],
    note: '伪终端可以练习原始模式、分次读取和超时，不能验证真实波特率、接线或 RS-485 收发方向。退出后自动释放本次虚拟端口。',
  },
];
