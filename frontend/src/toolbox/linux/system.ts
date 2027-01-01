import type { LinuxLesson } from './model';
import interfacesSource from './examples/interfaces.c?raw';
import portsSource from './examples/ports.c?raw';

export const systemLessons: Record<string, LinuxLesson> = {
  'port-manager': {
    cExamples: [{
      title: '查询本地 TCP 监听',
      filename: 'ports.c',
      source: portsSource,
      requirement: '需要 Linux 的 /proc/net/tcp 和 /proc/net/tcp6。输入 1～65535 的十进制端口。程序只读取本地表，不连接、不绑定端口。',
      steps: [
        {
          title: '检查一个端口',
          command: './ports 8080',
          hint: 'LISTEN 表示当前网络命名空间中有 IPv4 或 IPv6 套接字在该端口监听。incomplete data 表示表缺失、无法访问或读取不完整。',
        },
        {
          title: '用 ss 核对监听地址',
          command: "ss -ltn 'sport = :8080'",
          hint: '两步里的端口要一致。程序仅按本地端口匹配；用 iproute2 的 ss 可进一步查看具体地址。两次查询间状态可能改变。',
        },
      ],
      note: '这不是端口可用性测试。未看到监听不代表一定能绑定；有监听也不代表外部可以连接。不查 UDP、进程或容器外的端口。',
    }],
    summary: '程序提示端口被占用？先按协议查本地端口，再用进程号确认是谁在用。',
    topics: [
      {
        title: 'TCP 监听',
        exampleFile: 'ports.c',
        requirement: '需要 iproute2 的 ss 和 procps 的 ps。把 8080 换成服务使用的本地端口。',
        steps: [
          {
            title: '查 8080 是否正在监听',
            command: "ss -ltnp 'sport = :8080'",
            hint: '看 LISTEN 行的本地地址和 pid=。只有表头表示当前未查到这个监听端口，不代表一定能绑定成功。',
          },
          {
            title: '按 PID 确认进程',
            command: 'ps -p 1234 -o pid,user,comm',
            hint: '把 1234 换成上一步的 pid。三列依次是进程号、所属用户、程序名。不要把端口号当作进程号。',
          },
          {
            title: '忘了端口？列出所有 TCP 监听',
            command: 'ss -ltnp',
            hint: '127.0.0.1 仅限本机；0.0.0.0 表示绑定所有本地 IPv4 地址，不代表防火墙已放行。',
          },
        ],
        note: '看得到端口却没有进程名，可能是权限限制。以上命令只查看当前网络命名空间，不会结束进程。',
      },
      {
        title: 'UDP 占用',
        requirement: '需要 ss。用本机接收数据的端口替换 9000，而不是对方的发送端口。',
        steps: [
          {
            title: '列出等待接收的 UDP 端口',
            command: 'ss -lunp',
            hint: 'UDP 不像 TCP 那样建立连接。常见的 UNCONN 表示未指定固定对端，并不表示故障。',
          },
          {
            title: '查本地 9000，包括已指定对端的 UDP',
            command: "ss -uanp 'sport = :9000'",
            hint: '看 Local Address:Port 和 pid=。可能有多个程序共用端口；有记录也不能证明已经收到数据。',
          },
        ],
      },
      {
        title: 'TCP 已连接',
        requirement: '需要 ss。以 9000 为例：服务端看本地端口，客户端看对端端口。',
        steps: [
          {
            title: '服务端：哪些客户端连到了本机？',
            command: "ss -tnp state established 'sport = :9000'",
            hint: '每一行对应一条已建立的连接，Peer Address:Port 是对方的地址和端口。只有监听、还没有客户端时，这里不会列出连接。',
          },
          {
            title: '客户端：本机是否已连到对方的服务？',
            command: "ss -tnp state established 'dport = :9000'",
            hint: '核对对端 IP 是否是目标设备。客户端的本地端口通常是系统临时分配的，不必也是 9000。已连接不代表应用已返回正确数据。',
          },
        ],
      },
    ],
  },
  'system-inspector': {
    cExamples: [{
      title: '列出网卡 IPv4 与掩码',
      filename: 'interfaces.c',
      source: interfacesSource,
      requirement: '使用 Linux C 库的 getifaddrs，只读取当前网络命名空间的接口信息，不更改系统配置。',
      steps: [
        {
          title: '查看所有已配置的 IPv4 地址',
          command: './interfaces',
          hint: '三列依次为接口名、IPv4 地址和子网掩码。一个接口可能显示多行；没有 IPv4 的接口不会出现。',
        },
        {
          title: '按接口名筛选',
          command: './interfaces lo',
          hint: '回环接口 lo 通常显示 127.0.0.1 和 255.0.0.0。把 lo 换成第一列的实际名称即可查其他接口。',
        },
      ],
      note: '输出包含虚拟接口，不能用行数推断物理网卡数。No matching IPv4 address 表示没有匹配的 IPv4 地址，请核对接口名和配置。',
    }],
    summary: '核对网卡、IP、网关和 DNS，或查看系统资源。以下查询不会更改网络配置。',
    topics: [
      {
        title: '网卡与 IPv4',
        exampleFile: 'interfaces.c',
        requirement: '需要 iproute2。最后一步适用于由 NetworkManager 管理网络的系统。',
        steps: [
          {
            title: '看接口名称、状态和 MAC 地址',
            command: 'ip -br link',
            hint: '每行一个接口。lo 是本机回环，列表可能包含虚拟接口，不能直接当成物理网卡数量。',
          },
          {
            title: '查 IPv4 地址和掩码',
            command: 'ip -br -4 addr',
            hint: '例如 192.168.1.20/24 中，斜杠前是 IP，/24 对应子网掩码 255.255.255.0。',
          },
          {
            title: '查默认网关',
            command: 'ip -4 route show default',
            hint: 'via 后面是下一跳网关，dev 后面是出口网卡。仅用于设备直连的网卡可以没有默认网关。',
          },
          {
            title: '按接口查看 DNS',
            command: 'nmcli -f GENERAL.DEVICE,IP4.DNS device show',
            hint: '先找到对应的接口名，再看 IP4.DNS。若系统没有 nmcli，可查看 /etc/resolv.conf；里面可能只有本地代理地址。',
          },
        ],
      },
      {
        title: '系统与资源',
        requirement: '常见 Linux 发行版，使用系统自带工具及 util-linux、procps。',
        steps: [
          {
            title: '确认发行版与版本',
            command: 'cat /etc/os-release',
            hint: '先看 PRETTY_NAME。选择对应的软件包时，再核对 ID 和 VERSION_ID。',
          },
          {
            title: '查 CPU 与架构',
            command: 'lscpu',
            hint: '看 Architecture 和 CPU(s)。x86_64 与 aarch64 是不同架构；逻辑 CPU 数不一定等于物理核心数。',
          },
          {
            title: '查剩余内存',
            command: 'free -h',
            hint: '看 Mem 行的 available，比只看 free 更能反映可供新程序使用的内存。',
          },
          {
            title: '查当前目录所在磁盘的可用空间',
            command: 'df -h .',
            hint: 'Avail 是可用空间，Use% 是已用比例。把点换成其他路径即可检查对应文件系统。',
          },
        ],
      },
    ],
  },
  'software-uninstaller': {
    summary: '先确认安装来源，再预演移除会影响哪些软件包。示例不实际卸载，也不清理用户文件。',
    topics: [
      {
        title: '判断安装来源',
        requirement: '以 nano 文本编辑器为例。程序命令名和软件包名有时不同。',
        steps: [
          {
            title: '确认系统使用的包管理工具',
            command: 'command -v apt-get rpm dnf snap flatpak',
            hint: '有路径的工具才可用。Debian、Ubuntu 常用 APT；Fedora、RHEL 常用 RPM。多种工具可能同时存在。',
          },
          {
            title: '定位可执行文件',
            command: 'command -v nano',
            hint: '例如 /usr/bin/nano。用实际路径在对应的标签里查归属；无输出只说明当前环境找不到此命令。',
          },
        ],
        note: 'Snap、Flatpak 或手动解压的软件不一定在系统软件包数据库中，不要直接删除程序目录。',
      },
      {
        title: 'Debian / Ubuntu',
        requirement: '需要 dpkg-query、apt-get。替换实际路径和包名，保留 -s 模拟选项。',
        steps: [
          {
            title: '查路径属于哪个软件包',
            command: 'dpkg-query -S /usr/bin/nano',
            hint: '冒号前通常是软件包名。查无结果时应先确认路径和安装来源。',
          },
          {
            title: '预演移除，不实际执行',
            command: 'apt-get -s remove nano',
            hint: '查看 Remv 行，检查是否会连带移除其他程序。模拟结果受当前权限和软件包状态影响。',
          },
        ],
      },
      {
        title: 'Fedora / RHEL',
        requirement: '需要 rpm。替换实际路径和包名，保留 --test 模拟选项。',
        steps: [
          {
            title: '查文件归属',
            command: 'rpm -qf /usr/bin/nano',
            hint: '结果通常包含包名、版本和架构。示例的包名是 nano。',
          },
          {
            title: '预演移除，核对依赖',
            command: 'rpm --test -e nano',
            hint: '若出现 Failed dependencies，说明其他软件依赖此包。无报错也不代表已经卸载；权限不足时请联系管理员。',
          },
        ],
      },
    ],
  },
  coordinates: {
    summary: '有接收机时可读取本机定位；没有设备也可以用示例坐标练习 WGS 84 换算。',
    topics: [
      {
        title: '读取定位',
        requirement: '本机已连接 GNSS 接收机，且 gpsd 已配置并运行。需要 gpspipe 和 jq。',
        steps: [
          {
            title: '确认能收到接收机数据',
            command: 'gpspipe -w -n 10',
            hint: '最多读取 10 条 JSON 消息。找 class 为 TPV 的定位记录。若一直等待可按 Ctrl+C 退出。',
          },
          {
            title: '只看有效定位的时间和坐标',
            command: `gpspipe -w -n 30 | jq 'select(.class == "TPV" and .mode >= 2 and .lat != null and .lon != null) | {time,lat,lon,altHAE}'`,
            hint: 'lat 是纬度，lon 是经度。altHAE 是椭球高（米），null 不是零。没有输出时检查卫星信号和设备状态。',
          },
        ],
        note: '这些指令读取本机 gpsd，不根据 IP 地址推算位置。分享终端输出前请遮盖真实位置。',
      },
      {
        title: '地心坐标 ECEF',
        requirement: '需要 GeographicLib 的 CartConvert。输入顺序是纬度、经度（度）、椭球高（米），不是海拔。',
        steps: [
          {
            title: '大地坐标转地心坐标',
            command: "echo '0 0 0' | CartConvert",
            hint: '示例在赤道与本初子午线交点。输出 X、Y、Z 约为 6378137、0、0，单位为米。',
          },
          {
            title: '反算纬度、经度和椭球高',
            command: "echo '6378137 0 0' | CartConvert -r",
            hint: '结果应接近 0、0、0。用自己的 X、Y、Z 替换示例即可反查。',
          },
        ],
      },
      {
        title: '东北天 ENU',
        requirement: '需要 CartConvert。-l 后是固定参考点：北纬 30°、东经 120°、椭球高 10 米。',
        steps: [
          {
            title: '看目标相对参考点偏了多少',
            command: "echo '30 120 15' | CartConvert -l 30 120 10",
            hint: '输出依次是东、北、天（米）。示例只升高 5 米，结果约为 0、0、5。',
          },
          {
            title: '反算偏移后的地理位置',
            command: "echo '0 0 5' | CartConvert -r -l 30 120 10",
            hint: '结果应接近 30、120、15。正反算必须使用同一个参考点。',
          },
        ],
      },
    ],
  },
  'long-screenshot': {
    summary: '网页可以直接截取整页。其他窗口可分段截图后拼接，Linux 没有适用于所有桌面的统一滚动截图命令。',
    topics: [
      {
        title: '分段拼接',
        requirement: '需要 ImageMagick 7。用桌面截图工具截取同宽、不重复的上下两段，保存为 01.png 和 02.png，在图片目录执行。',
        steps: [
          {
            title: '检查两张图的像素尺寸',
            command: 'magick identify 01.png 02.png',
            hint: '例如 1200x800 和 1200x600，前面的宽度应相同。先裁掉重复的标题栏和重叠区域。',
          },
          {
            title: '从上到下拼成长图',
            command: 'out=$(mktemp -d ./capture.XXXXXX) && magick 01.png 02.png -append "$out/long.png" && echo "$out/long.png"',
            hint: '终端会打印新图片的路径，原图不变。示例结果为 1200x1400。更多图片按顺序加在 -append 前。',
          },
        ],
        note: '只截网页时，在 Firefox 普通网页按 Ctrl+Shift+S，选择“保存完整页面”并下载。内部滚动区域可能只保留可见内容。',
      },
    ],
  },
  'image-toolbox': {
    summary: '在本地调整图片尺寸、方向和格式。每次导出都新建一个随机命名的子目录，保留原图。',
    topics: [
      {
        title: '缩放与转换',
        requirement: '需要 ImageMagick 7 和可写的图片目录。把 photo.jpg 换成自己的单张图片路径，带空格的路径用双引号包住。',
        steps: [
          {
            title: '查看格式和尺寸',
            command: 'magick identify photo.jpg',
            hint: '输出里的 JPEG、PNG 等是图片格式，类似 1920x1080 的数字是宽和高，单位为像素。',
          },
          {
            title: '按比例缩小并保存为 PNG',
            command: `out=$(mktemp -d ./image.XXXXXX) && magick photo.jpg -auto-orient -resize '1280x1280>' "$out/small.png" && echo "$out/small.png"`,
            hint: '最长边不超过 1280 像素，小图不放大。保留尺寸参数外的引号，避免终端把 > 当成重定向。',
          },
          {
            title: '转成 WebP',
            command: 'out=$(mktemp -d ./image.XXXXXX) && magick photo.jpg -auto-orient -quality 85 "$out/photo.webp" && echo "$out/photo.webp"',
            hint: '85 是输出质量参数，不是压缩百分比。若报缺少编码器，请检查本机 ImageMagick 是否支持 WebP。',
          },
          {
            title: '顺时针旋转 90°',
            command: 'out=$(mktemp -d ./image.XXXXXX) && magick photo.jpg -auto-orient -rotate 90 "$out/turned.png" && echo "$out/turned.png"',
            hint: '打开终端打印的路径核对方向。把 -rotate 90 换成 -flop 可左右镜像，换成 -flip 可上下翻转。',
          },
        ],
      },
    ],
  },
};
