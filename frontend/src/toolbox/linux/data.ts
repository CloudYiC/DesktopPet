import type { LinuxLesson } from './model';
import hexSource from './examples/hex.c?raw';
import urlSource from './examples/url.c?raw';

export const dataLessons: Record<string, LinuxLesson> = {
  'text-tools': {
    summary: '整理接口返回的 JSON、比较两份配置，或在文本和 Base64 之间转换。',
    topics: [
      {
        title: 'JSON 格式化',
        requirement: '需要 jq。示例可直接运行，处理文件时把 config.json 换成实际路径。',
        steps: [
          {
            title: '展开一行 JSON',
            command: `printf '%s' '{"port":9000,"enabled":true}' | jq '.'`,
            hint: '点号表示输出整个对象。字段会分行缩进；输入有语法错误时，查看报错的行号和列号。',
          },
          {
            title: '只查看端口',
            command: `jq '.port' config.json`,
            hint: '读取顶层的 port 字段。若字段不存在或值为空，会显示 null。',
          },
          {
            title: '压缩成单行',
            command: `jq -c '.' config.json`,
            hint: '每个 JSON 值输出为一行，方便复制到消息框；原文件不变。',
          },
        ],
      },
      {
        title: '文本比较',
        requirement: '需要 GNU diff。进入文件所在目录，按旧版、新版的顺序替换两个文件名。',
        steps: [
          {
            title: '先判断有没有变化',
            command: 'diff -q old.conf new.conf',
            hint: '相同时没有输出，不同时会提示文件不同。若提示找不到文件，先核对路径。',
          },
          {
            title: '定位具体哪一行改了',
            command: 'diff -u old.conf new.conf',
            hint: '看 @@ 后的内容：行首 − 表示旧版删除的行，+ 表示新版增加的行。',
          },
          {
            title: '排除 Windows 换行符的影响',
            command: 'diff -u --strip-trailing-cr old.conf new.conf',
            hint: '如果刚才几乎每行都变了，这次却没有差异，通常只是 CRLF 与 LF 的区别。',
          },
        ],
      },
      {
        title: 'Base64',
        requirement: '需要 GNU coreutils 的 base64。下面使用已知的纯文本演示。',
        steps: [
          {
            title: '把文本编码成一行',
            command: `printf '%s' 'hello' | base64 -w 0`,
            hint: '结果为 aGVsbG8=。printf 不额外添加换行，-w 0 禁止输出折行。',
          },
          {
            title: '解码回文本',
            command: `printf '%s' 'aGVsbG8=' | base64 -d`,
            hint: '输出 hello。若出现 invalid input，检查复制时是否遗漏字符或末尾的等号。',
          },
          {
            title: '不确定是不是文本时，先看字节',
            command: `printf '%s' '/gEASg==' | base64 -d | od -An -tx1`,
            hint: '这里显示 fe 01 00 4a。二进制数据不必强行当作文字显示。',
          },
        ],
      },
    ],
  },
  hex: {
    summary: '区分文本和二进制报文：同一串 Hex 可以按 UTF-8 读文字，也可以逐字节看数值。',
    topics: [
      {
        title: '文本与字节',
        requirement: '需要 od、xxd 和 iconv。终端使用 UTF-8，示例中的 Hex 每两个字符表示一个字节。',
        steps: [
          {
            title: '文字转 Hex',
            command: `printf '%s' '云依' | od -An -v -tx1`,
            hint: '得到 e4 ba 91 e4 be 9d。这两个汉字按 UTF-8 编码共占 6 字节。',
          },
          {
            title: 'Hex 转文字',
            command: `printf '%s' 'e4 ba 91 e4 be 9d' | xxd -r -p | iconv -f UTF-8 -t UTF-8`,
            hint: '输出“云依”。iconv 检查还原后的字节是否为有效 UTF-8。只对已知的文本数据执行这一步。',
          },
          {
            title: '串口数据转为逐字节的十进制数',
            command: `printf '%s' 'FE 01 00 4A' | xxd -r -p | od -An -v -tu1`,
            hint: '输出 254 1 0 74。若多个字节合起来才是一个字段，还要按协议确认类型和字节序。',
          },
        ],
        note: 'xxd 可能跳过非法字符。需要严格检查输入时，切换到「C 语言」示例。',
      },
    ],
    cExamples: [{
      title: '按字节转换 Hex',
      filename: 'hex.c',
      source: hexSource,
      requirement: '使用 C11 标准库。将待转换内容作为第二个参数传入，含空格时保留两侧引号。',
      steps: [
        {
          title: '文本转十六进制',
          command: `./hex encode '云依'`,
          hint: 'UTF-8 终端输出 E4 BA 91 E4 BE 9D，英文和数字同样按字节转换。',
        },
        {
          title: '还原已知文本',
          command: `./hex decode 'E4 BA 91 E4 BE 9D'`,
          hint: '输出“云依”。程序检查字节对并转义 ASCII 控制符，不判断字符编码。',
        },
        {
          title: '读串口原始字节',
          command: `./hex decimal 'FE 01 00 4A'`,
          hint: '输出 254 1 0 74。可直接输入 FE01004A；如果漏写半个字节，程序会报错。',
        },
      ],
    }],
  },
  hash: {
    summary: '核对 U 盘拷贝前后的文件，或检查两段看起来相同的文本是否逐字节一致。',
    topics: [
      {
        title: '文件与文本校验',
        requirement: '需要 GNU coreutils。示例中的 setup.exe 是待核对的文件名，不会运行它。',
        steps: [
          {
            title: '核对文件的 SHA-256',
            command: 'sha256sum setup.exe',
            hint: '把文件名前的 64 位十六进制摘要与原文件或可信发布方给出的完整值比对。不同就先检查文件和版本。',
          },
          {
            title: '计算一段文本的 SHA-256',
            command: `printf '%s' 'abc' | sha256sum`,
            hint: '摘要以 ba7816bf 开头。末尾的短横线代表输入来自管道，不属于摘要。',
          },
          {
            title: '对照旧系统的 MD5 值',
            command: `printf '%s' 'abc' | md5sum`,
            hint: '结果为 900150983cd24fb0d6963f7d28e17f72。若结果不同，检查是否多了空格或换行。',
          },
        ],
      },
    ],
  },
  timestamp: {
    summary: '对齐设备和电脑的日志时间，先分清秒、毫秒，再核对 UTC 和本地时区。',
    topics: [
      {
        title: 'Unix 时间换算',
        requirement: '需要 GNU date。精简系统的 BusyBox date 可能不支持相同的日期格式。',
        steps: [
          {
            title: '查看当前 Unix 秒数',
            command: 'date +%s',
            hint: '输出当前时间戳，单位是秒。设备日志中的单位以协议说明为准。',
          },
          {
            title: '秒转 UTC',
            command: `date -u -d '@1700000000' '+%F %T UTC'`,
            hint: '输出 2023-11-14 22:13:20 UTC。@ 后填 Unix 秒，-u 指定 UTC。',
          },
          {
            title: '毫秒转本地时间',
            command: `date -d '@1700000000.123' '+%F %T.%3N %z'`,
            hint: '把 1700000000123 的小数点向左移三位再填入。东八区显示 2023-11-15 06:13:20.123 +0800。',
          },
          {
            title: '从 UTC 日期反查秒数',
            command: `date -u -d '2023-11-14 22:13:20' +%s`,
            hint: '输出 1700000000。-d 只按指定时间显示结果，不修改系统时间。',
          },
        ],
      },
    ],
  },
  'database-studio': {
    summary: '在终端只读查看已有的 SQLite 数据库，先找表，再确认列名和样例数据。',
    topics: [
      {
        title: 'SQLite 只读查询',
        requirement: '需要 sqlite3 命令行工具。把 app.db 换成已有的可信数据库路径，devices 换成实际表名。',
        steps: [
          {
            title: '列出表和视图',
            command: `sqlite3 -readonly app.db '.tables'`,
            hint: '先从输出里找目标表名。只读打开时路径写错不会新建同名的空库。',
          },
          {
            title: '查看建表语句',
            command: `sqlite3 -readonly app.db '.schema devices'`,
            hint: '在 CREATE TABLE 中确认列名、类型和主键。没有输出时先核对表名。',
          },
          {
            title: '查看前 10 行',
            command: `sqlite3 -readonly -header -column app.db 'SELECT * FROM devices LIMIT 10;'`,
            hint: '第一行是列名，下面最多显示 10 行。没有指定排序时，不一定是最新的数据。',
          },
        ],
      },
    ],
  },
  'url-encode': {
    summary: '中文、空格和斜杠放进网址时，先分清要处理的是单个参数值还是整条 URL。',
    topics: [
      {
        title: 'URL 编解码',
        requirement: '需要 jq 1.8 或更新版本（解码使用 @urid）。只在本地转换字符串，不会访问示例地址。',
        steps: [
          {
            title: '编码单个参数值',
            command: `jq -nr --arg value '串口 A/B' '$value | @uri'`,
            hint: '得到 %E4%B8%B2%E5%8F%A3%20A%2FB。空格变成 %20，参数里的斜杠也会变成 %2F。',
          },
          {
            title: '还原参数值',
            command: `jq -n --arg value '%E4%B8%B2%E5%8F%A3%20A%2FB' '$value | if test("%(?![0-9A-Fa-f]{2})") then error("bad %XX") else @urid end'`,
            hint: '先检查每个百分号后是否有两位十六进制数，再解码一次。结果以 JSON 字符串显示为“串口 A/B”，控制符会转义。',
          },
          {
            title: '保留网址的分隔符',
            command: `jq -nr --arg value '串口 A' '@uri "http://127.0.0.1/log?name=\\($value)"'`,
            hint: '只对插入的参数值编码，保留地址中的 ://、? 和 = 等分隔符。参数值里的 & 或 # 不会被误当成网址结构。',
          },
        ],
      },
    ],
    cExamples: [{
      title: 'URL 百分号编解码',
      filename: 'url.c',
      source: urlSource,
      requirement: '使用 C11 标准库。将原始字符串用单引号括起；避免对已经编码的 %XX 再编码一次。',
      steps: [
        {
          title: '编码单个参数值',
          command: `./url component '串口 A/B'`,
          hint: 'UTF-8 下输出 %E4%B8%B2%E5%8F%A3%20A%2FB，斜杠属于参数内容。',
        },
        {
          title: '保留完整 URL 的分隔符',
          command: `./url url 'http://127.0.0.1/log?name=串口 A'`,
          hint: '保留 ://、? 和 =。如果参数里也有分隔符，先用 component 单独编码参数。',
        },
        {
          title: '还原百分号编码',
          command: `./url decode 'A%2FB%20C+D'`,
          hint: '得到 A/B C+D。普通 URL 解码保留 +；百分号后不足两位或含非法字符会报错。',
        },
        {
          title: '按表单规则处理加号',
          command: `./url form 'A%2FB+C%2BD'`,
          hint: '得到 A/B C+D。原始 + 转为空格，%2B 才会还原成加号。ASCII 控制符会转义显示。',
        },
      ],
    }],
  },
};
