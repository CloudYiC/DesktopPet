/** Stable category identifiers migrated from the CloudYiCSC desktop client. */
export type ToolCategoryId =
  | 'data'
  | 'network'
  | 'system'
  | 'file-conversion';

export interface ToolCategory {
  id: ToolCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  glyph: string;
}

export type ToolRuntime = 'c-core' | 'react' | 'native-system';

export interface ToolDefinition {
  id: string;
  name: string;
  shortName: string;
  description: string;
  keywords?: string[];
  category: ToolCategoryId;
  glyph: string;
  runtime: ToolRuntime;
}

export const TOOL_CATEGORIES: ToolCategory[] = [
  { id: 'data', label: '数据处理', shortLabel: '数据处理', description: '格式化、检查、编码并转换代码和结构化数据。', glyph: '01' },
  { id: 'network', label: '网络与协议', shortLabel: '网络协议', description: '分析 URL、协议、载荷和请求数据。', glyph: '◎' },
  { id: 'system', label: '系统工具', shortLabel: '系统工具', description: '滚动长截图、查看设备环境、管理软件和端口、定位与换算坐标。', glyph: '▣' },
  { id: 'file-conversion', label: '文件处理', shortLabel: '文件处理', description: '预览、调整并转换本地图片文件。', glyph: '⇄' },
];

// Keep the original IDs for request routing, pane preferences and chat histories.
export const TEXT_MODES = [
  { id: 'json-format', name: 'JSON 格式化', keywords: ['JSON 转换', '压缩', '校验 JSON'] },
  { id: 'diff', name: '文本比较', keywords: ['Diff', '差异', '对比', '文本对比'] },
  { id: 'base64', name: 'Base64', keywords: ['Base64 编解码', 'Base64 编码', 'Base64 解码'] },
] as const;
export type TextMode = typeof TEXT_MODES[number];

export function textModeForQuery(query: string): TextMode {
  const term = query.trim().toLowerCase();
  return TEXT_MODES.find(mode => [mode.name, mode.id, ...mode.keywords]
    .some(word => word.toLowerCase().includes(term))) ?? TEXT_MODES[0];
}

/** Tools shown in the workbench are all backed by a working local runtime. */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  { id: 'text-tools', name: '文本处理', shortName: 'Text', description: 'JSON 格式化、文本比较与 Base64 编解码。', keywords: TEXT_MODES.flatMap(mode => [mode.id, ...mode.keywords]), category: 'data', glyph: '{ }', runtime: 'react' },
  { id: 'hex', name: 'Hex 编解码', shortName: 'Hex', description: '在 UTF-8 文本与十六进制字节之间转换。', category: 'data', glyph: '0x', runtime: 'c-core' },
  { id: 'hash', name: '哈希计算', shortName: 'Hash', description: '计算文本的 SHA-256 或 MD5，核对内容是否变动。', keywords: ['摘要', '校验', 'SHA256'], category: 'data', glyph: '#', runtime: 'c-core' },
  { id: 'timestamp', name: '时间戳', shortName: 'Time', description: '将 Unix 秒或毫秒时间戳转换为 UTC 时间。', category: 'data', glyph: '◷', runtime: 'c-core' },
  { id: 'url-encode', name: 'URL 编解码', shortName: 'URL', description: '使用 RFC 3986 C 核心处理 URL 或组件。', category: 'network', glyph: '%', runtime: 'c-core' },
  { id: 'packet-inspector', name: '十六进制报文分析器', shortName: 'Packet', description: '粘贴抓包 Hex，查看字节偏移、协议层与自定义字段。', category: 'network', glyph: 'HEX', runtime: 'c-core' },
  { id: 'network-debugger', name: '网络调试助手', shortName: 'Net Assist', description: 'TCP 客户端与服务端调试，UDP 单播、组播、广播和报文模板。', keywords: ['发包工具', 'Packet Sender', '报文库', 'HEX', '转义字节', '载入文件', '网络课堂', '发送网卡', '批次发包'], category: 'network', glyph: 'NET', runtime: 'native-system' },
  { id: 'serial-debugger', name: '串口调试助手', shortName: 'Serial COM', description: '调试 RS-232、RS-422、RS-485 串口，支持分帧与 CRC 校验。', keywords: ['RS232', 'RS422', 'RS485', 'CRC', '半双工', '全双工', 'RTS', 'HEX', '循环发送'], category: 'network', glyph: 'COM', runtime: 'native-system' },
  { id: 'mqtt-debugger', name: 'MQTT 调试助手', shortName: 'MQTT', description: '连接 MQTT Broker，订阅主题、查看消息并发布数据。', category: 'network', glyph: 'MQ', runtime: 'native-system' },
  { id: 'modbus-debugger', name: 'Modbus 调试助手', shortName: 'Modbus RTU TCP', description: '通过 RTU 或 TCP 读取线圈和寄存器，经确认后写入数据。', category: 'network', glyph: 'MB', runtime: 'native-system' },
  { id: 'system-inspector', name: '系统中心', shortName: 'System', description: '查看系统、硬件与网卡信息，配置 IPv4、掩码、网关和 DNS。', keywords: ['Windows', '资源状态', '网络适配器', '网卡', '以太网', '无线网络', 'Wi-Fi', 'WLAN', 'IP 地址', 'IPv4', '子网掩码', '默认网关', 'DNS', 'DHCP', '静态 IP', 'MAC 地址'], category: 'system', glyph: 'PC', runtime: 'native-system' },
  { id: 'long-screenshot', name: '长截图', shortName: 'Scrolling Screenshot', description: '框选屏幕区域，向下滚动自动拼接，复制或保存 PNG 长图。', keywords: ['滚动截图', '截长图', '截屏', '长截屏', '屏幕截图', '截图工具', 'scroll capture'], category: 'system', glyph: '▤', runtime: 'native-system' },
  { id: 'port-manager', name: '端口管理', shortName: 'Ports', description: '查看 IPv4 TCP/UDP 端口，并经确认结束非关键进程。', category: 'system', glyph: ':80', runtime: 'native-system' },
  { id: 'software-uninstaller', name: '软件卸载', shortName: 'Uninstall', description: '启动注册卸载程序，并审核清理配置、插件、缓存与程序残留。', category: 'system', glyph: 'APP', runtime: 'native-system' },
  { id: 'coordinates', name: '定位与坐标转换', shortName: 'Coordinates', description: '获取当前经纬度，换算大地、地心地固和东北天坐标。', keywords: ['当前位置', '坐标系', 'WGS84', 'WGS 84', 'GPS', 'GNSS', '北斗', 'BLH', 'LLA', 'ECEF', 'ENU', '椭球高', '参考点'], category: 'system', glyph: 'GEO', runtime: 'react' },
  { id: 'image-toolbox', name: '图片转换器', shortName: 'Image', description: '本地预览、缩放、旋转、翻转并导出 PNG/JPEG/WebP/ICO。', category: 'file-conversion', glyph: 'IMG', runtime: 'react' },
  { id: 'database-studio', name: '数据库工作台', shortName: 'Database', description: '打开或新建 SQLite，查看结构并安全执行 SQL。', category: 'data', glyph: 'DB', runtime: 'native-system' },
];

export const READY_TOOL_COUNT = TOOL_DEFINITIONS.length;

/** Keep old tool references usable without advertising a second workspace. */
export function resolveToolId(toolId: string | null | undefined): string | null {
  if (TEXT_MODES.some(mode => mode.id === toolId)) return 'text-tools';
  const canonical = toolId === 'packet-sender' ? 'network-debugger' : toolId;
  return TOOL_DEFINITIONS.some((tool) => tool.id === canonical) ? canonical! : null;
}

export function toolsForCategory(category: ToolCategoryId | null) {
  return category
    ? TOOL_DEFINITIONS.filter((tool) => tool.category === category)
    : TOOL_DEFINITIONS;
}

export function categoryById(category: ToolCategoryId | null) {
  return TOOL_CATEGORIES.find((item) => item.id === category) ?? null;
}
