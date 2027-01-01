# 依依课堂 · Linux 命令速查

## v1.10.0 更新日志（2027-01-01）

Windows 客户端的 17 个工具均可打开「依依课堂」，本版收录 33 个主题、93 条命令示例。网络、串口保留原有入门演示，点击「Linux 命令」可切换到操作步骤；其他工具直接进入命令页。文本处理跟随当前标签页，网络调试跟随演示中的通信方式。

## 到 Linux 电脑上怎么看

在任一命令页点「导出全部速查表」，把下载的 HTML 文件复制到 U 盘，在 Linux 上用浏览器打开即可。也可以直接取用[随本版提供的离线速查表](../out/dist/CloudYiAssistant-Linux-Guide-1.10.0.html)，在 GitHub 文件页下载原文件。点目录跳转，用 Ctrl+F 搜索、Ctrl+P 打印。HTML 没有脚本、外部资源或用户会话数据。

这不是 Linux 客户端。阅读速查表不依赖网络或安装软件，但运行示例需要 Linux 终端和每节注明的命令行工具。发行版、工具版本及权限会影响可用选项。课堂不会在本机或远端执行命令；先阅读条件，按实际环境替换路径、设备名和端口，再逐条操作。

## 从问题入手

- **谁在用端口？** 打开「端口管理 → TCP 监听」，将 8080 换成目标端口，查 LISTEN 和 PID，再用进程号查程序名。切到「TCP 已连接」区分本地端口与对端端口；UDP 接收端单独查「UDP 占用」。课堂不结束进程。
- **程序没收到数据？** 在「网络调试助手」先看通信方向，再按 Linux 命令页的终端编号做本机回环练习。广播只演示如何认地址；本机练习成功不代表其他设备已收到。打开课堂不会停止已有的真实收发。
- **设备调试**：串口从设备名、权限、占用、参数开始；仅在允许打开的空闲测试串口上尝试接收。MQTT 使用本机临时 Broker，Modbus 使用本机测试模拟器或静态报文。十六进制报文分析器提供按偏移、字节序和类型读取数字的例子。
- **系统与文件**：系统中心查网卡、IP、网关、DNS 和资源；软件卸载只演示查包与模拟移除。定位依赖已配置的接收机，坐标换算可独立练习。图片转换和长截图拼接把结果输出到新目录；手工分段拼接不会自动去掉重叠部分。
- **数据处理**：JSON、文本比较、Base64、Hex、URL、哈希、时间戳和 SQLite 只读查询均有本地示例。

## 维护与验证

课程数据在 `frontend/src/toolbox/linux/`。界面与 HTML 导出共用静态内容，不读取工具输入框、设备信息、剪贴板或 AI 配置。使用本地生产预览服务，设置 `PACKET_TEST_URL` 和可选的 `PACKET_TEST_BROWSER`，运行 `node scripts/test-linux-classroom-ui.cjs`。测试使用模拟宿主，验证所有工具、复制与失败提示、切换、窄窗口和无脚本离线导出，下载结果保存在 `artifacts/linux-classroom/`。测试不执行示例命令，也不替代真实设备验证。

命令手册：[ss](https://man7.org/linux/man-pages/man8/ss.8.html)、[OpenBSD nc](https://manpages.debian.org/bookworm/netcat-openbsd/nc.1.en.html)、[dd](https://man7.org/linux/man-pages/man1/dd.1.html)、[stty](https://man7.org/linux/man-pages/man1/stty.1.html)、[Mosquitto](https://mosquitto.org/man/mosquitto-8.html)、[mbpoll](https://github.com/epsilonrt/mbpoll)、[Python struct](https://docs.python.org/3/library/struct.html)、[CartConvert](https://geographiclib.sourceforge.io/html/CartConvert.1.html)、[ImageMagick](https://imagemagick.org/command-line-options/)、[jq](https://jqlang.org/manual/)、[SQLite](https://www.sqlite.org/cli.html)。
