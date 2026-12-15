/** 工具来源与调用形态公共句（原 constants.ts 两份逐字重复句的唯一来源）。 */
export const TOOL_SOURCE_NOTE =
  '工具来源：read/grep/glob/list/lsp/codesearch/webfetch/websearch 是宿主提供的工具——' +
  '按照当前会话工具目录直接按名称调用；绝不能通过 Code Mode `execute` 代理调用，' +
  '也绝不能臆造目录中不存在的工具名。文本/正则搜索使用 `grep`；不存在通用的 `search` 工具。';

/** shell 跨平台注意句（原 constants.ts 两份近似重复句的唯一来源，供差异句拼装）。 */
export const SHELL_OS_NOTE =
  '注意：shell 工具的实际 shell 以其工具描述中的 OS/Shell 标注为准' +
  '（Windows 上通常是 PowerShell 或 cmd.exe，并非 bash）——命令动词、引号与连接符必须跟随该 shell' +
  '（Windows PowerShell 5.1 不支持 `&&`，用 `cmd1; if ($?) { cmd2 }`），' +
  '不要默认 Unix 语法（grep/sed/cat 在 PowerShell/cmd 下通常不存在）。';

/** 禁止 shell 读文件句（原 constants.ts 两份逐字重复句的唯一来源）。 */
export const NO_SHELL_READ_NOTE =
  '不要仅为读取代码而使用 cat/head/tail/sed/awk（或其 Windows 等价物 type/Get-Content/Select-String）；' +
  '使用 read/grep，除非 Shell 管道确实更适合诊断。';

/** 主代理和专家共用；禁止加载技能的角色也有独立的只读退路。 */
export const CODE_LOOKUP_NOTE =
  '结构化代码问题（符号定义或位置、调用关系、依赖、影响面、入口定位）先用 code-intelligence 绑定的索引工具实际查询，再读取源码核验；不得只在 Intake 建索引后改用 grep/glob/read。' +
  '按权限加载 code-intelligence；禁止加载技能时仅按已授权工具描述查询，不自行选择或建索引。' +
  '父代理必须把已选工具或服务、可用查询能力、项目绑定、索引状态与实际调用方式传给子代理，子代理直接复用，不重新选择。' +
  '主 Agent 在 Intake 初始化并在 Review 前重新索引；索引查询不可用或工具缺失时才用 grep/glob/read 核验源码。';

export const TOOL_SELECTION_MATRIX = `**工具选择矩阵**：${CODE_LOOKUP_NOTE}
- 找函数/类/接口/方法的定义或位置、模块入口 → 先调用绑定的索引工具查询 → 不可用时 grep/read
- 谁调用 X、X 调用谁 → 先调用绑定索引工具的调用关系能力 → 不可用时 grep/read 逐点核对
- 改动影响面 → 先调用绑定索引工具的影响分析能力 → 不可用时结合实际 diff 与源码核对
- 读指定符号 → 绑定索引工具的符号源码能力，或 read
- 按内容找字符串、注释、变量名等文本 → grep
- 按语法结构找模式（函数形状、类结构） → ast_grep_search
- 按名称/扩展名找文件 → glob
- 读取文件内容 → read
- 外部库/API/官方文档/网络资料 → websearch/webfetch`;