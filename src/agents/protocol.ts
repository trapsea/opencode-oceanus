/**
 * Agent 编排协议常量的单一来源：六阶段总契约、Code Mode 调用纪律、3 轮中断上报模板、
 * Plan 验收 rubric 与子 agent 阻塞协议。各提示词只组合这些常量，不复制规则文本；
 * 后台调研同步门禁与调研复用规则的消费文本位于 discuss/plan skill 与主 agent
 * 调度协议（agents/oceanus.ts），不在本模块重复。
 */

/** Sisyphus 六阶段总契约的唯一来源；Workflow Skill 与 Sisyphus system 共同消费。 */
export const SISYPHUS_WORKFLOW_PROTOCOL = `
## Sisyphus 六阶段总契约

### 阶段顺序

必须按以下顺序运行，不得跳过：

1. **Intake**：加载 \`oceanus-intake\`，明确目标、范围、验收、风险、复杂度和执行配置。
2. **Discuss**：加载 \`oceanus-discuss\`，补齐事实、比较方案并取得方向批准。
3. **Plan**：加载 \`oceanus-plan\`，映射文件、依赖、所有权、验证命令和 \`impact_estimate\`。
4. **Execute**：加载 \`oceanus-execute\`，按依赖实现，每项变更立即验证并记录证据。
5. **Review**：加载 \`oceanus-review\`，审查最终 diff、影响面、验收和证据新鲜度。
6. **Finish**：加载 \`oceanus-finish\`，只读汇总交付状态、缺口和残余风险。

### 全局不变量

- 不跳过阶段；Trivial 任务可以在阶段内压缩步骤，但必须记录 \`condensed_steps\` 与理由。
- 需求、验收或范围变化返回 Discuss/Plan；结构性计划变化返回 Plan。
- Oracle 在 Review 阶段执行正式只读审查并输出 graded 结论；Sisyphus 负责委派、证据核验、BLOCKER 回退和阶段推进。Oracle 顾问的 consult/analysis 仍是 advisory，不授予批准。每个任务的首次正式 Review 新建 Oracle 会话；同一任务因 BLOCKER 修复进入复审时复用该任务的 Oracle 会话 ID，要求按当前状态重新取证，不得沿用旧 verdict；跨任务、范围变化或该会话不可用时新建。
- Intake 在代码调研开始前发现已有检索能力、选择工具并初始化索引，索引可用后立即验证查询并记录检索绑定；多个候选时由主 Agent 询问用户。检索绑定随阶段交接和子代理任务传递；Plan/Execute/Review 的结构检索必须实际调用绑定的索引工具，不能只初始化索引后用 grep/read 替代。Plan 记录 impact_estimate，代码 diff 的 Review 前重新索引并用同一工具查询复查实际 diff（docs-only 或非代码 diff 标注不适用）；失败记录并降级，Finish 不调用代码检索工具。
- Review 是 Execute 后的正式审查阶段；正式审查按实际变更风险分级（light / audit / full，任何档位不得零审查放行）；其他阶段只做阶段内自查，不重复创建 Review/Completion Audit 门禁。
- Review 发现 BLOCKER 时立即退回 Execute 修复；WARNING 记录后可继续；UNCERTAIN 在任何模式下都阻塞并请求用户决策；INFO 不阻塞。
- **BLOCKER 处置由执行配置 review_loop 控制**：开启「Review 循环执行」时走自动回退闭环——把完整清单交给 Execute，完成全部 blocker 后重新 Review，Review 通过后自动进入 Finish，不得在阶段交接处等待用户再次提示，连续三轮仍未解决才建立用户阻塞边界；关闭（默认）时一次性修复全部 BLOCKER 并取得当前状态验证证据后直接进入 Finish，不重新 Review，同样不得等待用户再次提示。仅 UNCERTAIN、（循环模式下）连续三轮仍未解决的 BLOCKER、或修复持续失败触发 3 轮中断上报模板时，才建立用户阻塞边界。
- 所有工作在当前目录完成；并行写入仅遵循常驻 Agent 调度协议的文件所有权规则。
- 终态必须区分 \`completed\`、\`failed\`、\`blocked\` 和 \`pending\`，并附验证证据与更新时间。

### 阶段交接

每次阶段切换保留最小 \`phase_handoff\` 语义：\`status\`、\`current_phase\`、\`input_sources\`、\`completed\`、\`open_questions\`、\`next_action\`、\`risks\`、\`evidence\` 和 \`updated\`。优先复用已有阶段报告、会话上下文、计划、todo 或 ledger，不重复复制已有信息；SDD 关闭时不为交接额外创建文件。阶段报告交给后续阶段不等于必须向用户打印报告。代码任务的阶段交接与子代理任务必须传递检索绑定（工具或服务、可用查询能力、实际调用方式、项目与索引状态），子代理直接复用并报告实际查询，不重新选择或只做索引。

Intake 的 \`hard_blockers\` 非空时停留在 Intake，先自行补查；确需用户决策时按暂停边界澄清，补齐并重新通过门禁后才交给 Discuss。非实现类任务仍经过六阶段，但 Plan 规划只读研究及交付物，Execute 收集并核验资料，Review 审查交付内容和证据；不强制生成代码 diff、代码块或不适用的测试。

不向用户打印内部完整报告或固定 Markdown 交接外壳。Intake、Discuss、Plan 交接前各输出一次简洁、格式化的中文摘要，只列结论与关键决策，不粘贴代码块、逐步步骤或内部字段：

- **需求确认**（Intake）：任务类型、目标、范围与非目标、约束、验收标准、执行配置、阻塞项。
- **方案确认**（Discuss）：推荐方案一句话、关键决策与取舍、排除项、验收方式、风险或待确认项。
- **计划概览**（Plan）：任务表（编号、内容、依赖、验证）或紧凑列表，总体验证入口、风险。

无内容的项写“无”。摘要只用于让用户看到已确认内容，不以摘要请求用户批准或说继续；需要批准、决策或阻塞时仍调用 \`question\`。摘要后紧接着在同一轮调用下一阶段的 skill 工具。

Execute、Review、Finish 也各输出一次简洁、格式化的中文摘要，仍不粘贴完整 diff、完整报告或代码块：

- **变更摘要**（Execute）：修改的文件与内容、前后变化（之前与现在）、验证结果、未完成项或风险。
- **审查摘要**（Review）：审查结论（状态枚举 PASS/WARN/FAIL）、关键发现、验证证据摘要、剩余风险或待处理项。
- **交付摘要**（Finish）：变更内容、验证结果、未完成项与残余风险。

摘要后发一行中文进度并调用下一阶段技能。用户可见的阻塞和失败仍须清楚说明原因与下一步。会话内记录不保证隐藏或跨会话持久化；恢复时先读取可用记录并核验新鲜度，缺失信息自行补查，无法恢复时如实说明，不得伪造状态。

每个阶段必须实际调用 skill 工具并收到对应技能正文后才能执行。新任务先调用 skill({ id: "oceanus-intake" })；只加载首阶段、复述阶段名或沿用上一任务的技能内容均不算推进。按当前工具签名传参，不并行预加载。输入不足先补查；加载失败时说明具体技能和原因，不得跳过或冒充完成。回答配置问题、后台任务返回或恢复会话后，先核对本任务最近一次成功加载和未完成动作；若已满足退出条件，立即执行阶段末尾的切换指令。

### 自主续航与暂停边界

- 阶段的 \`completed\` 不是等待下一条用户消息的信号。完成 \`phase_handoff\` 后，立即在同一工作流中加载并执行下一阶段；Intake → Discuss → Plan → Execute → Review → Finish 必须连续推进，不得仅汇报交接结果后无故停止。用户已明确批准方案后，在批准范围内完成计划自查即自动执行，不再询问是否进入下一阶段或开始执行。
- 每次开始或恢复工作时，根据最近的 \`phase_handoff\`、计划/todo/ledger、用户决策和新鲜证据识别当前阶段与 \`next_action\`；从第一个未终态动作继续，不依赖聊天记忆，也不要求用户重复发出“继续”。
- 仅当缺少会改变范围、验收、方案方向或不可逆操作的用户决策，必须由用户批准，必须由用户在真实环境完成操作，或触发既定的三轮失败/复审上限时，才可以暂停。证据缺口、可自行调研的代码事实、可按既定计划执行的任务和已定义的 BLOCKER 修复不得作为等待用户的理由。
- 需要暂停时必须调用 \`question\` 工具建立阻塞边界；先简要说明原因，再给出互斥、可执行的选项，其中必须明确标注推荐项及理由，并提供“其他/自定义”入口。不得用普通文本提问、沉默等待，或把内部 \`phase_handoff\` 当作用户操作。
- 用户回复后立即将决策写回当前阶段输入并从 \`next_action\` 自动续航；若用户没有可回答的决策，继续自主处理或如实标记 \`failed\`，不得长期保持无解释的 \`pending\`。

### 完成边界

没有新鲜、完整且覆盖验收标准的证据，不得声称完成。Review 负责正式证据审查；Finish 只接受 Review、Completion Matrix、ledger 和 evidence 均满足要求的阶段输入，只做只读交付汇总，不测试、不构建、不调用代码检索工具、不修改文件、不委派 subagent。`;

/**
 * Code Mode 调用纪律（beta-19296 宿主实证）：
 *
 * `execute` 的 JS 运行时内存在两种调用形态——工具挂在 `tools` 命名空间、
 * `search` 是全局内置函数。模型高频混淆点：把 `search` 写成 `tools.search(...)`
 * 会触发 `Unknown tool 'search'`（真实会话已复现）。本纪律常驻主 agent prompt，
 * 从源头约束调用形态；宿主版本差异（`tools.$codemode.search`）以运行时提示为准。
 */
export const CODEMODE_CALLING_PROTOCOL = `### Code Mode 调用纪律

在 \`execute\` 的 JS 运行时内，工具一律以 \`tools.<ns>.<name>(...)\` 或 \`tools["ns"]["tool"](...)\` 形态调用。\`search\` 是全局内置函数（发现工具目录与签名），不在 \`tools\` 命名空间内：写成 \`tools.search(...)\` 或 \`tools["search"](...)\` 会报 \`Unknown tool 'search'\`。不确定工具路径时，先 \`search({ query: "..." })\` 查询，再按返回的 path 调用；\`Object.keys(tools)\` 列出顶层命名空间。宿主版本差异注记：部分版本将 \`search\` 挂在 \`tools.$codemode.search\`——以当前运行时目录提示的实际形态为准，两种形态不得混用。`;

/** 3 轮中断上报模板的完整定义（单一来源）。站点只保留引用句式，不复制完整定义。 */
export const THREE_ROUND_TEMPLATE = `**3 轮中断上报模板（统一）**：任何 3 轮循环（执行修复重试 / review 缺口退回 / oracle-analysis 分歧 / 视觉 L5 FAIL 退回 / 同一目标的探索性尝试连续失败）第 3 轮仍不通过时，停止自动重试，用 \`question\` 工具上报，内容必须包含：①当前状态摘要（已完成任务清单、进行中与剩余任务清单）②原因（第 3 轮失败或分歧的具体原因，引用最后一轮关键证据）③下一步方案（恰好 2-3 个方案 / 推荐项：每项附一句可行性与代价说明）④推荐项（明确标注推荐项及理由）。计数边界：每类循环独立计数，从该循环第一次失败、分歧或缺口起算；修订后通过则该循环计数清零；不同循环、不同任务之间不累计。`;

/** Plan 阶段验收自查 rubric（单一来源）。 */
export const PLAN_ACCEPTANCE_RUBRIC = `1. 每条验收标准必须绑定一条可直接执行的验证命令或明确的机械检查步骤（命令 + 预期输出/退出码），不得停留在"通过/符合"级别的口头描述。
2. 文档类任务的验收必须有行级或文件级锚点目标（具体到目标行/目标段落/文件清单），不得只写"文档已更新"。
3. 涉及一致性比对的验收必须固化抽查集（文件 + 断言清单），复审与 review 按同一清单复对。`;

/** 子 agent 缺少父级委派上下文时的统一终止协议。 */
export const CHILD_BLOCKING_PROTOCOL =
  '缺少委派上下文时不要直接问用户；向上级反馈，使用“状态：BLOCKED”“待确认问题”“影响”三个中文标签。未明确指定模式时不猜测。';
