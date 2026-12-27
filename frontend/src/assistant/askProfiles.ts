export interface AskSource {
  label: string;
  title?: string;
  referenceName?: string;
  disabled?: boolean;
  // Do not evaluate until the user explicitly asks to add a snapshot.
  getText(): string;
}

function profile(hint: string, first: string, second: string) {
  return { hint, prompts: [first, second].map(label => ({ label, question: label })) };
}

const profiles: Record<string, ReturnType<typeof profile>> = {
  serial: profile('粘贴数据、引用串口选区，或附上设备手册。', '按手册解析这段报文', '检查帧长和校验'),
  packet: {
    hint: '引用整帧或选中的字节，附上协议手册，询问字段含义。',
    prompts: [
      { label: '按手册解析报文', question: '请按所附协议手册解析报文，列出字段、偏移、原始字节、字节序、数值和单位。缺少依据的字段请标为待确认。' },
      { label: '解释选中字节', question: '请解释所选字节对应的字段和取值，说明偏移、字节序及换算过程。如果无法确定，请指出还需要哪些协议定义。' },
    ],
  },
  'json-format': profile('选中一段 JSON，检查格式或梳理字段。', '定位 JSON 语法错误', '整理字段和类型'),
  regex: profile('粘贴原始文本后，可引用全文或选中的匹配结果。', '逐段解释表达式', '为什么没有匹配？'),
  diff: profile('引用一处差异，或对照修改前后的文本。', '总结关键变化', '检查遗漏和不一致'),
  base64: profile('对照输入和结果，检查编码与补位。', '检查 Base64 格式', '解释解码后的乱码'),
  hex: profile('引用字节，附上字段定义，检查字节序和编码。', '按字节分组解释', '对比大小端数值'),
  hash: profile('仅可快捷引用算法或摘要，不包含原文。', '如何核对文件摘要？', '解释编码和换行的影响'),
  timestamp: profile('参考时间戳与转换结果，核对时间单位和时区。', '判断秒还是毫秒', '解释 UTC 与本地时差'),
  uuid: profile('引用生成设置或一组 UUID，检查版本与格式。', '比较 v4 和 v7', '检查 UUID 格式'),
  password: profile('只引用生成规则，不读取生成的密码。请勿粘贴真实密码。', '检查生成规则', '如何兼顾长度和兼容性？'),
  'url-encode': profile('可只选中 URL 中的一个参数。引用前请移除令牌和个人信息。', '解释转义后的字符', '检查重复编码'),
  'network-debugger': profile('引用一条收发记录或发送草稿，结合协议文档提问。', '按手册解释载荷', '核对长度和行尾'),
  'mqtt-debugger': profile('选中一条消息或引用发布草稿，核对主题与内容。', '解释主题和载荷', '检查 QoS 和保留标记'),
  'modbus-debugger': profile('把寄存器数据和设备手册放在一起，核对地址、字序与倍率。', '按点表换算读数', '解析功能码与响应'),
  'system-inspector': profile('引用系统摘要，了解资源占用和硬件配置。', '解读资源占用', '解释系统配置'),
  'port-manager': profile('引用当前筛选统计，了解端口和连接状态。', '解释端口状态', '如何判断本机端口冲突？'),
  'software-uninstaller': profile('引用所选软件的摘要，了解卸载前需要核对的事项。', '卸载前要备份什么？', '如何判断哪些数据应保留？'),
  coordinates: profile('快捷引用只包含换算设置，不含实际坐标或定位结果。', '什么是东北天坐标？', '椭球高和海拔有什么区别？'),
  'image-toolbox': profile('快捷引用只包含转换参数。如需查看图片，请手动添加附件。', '检查宽高比', '怎样兼顾清晰度和文件大小？'),
  'database-studio': profile('在编辑器选中 SQL 或引用对象定义，不会自动附带结果表。', '逐段解释 SQL', '检查字段和查询条件'),
};

export function askProfile(id: string) {
  return profiles[id] ?? profile('手动引用内容或添加附件后提问。', '解释所选内容', '检查数据格式');
}
