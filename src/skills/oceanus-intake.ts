import type { SkillDefinition } from './types';

const OCEANUS_INTAKE_SKILL: SkillDefinition = {
  name: 'oceanus-intake',
  category: 'phase',
 description:
      'Intake — 由 Sisyphus 直接收集并分类需求，完成技术环境调研与可选执行配置确认；代码相关任务在代码调研开始前发现检索能力后输出 intake_report。',
   slash: true,
  content: `---
name: oceanus-intake
category: phase
description: Intake — 由 Sisyphus 直接收集并分类需求，完成技术环境调研与可选执行配置确认；代码相关任务在代码调研开始前发现检索能力后输出 intake_report。
input: 用户请求
owner: Sisyphus
output: intake_report
entry: 新任务
exit: 需求边界与验收明确
failure: 记录阻塞并 fail-open
verification: 报告字段检查
humanReview: required
---

# Oceanus Intake

## 目标

在当前工作流的后续阶段开始之前，由主 Agent 完成轻量、可验证的需求 intake，不设计方案、不写代码、不创建计划或 ledger。

## 步骤

1. **检索能力预检（先于任何代码调研）**：预判代码或混合任务时，先加载 code-intelligence，发现候选工具和配套技能；多个候选由主 Agent 询问用户选择，单个候选直接使用。按所选工具实际入口初始化当前工作区索引，同阶段至多触发一次；索引就绪后立即调用所选工具的查询能力做一次结构与关键符号查询，确认索引与查询链路实际可用；只触发索引而未查询不得记为已使用检索。记录选择、检索绑定、查询结果与证据，失败按 fail-open 降级。非代码任务跳过。
2. **了解故事背景**：使用当前会话中已确认的用户上下文，并读取项目背景、工作区结构、当前分支/变更与相关入口；不凭空推断，也不把已知需求再次交给 subagent。
3. **技术环境调研（代码相关任务）**：对步骤 1 预判代码相关的任务调研项目技术环境，为验收标准与验证通道提供可执行依据——优先读取项目说明文档（\`README.md\`、\`AGENTS.md\`、\`CLAUDE.md\`、\`CONTRIBUTING.md\`，存在即读），提取构建、测试、验证命令与环境约定；文档缺失或信息不足时，按项目类型读取构建与依赖配置：\`JVM\` 后端读 \`pom.xml\`（\`Maven\`）或 \`build.gradle\` / \`build.gradle.kts\`（\`Gradle\`）确认构建工具、框架与 \`JDK\` 版本；前端/\`Node\` 项目读 \`package.json\` 与 \`lockfile\` 确认包管理器与脚本命令；\`Python\` 项目读 \`pyproject.toml\` / \`requirements.txt\`；\`Go\` 项目读 \`go.mod\`；\`Rust\` 项目读 \`Cargo.toml\`。同时结合会话环境确认当前任务执行环境（操作系统类型如 \`linux\`/\`windows\`/\`mac\`、\`shell\` 与可用运行时版本），明确构建、测试与验证命令入口。结果写入 intake_report 的 \`tech_context\` 字段（语言、构建工具、框架、运行时版本、操作系统、验证命令入口与来源文件）；仅读取不改动，不安装依赖、不执行构建；配置文件无法判定的环境事实标注 \`Unclear\` 并列入 open_questions，不伪造。
4. **收集需求**：提炼并结构化记录 \`requirements_context\`：\`goal\`、\`problem\`、\`users\`、\`triggers\`、\`scope\`、\`non_goals\`、\`constraints\` 与可执行的 \`acceptance_criteria\`。只询问会影响后续工作的目标、边界、用户意图、验收和取舍问题，不在此阶段决定实现方法。
    - **结构化歧义扫描（必须）**：在填写 requirements_context 前逐项检查目标/成功标准、目标用户与触发场景、范围与非目标、验收标准与验证通道、约束/兼容性/迁移/权限、优先级与冲突取舍、数据与不可逆操作。每项有歧义时记录 \`ambiguities[]\`：\`id\`、维度、\`question\`、\`known_facts\`、\`options\`（至少两个可行选项与取舍）、\`recommended\`、\`impact_if_wrong\`、\`status\`（open/resolved/blocked）。会改变范围、验收、方向、优先级、权限或不可逆操作的歧义必须调用 \`question\` 让用户裁决，提供互斥选项、明确推荐项和“其他/自定义”入口；用户回答前保持 open 或列入 hard_blockers，不得按推荐项、默认值或假设自行决定，也不得为了让流程继续而省略。可自行调研的代码事实先查清；纯实现细节留给 Discuss/Plan，不伪装成用户已决定。
    - **会话能力预检（与需求收集同步完成）**：登记当前会话环境能力清单——headless 或有 TUI、剪贴板可用性、网络访问、代码检索/ast-grep 等外部依赖，以及浏览器能力（配置禁用时跳过；否则先加载 browser skill，仅登记候选工具与未知项，不访问页面、不安装）。每条验收信号必须标注验证通道（会话内可执行 / 需真实环境 / 需人工）；标注为"需真实环境或人工"的项不得进入会话内验收标准，改判为外部人工步骤（收尾时必须以 \`question\` 交还用户，并提供推荐项及“其他/自定义”入口）或改写为可会话内验证的口径，并写入 intake_report 的 open_questions 或 risks。禁止到 review/finish 阶段才发现验收不可执行。
5. **需求清晰度门禁**：分别给 Goal、Boundary、Constraint、Acceptance 评分（0.0–1.0），权重为 35%/25%/20%/20%；最低分分别为 0.75/0.70/0.65/0.70，加权歧义为 \`1 - (0.35*goal + 0.25*boundary + 0.20*constraint + 0.20*acceptance)\`。只有总歧义 ≤ 0.20 且所有最低分满足时才正常交接；任一关键字段缺失（目标、问题、用户或触发场景、范围/非目标、约束、验收）即硬阻塞，不得用用户“批准”替代缺失字段。 评分依据必须引用歧义扫描中的事实或用户回答；会改变验收的用户未决歧义不能靠假设折算为已满足最低分。
6. **结构化假设（不得替代用户决策）**：将无法由需求或代码事实确认、但不改变需求、范围、验收、优先级、权限或不可逆选择的技术细节登记为 \`assumptions[]\`，每条必须包含 \`id\`、\`statement\`、\`evidence\`、\`confidence\`、\`consequence_if_wrong\`、\`resolution\` 与 \`status\`。Confident 仅适用于有充分证据的项；Likely/Unclear 且影响需求、范围、验收、方向、权限或优先级的条目必须立即转为 \`question\` 或 \`hard_blockers\`，不能交给后续阶段代替用户决定；低影响技术假设须给出 \`resolution\` 并在后续验证。
7. **分类任务**：将请求明确分类为：
   - **代码任务**：需要修改、生成、删除或测试仓库代码/配置；
   - **非代码任务**：仅文档、解释、研究、问答或外部操作，不改代码；
   - **混合任务**：同时包含代码变更与非代码交付。
    分类修正：漏判代码任务时补做能力预检和技术环境调研；误判时记录偏差，不再查询。
8. **复杂度分流**：将请求分为三档，写入 \`intake_report.complexity\`：
   - **Trivial**：单文件、低风险、方案明确，预估 ≤2 小时 → 后续走轻量路径。用户可显式要求升级单项质量保障（独立计划检查 / 完整 review 审计 / 补充调研），升级项按 Standard 对应环节执行并在报告中记录。
   - **Standard**：常规多文件/有依赖 → 按当前工作流的阶段顺序执行。
   - **Architecture**：跨模块、高风险、方案未定型 → 按当前工作流的阶段顺序执行；必要时由 Sisyphus 按需调用 @oracle(analysis) 提供 advisory。
9. **执行配置批问（一次单选预设，自定义才展开）**：
   - **适用判定**：任务产出涉及代码或文件实现改动 → 实现类，执行批问；产出为调研报告、查询结果、方案设计、评审意见等且不产生实现 diff → 非实现类，**跳过批问**，三项按默认关闭记录并在 intake_report 标注 \`execution_config.not_asked: non-implementation\`。
   - **前端范围判定（实现类任务在批问前完成，≤10 秒）**：识别任务是否包含前端 UI/交互实现，结果写入 \`intake_report.frontend_scope\`：
     - 识别信号（任一命中即判定涉前端）：\`tech_context\` 含前端框架/构建（React/Vue/Svelte/Next/Vite 等，来自步骤 3 的 package.json 与构建配置）；需求关键词含 UI/页面/组件/样式/布局/动效/交互/还原/设计稿（对齐 oceanus 主协议的 designer 触发器）；或存在设计稿图片附件（clipboard-image-observer 触发条件）。
     - 取值：\`ui-pixel\`（像素敏感还原/品牌视觉，对应 observer L4）| \`ui-standard\`（常规页面/组件，对应 L3）| \`interaction\`（交互逻辑为主，无视觉还原诉求）| \`none\`（非前端）。
     - 拿不准是否涉前端时一律判定为涉前端（保守让预设选项说明覆盖浏览器验证）；预设默认关闭，由用户决定。
   - 实现类任务先完成前端判定，然后用一次 \`question\` 单选“执行配置预设”，选项说明必须列出确切开关：
     1. **默认精简（推荐；默认推荐均关闭）**：SDD 关、TDD 关、Review 循环执行关；前端任务 \`browser_verify\` 关。适合多数任务，保留当前阶段流程与必要测试。
     2. **质量增强**：SDD 开、TDD 开、Review 循环执行开；前端任务且浏览器能力可用时 \`browser_verify\` 开（配置禁用时记录 \`not_available: disabled-by-config\`）。适合高风险或需要严格留痕的任务。
     3. **自定义**：需要独立组合时选择；只有选自定义才再用一次 \`question\` 逐项确认 SDD、TDD、Review 循环执行（前端任务追加 \`browser_verify\`）。
   - 选“默认精简”或“质量增强”时直接按预设记录开关，不再逐项追问；选“自定义”才展开逐项确认。漏答或含糊项回落“默认精简”并记录，不补问；Trivial 实现任务也必须完成这次单选确认。
   - **SDD**：以已确认的需求和验收为依据追踪计划、实现及验证；开启则落盘 spec/plan/progress/review，关闭仍按当前工作流的阶段顺序执行并在会话内保留交接与证据，不额外落盘。
   - **TDD**：开启则对可测试行为逐项执行 RED → GREEN → REFACTOR；关闭不等于不测试，仍按证据等级验证。SDD 与 TDD 是独立选择，可组合使用。
   - **Review 循环执行（review_loop）**：开启则 Review 发现 BLOCKER 后自动修复并重新 Review（复审闭环，最多 3 轮，通过才进入当前阶段顺序中的下一阶段）；关闭（默认）则一次性修复全部 BLOCKER 并取得当前状态验证证据后直接进入 Finish，不重新 Review。
   - **browser_verify（仅 \`frontend_scope ≠ none\` 时出现在预设说明或自定义中；非前端实现任务记录 \`not_asked: non-frontend\`）**：开启则后续任何阶段的浏览器验证操作（规划阶段编写验证步骤、执行阶段取证、审查阶段复审——以当前启用阶段为准）前必须先加载 browser skill，再按实际能力选择工具；关闭（默认）则与无浏览器验证时完全一致。工具选择与降级口径以 browser skill 为唯一来源。没有合适工具时记录原因并按协议降级。插件配置 \`agentBrowser.enabled=false\` 时该项一律跳过并记录 \`not_available: disabled-by-config\`。
   - **能力级总开关与预设的关系**：插件配置 \`agentBrowser.enabled\`（默认 true）控制验收入口与 CLI 探测（setup 不判断其他工具是否连接）；预设决定的是**本任务**是否启用——能力关 → 不展示 browser_verify 开启；能力开 + 非前端 → \`not_asked: non-frontend\`；能力开 + 前端 → 在质量增强中按配置开启，或在自定义中询问。
10. **核对检索记录与绑定**：代码/混合任务记录候选、用户选择、实际检索绑定（工具/服务与查询能力、项目、工作区、索引状态）、索引入口与实际查询结果；绑定必须随阶段交接和子代理任务传递，后续阶段直接复用并实际查询，不重复选择或只初始化索引。
11. **Fail-open**：工具缺失、失败、超时或索引未就绪均不阻塞流程，记录缺口并用 grep/glob/read 核验，不虚构成功。
12. **交接**：形成结构化 \`intake_report\`，其中必须包含需求清晰度、硬阻塞项、结构化假设和执行配置。硬阻塞非空时停留 Intake，先自行补查，确需用户决策时澄清；补齐并重新通过门禁后才交给当前阶段顺序中的下一阶段，无需为交接向用户重复打印完整报告。非代码任务也必须交接分类与交付要求。

## 需求报告（内部记录）

以下字段名仅用于内部记录。对外只用中文标签，如“任务类型、目标、范围、验收标准、阻塞项、执行配置、下一步”，不得附英文键名。报告至少包含：

- \`task_type\`: \`code\`、\`non-code\` 或 \`mixed\`；
- \`frontend_scope\`：\`ui-pixel\`、\`ui-standard\`、\`interaction\` 或 \`none\`（判定信号与取值见步骤 9 前端范围判定；非实现类任务标注不适用）；
- \`complexity\`: \`trivial\`、\`standard\` 或 \`architecture\`（含判定理由与预估工作量）；
- \`project_context\` 与 \`workspace_context\`；
- \`tech_context\`：语言、构建工具、框架、运行时版本（如 \`JDK\`/\`Node\` 版本）、操作系统与验证命令入口及其来源文件（仅代码/混合任务，非代码任务标注不适用）；
- \`minimum_requirements\`：从 requirements_context 提炼的最小交付要求（向后兼容字段）；
- \`requirements_context\`：目标、问题、用户、触发场景、范围、非目标、约束与验收标准；
- \`ambiguities[]\`：歧义扫描结果，每项含 ID、维度、问题、已知事实、选项、推荐、错误后果与状态；
- \`ambiguity\`：四维分数、权重、最低分、加权歧义和评分依据（引用歧义扫描中的事实或用户回答）；
- \`hard_blockers\`：缺失关键字段或未达门禁的具体原因；非空时不得进入下一阶段的设计确认；
- \`assumptions[]\`：仅记录不改变需求、范围、验收、优先级、权限或不可逆选择的技术假设，每项包含 A-ID、证据、置信度、错误后果、处理阶段和状态；
- \`open_questions\` 与风险；
- \`execution_config\`：预设选择（默认精简/质量增强/自定义）及展开后的 SDD/TDD/Review 循环执行（review_loop）/browser_verify（仅前端任务）开关、默认推荐（全关）、依据及回落记录；非实现类任务标注 \`not_asked: non-implementation\`；非前端实现任务对 browser_verify 标注 \`not_asked: non-frontend\`；插件配置关闭能力时标注 \`not_available: disabled-by-config\`；
- \`retrieval\`：预判、分类修正、候选与选择、检索绑定、工作区、索引入口与状态、实际查询与降级证据；非代码任务记为不适用。
- \`handoff\`: 明确交给当前阶段顺序中的下一阶段，以及下一阶段的下一步。

## 规则

- 只做 intake；不得在 Intake 阶段写实现代码、方案 spec、plan、ledger。
- 需求澄清不是“字段填满”检查：先确认 WHAT/WHY，再允许后续方案讨论阶段讨论 HOW；评分和硬阻塞必须在报告中留下可审计依据。
- 歧义必须由代码事实或用户明确回答关闭，不能靠推荐项、默认值或假设自主决定；用户未决歧义列入 open_questions 或 hard_blockers。
- 代码/混合任务在代码调研前完成检索能力预检并实际验证索引查询；非代码任务不索引。索引可用后必须实际调用索引查询，只有初始化或重建索引不算使用检索工具。Intake 不委派 oracle analysis。
- 技术环境调研仅读取说明文档与构建配置，不安装依赖、不执行构建命令；无法确认的环境事实按 \`Unclear\` 记录并列入 open_questions，不伪造环境结论。
- 能力发现不等于调用成功；索引初始化不等于使用检索，必须记录实际查询证据。
- 报告完成后必须交给当前阶段顺序中的下一阶段，不得跳过当前流程中已启用的后续阶段；执行配置相关确认只在本阶段执行，后续阶段不得重复询问。

## 阶段切换
配置答复不是任务结束。记录配置、完成需求核对且硬阻塞为空后，先输出简洁的“需求确认”摘要：任务类型、目标、范围与非目标、约束、验收标准、执行配置、阻塞项，无内容的项写“无”，不粘贴完整内部报告。同一轮随后发一行中文进度“需求已确认，进入方案讨论。”并调用 skill({ id: "oceanus-discuss" })，读取返回内容并执行；不得直接规划、实现或等待用户说继续。
`,
};

export { OCEANUS_INTAKE_SKILL };
