/**
 * 验证构建产物 dist/index.js 中六阶段与支持型 skill 的语义和 Sisyphus 顺序一致。
 *
 * 采用「运行时注册对象」路径（非 bundle grep）：import dist 的 runSetup，
 * 用 fake ctx 捕获 skill.transform 添加的 skill 对象，按 name 精确取出
 * 六个阶段 skill，逐一断言其阶段边界语义，并捕获 sisyphus system prompt。
 *
 * 运行：bun scripts/verify-dist-skills.ts （需先 bun run build）
 */
import { runSetup } from '../dist/index.js';

/** 六个阶段 skill 各自的语义锚点（must=必须匹配，mustNot=必须不匹配）。 */
const SKILL_ANCHORS: Record<
  string,
  { must: RegExp[]; mustNot: RegExp[] }
> = {
  'oceanus-intake': {
    must: [
      /Sisyphus Intake|Oceanus Intake/,
      /owner:\s*Sisyphus/,
        /Intake/,
      /项目背景|工作区结构/,
       /最小需求|minimum_requirements/,
       /SDD|TDD|连续执行/,
      /分类任务|代码任务|非代码任务/,
      /(cbm_index.*初始化|首次.*cbm_index)/,
      /Fail-open|fail-open/,
    ],
    mustNot: [/技术方案.*(选择|决策)/, /@metis/, /@momus/],
  },
  'oceanus-discuss': {
    must: [
       /回收后台调研/,
       /CBM 检索顺序|cbm_search_graph|cbm_trace/,
      /全量索引|不.*(索引|触发)/,
    ],
    mustNot: [/cbm_index/, /autoIndex[\s\S]{0,80}cbm_status/],
  },
  'oceanus-plan': {
    must: [/intake/i, /discuss/i],
    mustNot: [/cbm_index|autoIndex|cbm_status/],
  },
  'oceanus-execute': {
    must: [
      /高风险[\s\S]{0,100}(cbm_trace|cbm_query)[\s\S]{0,100}(影响|impact)/,
      /普通机械修改[\s\S]{0,60}(不强制|无需|可选)/,
    ],
    mustNot: [],
  },
  'oceanus-review': {
    must: [
      /Review\s+开始[\s\S]{0,160}[`']?cbm_index[`']?/i,
      /变更入口[\s\S]{0,80}独立验证/,
      /CBM 不可用[\s\S]{0,80}(降级|degrade)/,
      /同一任务因 BLOCKER 修复进入复审时复用该任务/,
    ],
    mustNot: [],
  },
  'oceanus-finish': {
    must: [/只读.*Review.*报告/, /不测试|不构建/, /不调用 CBM/, /不委派.*subagent/, /不修改文件/, /Oracle advisory|不测试|不构建/],
    mustNot: [],
  },
};

const SKILL_NAMES = [
  'oceanus-intake',
  'oceanus-discuss',
  'oceanus-plan',
  'oceanus-execute',
  'oceanus-review',
  'oceanus-finish',
] as const;

function createFakeCtx() {
  const registeredSkills: any[] = [];
  const registeredAgents = new Map<string, any>();
  const ctx: any = {
    agent: {
      transform: async (cb: any) => {
        const draft = {
          get: () => undefined,
          remove: () => {},
           update: (name: string, fn: any) => {
             const agent: any = { request: { settings: {} } };
             fn(agent);
             registeredAgents.set(name, agent);
           },
          default: () => {},
        };
        cb(draft);
      },
      reload: async () => {},
    },
    skill: {
      transform: async (cb: any) => {
        cb({ add: (s: any) => registeredSkills.push(s) });
      },
      reload: async () => {},
    },
    command: {
      transform: async (cb: any) => {
        cb({ add: () => {} });
      },
      reload: async () => {},
    },
    session: {
      get: async () => ({ id: 's', location: { directory: '/ws' } }),
      prompt: async () => {},
    },
    tool: {
      transform: async (cb: any) => {
        cb({ add: () => {} });
      },
      hook: async () => {},
    },
    mcp: {
      transform: async (cb: any) => {
        cb({
          list: () => [],
          get: () => undefined,
          set: () => {},
          update: () => {},
          remove: () => {},
        });
      },
      reload: async () => {},
    },
  };
  return { ctx, registeredSkills, registeredAgents };
}

async function main() {
  const { ctx, registeredSkills, registeredAgents } = createFakeCtx();
  const failures: string[] = [];

  await runSetup(ctx, {
    // 短路后台安装 / MCP / 网络，避免默认 autoIndex=true 触发真实实现。
    loadConfig: () => ({ codebaseMemory: { enabled: false } }),
    cbm: {
      createIndexer: () => ({
        ensureIndexed: async () => ({ kind: 'indexed' }),
        isIndexed: () => true,
        isIndexing: () => false,
        getLastOutcome: () => undefined,
        reset: () => {},
      }),
      logger: () => {},
    },
  });

  for (const name of SKILL_NAMES) {
    const matches = registeredSkills.filter((s) => s?.name === name);

    // 数量断言：每个 name 恰好注册一次，防跨对象误取。
    if (matches.length !== 1) {
      failures.push(
        `[${name}] 期望恰好注册 1 个对象，实际 ${matches.length} 个`,
      );
      continue;
    }

    const content: string = matches[0].content ?? '';
    const next = SKILL_NAMES[SKILL_NAMES.indexOf(name) + 1];
    const transition = content.split('## 阶段切换（仅限六阶段主流程）')[1] ?? '';
    const target = transition.match(/skill\(\{ id: "([^"]+)" \}\)/)?.[1];
    if (target !== next || (next && !registeredSkills.some((s) => s.id === target))) {
      failures.push(`[${name}] 下一阶段应为 ${next ?? '结束'}，实际为 ${target ?? '无'}`);
    }
    const summaryAnchors: Record<string, string[]> = {
      'oceanus-intake': ['需求确认', '任务类型', '验收标准', '阻塞项', '无内容的项写“无”'],
      'oceanus-discuss': ['方案确认', '推荐方案', '排除项', '验收方式', '无内容的项写“无”'],
      'oceanus-plan': ['计划概览', '任务表', '验证入口', '无内容的项写“无”'],
      'oceanus-execute': ['变更摘要', '修改的文件与内容', '前后变化', '验证结果'],
      'oceanus-review': ['审查摘要', '审查结论', '关键发现', '验证证据摘要'],
    };
    for (const anchor of summaryAnchors[name] ?? []) {
      if (!transition.includes(anchor)) failures.push(`[${name}] 阶段切换缺少输出约定: ${anchor}`);
    }
    if (name === 'oceanus-finish' && !content.includes('输出简洁交付摘要')) {
      failures.push('[oceanus-finish] 缺少简洁交付摘要约定');
    }
    const anchors = SKILL_ANCHORS[name];

    for (const re of anchors.must) {
      if (!re.test(content)) {
        failures.push(`[${name}] 缺少锚点: ${re}`);
      }
    }
    for (const re of anchors.mustNot) {
      if (re.test(content)) {
        failures.push(`[${name}] 出现不应存在的锚点: ${re}`);
      }
    }
  }

  const targetSkillCount = registeredSkills.filter((skill) =>
    (SKILL_NAMES as readonly string[]).includes(skill?.name),
  ).length;
  if (targetSkillCount !== SKILL_NAMES.length) {
    failures.push(
      `目标阶段 Skill 应恰好为 ${SKILL_NAMES.length} 个，实际 ${targetSkillCount} 个`,
    );
  }
  const categories = new Map(
    registeredSkills.map((skill) => [
      skill?.name,
      String(skill?.content ?? '').match(/^category:\s*(\S+)$/m)?.[1],
    ]),
  );
  for (const name of SKILL_NAMES) {
    if (categories.get(name) !== 'phase') failures.push(`[${name}] category 必须为 phase`);
  }
  for (const name of ['oceanus-debugging', 'browser', 'agent-browser']) {
    if (categories.get(name) !== 'support') failures.push(`[${name}] category 必须为 support`);
  }
  const prompt = String(registeredAgents.get('sisyphus')?.system ?? '');
  if (!prompt.includes('skill({ id: "oceanus-intake" })')) failures.push('缺少首阶段工具调用指令');
  const stages = ['intake', 'discuss', 'plan', 'execute', 'review', 'finish'];
  const sequence = new RegExp(stages.join('[\\s\\S]{0,240}'), 'i');
  if (!sequence.test(prompt)) failures.push('[sisyphus] system prompt 六阶段顺序不完整或顺序错误');
  if (!/Intake|intake/.test(prompt) || !/Review|review/.test(prompt)) {
    failures.push('[sisyphus] system prompt 缺少 Intake/Review 锚点');
  }

  if (failures.length > 0) {
    console.error('dist 六阶段 skill / 六阶段流程验证失败:');
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log(
    `[verify-dist-skills] OK — ${SKILL_NAMES.length} 个阶段 skill 与 sisyphus 六阶段流程均已同步进 dist`,
  );
  process.exit(0);
}

main().catch((e) => {
  console.error('[verify-dist-skills] 脚本执行失败:', e);
  process.exit(1);
});
