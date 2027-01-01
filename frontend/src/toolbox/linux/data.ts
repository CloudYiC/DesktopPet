import type { LinuxLesson } from './model';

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
        requirement: '需要 Python 3.8 或更新版本，终端使用 UTF-8。',
        steps: [
          {
            title: '文字转 Hex',
            command: `python3 -c 'print("云依".encode("utf-8").hex(" "))'`,
            hint: '得到 e4 ba 91 e4 be 9d。这两个汉字按 UTF-8 编码共占 6 字节。',
          },
          {
            title: 'Hex 转文字',
            command: `python3 -c 'print(bytes.fromhex("e4 ba 91 e4 be 9d").decode("utf-8"))'`,
            hint: '输出“云依”。如果报 UnicodeDecodeError，说明这些字节不是完整、有效的 UTF-8 文本。',
          },
          {
            title: '串口数据转为逐字节的十进制数',
            command: `python3 -c 'print(list(bytes.fromhex("FE 01 00 4A")))'`,
            hint: '输出 [254, 1, 0, 74]。若多个字节合起来才是一个字段，还要按协议确认类型和字节序。',
          },
        ],
      },
    ],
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
        requirement: '需要 Python 3 的标准库 urllib.parse。只转换字符串，不会访问示例地址。',
        steps: [
          {
            title: '编码单个参数值',
            command: `python3 -c 'from urllib.parse import quote; print(quote("串口 A/B", safe=""))'`,
            hint: '得到 %E4%B8%B2%E5%8F%A3%20A%2FB。空格变成 %20，参数里的斜杠也会变成 %2F。',
          },
          {
            title: '还原参数值',
            command: `python3 -c 'from urllib.parse import unquote; print(unquote("%E4%B8%B2%E5%8F%A3%20A%2FB"))'`,
            hint: '输出“串口 A/B”。如果处理表单中用 + 表示的空格，改用 unquote_plus。',
          },
          {
            title: '保留网址的分隔符',
            command: `python3 -c 'from urllib.parse import quote; print(quote("http://127.0.0.1/log?name=串口 A", safe=":/?&=#"))'`,
            hint: '保留 ://、? 和 = 等结构。若参数值本身含有 & 或 #，请单独编码这个值，再拼到地址后面。',
          },
        ],
      },
    ],
  },
};
