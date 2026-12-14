import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildOceanusPrompt } from './oceanus';
import { createSisyphusAgent } from './sisyphus';
import { createExplorerAgent } from './explorer';
import { createOracleAgent } from './oracle';
import { createLibrarianAgent } from './librarian';
import { createFixerAgent } from './fixer';
import { createPrometheusAgent } from './prometheus';
import { OCEANUS_DISCUSS_SKILL } from '../skills/oceanus-discuss';
import { OCEANUS_INTAKE_SKILL } from '../skills/oceanus-intake';
import { OCEANUS_REVIEW_SKILL } from '../skills/oceanus-review';
import { CBM_LIFECYCLE, CBM_LOOKUP_ORDER_NOTE, CBM_TOOLS, cbmSection } from '../cbm/registry';
import { READONLY_FILE_OPERATIONS_RULES, WRITABLE_FILE_OPERATIONS_RULES } from '../config/constants';
import { SISYPHUS_WORKFLOW_PROTOCOL } from './protocol';

/** 注册工具名来自注册表单一来源（src/cbm/registry.ts）。 */
const registered = CBM_TOOLS;

describe('CBM-GATE-01 静态提示词契约', () => {
  test('提示词自然语言使用中文', () => {
    expect(createSisyphusAgent().system!).not.toMatch(/You are an?\s+|You must\s+/);
  });
  test('sisyphus prompt 声明五阶段并包含 finish', () => {
    const prompt = createSisyphusAgent().system!;
    expect(prompt).toMatch(/intake[\s\S]*discuss[\s\S]*plan[\s\S]*execute[\s\S]*review[\s\S]*finish/i);
  });

  test('Sisyphus system 内置 workflow 总契约且不依赖加载 workflow Skill', () => {
    const prompt = createSisyphusAgent().system!;
    expect(prompt).toContain(SISYPHUS_WORKFLOW_PROTOCOL.trim());
    expect(prompt).toContain('每个阶段必须实际调用 skill 工具并收到对应技能正文后才能执行');
    expect(prompt).not.toContain('加载 oceanus-workflow Skill 获取六阶段顺序');
    expect(prompt.indexOf('<Role>')).toBeLessThan(prompt.indexOf('<Agents>'));
    expect(prompt.indexOf('<Agents>')).toBeLessThan(prompt.indexOf('<Workflow>'));
    expect(prompt.indexOf('<Workflow>')).toBeLessThan(prompt.indexOf('<Communication>'));
  });

  test('Oceanus 不泄漏 Sisyphus 六阶段详细契约', () => {
    const prompt = buildOceanusPrompt();
    expect(prompt).not.toContain('## Sisyphus 六阶段总契约');
    expect(prompt).toContain('CBM 生命周期：');
  });

  test('Sisyphus 直接完成 Intake，代码/混合任务只尝试一次并 fail-open', () => {
    const prompt = `${createSisyphusAgent().system!}\n${OCEANUS_INTAKE_SKILL.content}`;
    expect(prompt).toMatch(/Intake/);
    expect(prompt).toContain('cbm_index');
    expect(prompt).toMatch(/failure[\s\S]*超时|失败[\s\S]*超时/i);
    expect(prompt).toMatch(/fail-open/i);
    expect(prompt).toMatch(/code\/mixed|代码\/混合/);
  });

  test('澄清、批准由主 Agent，专业能力条件委派，Finish 不委派', () => {
    const prompt = createSisyphusAgent().system!;
    expect(prompt).toMatch(/主 Agent.*澄清|owns clarification|user clarification/i);
    expect(prompt).toMatch(/approval|批准/);
    expect(prompt).toMatch(/delegate when|委派|按需/);
    expect(prompt).toMatch(/finish/i);
  });

  test('Plan 自查影响面，Oracle advisory 可选且不构成门禁', () => {
    const prompt = createSisyphusAgent().system!;
    expect(prompt).toContain('impact_estimate');
    expect(prompt).toContain('consult/analysis 仍仅在需要时调用并只返回 advisory');
    expect(prompt).toContain('不授予批准');
  });

  test('Review 由 Oracle 正式审查且 Sisyphus 保留编排边界', () => {
    const review = OCEANUS_REVIEW_SKILL.content;
    expect(review).toMatch(/正式审查由 Oracle 只读执行.*不修改代码.*不运行 task/i);
    expect(review).toContain('分级路由正式委派给 @oracle');
    expect(review).toContain('review_intensity: light');
    expect(review).toContain('review_intensity: scoped');
    expect(review).toContain('review_intensity: full');
    expect(review).toContain('不存在零审查放行路径');
    expect(review).toContain('@oracle');
    expect(review).toContain('准备 Brief');
    expect(review).toMatch(/不确定性.*未达成/);
    expect(review).toContain('完整 Oracle Brief');
  });

  test('Finish 只接受阶段输入且声明禁止动作', () => {
    const prompt = `${createSisyphusAgent().system!}\n${OCEANUS_REVIEW_SKILL.content}`;
    expect(prompt).toMatch(/Finish/i);
    expect(prompt).toMatch(/input|输入/i);
    expect(prompt).toMatch(/禁止|不得|must not|do not/i);
  });

  test('CBM 工具均已注册，wrapper 兜底与 direct 项目确认规则存在', () => {
    const prompts = [buildOceanusPrompt(), createSisyphusAgent().system!, OCEANUS_DISCUSS_SKILL.content, OCEANUS_REVIEW_SKILL.content];
    for (const prompt of prompts) {
      for (const match of prompt.matchAll(/\bcbm_[a-z_]+\b/g)) expect(registered).toContain(match[0]);
    }
    expect(prompts.join('\n')).toMatch(/grep/);
    expect(prompts.join('\n')).toMatch(/read/);
    expect(prompts.join('\n')).toContain('cbm_index');
    expect(prompts.join('\n')).toContain('codebase-memory-mcp');
    expect(prompts.join('\n')).toContain('root_path');
  });

  test('codebase-memory-mcp 优先与 wrapper 兜底边界明确', () => {
    const explorer = createExplorerAgent().system!;
    expect(explorer).toContain('cbm_search_graph');
    expect(explorer).toContain('cbm_trace(symbol, direction, depth)');
    // direct fallback 前置与参数命名隔离
    expect(explorer).toContain('function_name');
    expect(explorer).toContain('list_projects');
    expect(explorer).toContain('root_path');
    expect(explorer).toContain('binary_missing');
    expect(explorer).toContain('invalid_json');
    expect(explorer).toContain('cbm_status');
    expect(explorer).toContain('禁止');
    expect(explorer).toContain('query=".*OrderHandler.*"');
    expect(createOracleAgent().system).toContain('since="HEAD~1"');
    // 注册表 librarian 段以“外部资料仍使用 websearch/webfetch”表达降级语义
    //（原硬编码 fallback 措辞已收敛进注册表，见报告中的放宽说明）。
    expect(createLibrarianAgent().system).toContain('websearch/webfetch');
    expect(createFixerAgent().system).toContain('fallback');
  });

  test('角色 agent prompt 从注册表拼装 CBM 段落（单一来源）', () => {
    expect(createExplorerAgent().system).toContain(cbmSection('explorer'));
    expect(createOracleAgent().system).toContain(cbmSection('oracle'));
    expect(createLibrarianAgent().system).toContain(cbmSection('librarian'));
    expect(createFixerAgent().system).toContain(cbmSection('fixer'));
    expect(createPrometheusAgent().system).toContain(cbmSection('prometheus'));
  });

  test('主 prompt 只保留 CBM 摘要（阶段细节由阶段 skill 自持）', () => {
    expect(buildOceanusPrompt()).toContain(CBM_LIFECYCLE.brief);
    const sys = createSisyphusAgent().system!;
    expect(sys).toContain('CBM 生命周期摘要');
    expect(sys).toContain(CBM_LIFECYCLE.brief);
  });

  test('agent 路由描述常驻于 Oceanus/Sisyphus prompt，不依赖调度 Skill', () => {
    const oceanus = buildOceanusPrompt();
    const sys = createSisyphusAgent().system!;
    for (const prompt of [oceanus, sys]) {
      for (const name of ['@explorer', '@librarian', '@oracle', '@designer', '@fixer', '@observer']) {
        expect(prompt).toContain(name);
      }
      expect(prompt).toContain('大范围侦察');
      expect(prompt).toContain('不委派');
      expect(prompt).toContain('完全不相交且机械同构');
      expect(prompt).toContain('Wave');
      expect(prompt).not.toContain('oceanus-orchestration');
    }
  });

  test('主 agent prompt 包含可执行的委派收益判断与调度生命周期', () => {
    const prompts = [buildOceanusPrompt(), createSisyphusAgent().system!];
    for (const prompt of prompts) {
      expect(prompt).toContain('强制直做');
      expect(prompt).toContain('委派收益信号');
      expect(prompt).toContain('收益/成本检查');
      expect(prompt).toContain('只有当明确记录了协调成本、上下文传递成本或失败回退成本高于收益时，才可以不委派');
      expect(prompt).toContain('调度生命周期');
      expect(prompt).toContain('声明 Files/依赖/验证');
      expect(prompt).toContain('主 Agent 整合 → 主 Agent 最终验证');
      expect(prompt).toContain('默认必须委派');
      expect(prompt).toContain('若决定不委派，必须');
      expect(prompt).toContain('触发器到调用的直接映射');
      expect(prompt).toContain('正向调用示例');
      expect(prompt).toContain('### 委派 prompt 格式');
      expect(prompt).toContain('### 依赖与批次');
      expect(prompt).toContain('禁止把“目标：… 背景：… 范围：… 非目标：…”等多个字段压在同一行');
      expect(prompt).toContain('prompt 字符串必须实际包含换行');
    }
  });

  test('Sisyphus 不再把调度协议归因于 Skill', () => {
    const prompt = createSisyphusAgent().system!;
    expect(prompt).toContain('六阶段总契约与 subagent 调度规则以本 Agent 常驻提示词为准');
    expect(prompt).not.toContain('Skill 承载阶段专属流程、调度协议与门禁细节');
  });

  test('CBM 主线句单一来源：oceanus 用注册表 brief，首次初始化与 Review 刷新边界明确', () => {
    expect(buildOceanusPrompt()).toContain(CBM_LIFECYCLE.brief);
    expect(buildOceanusPrompt()).toContain('首次初始化');
    const sys = createSisyphusAgent().system!;
    expect(sys).toContain('首次初始化');
    expect(sys).toContain('Review');
  });

  test('sisyphus system 含 Plan 自查与 Oracle Review 正式职责', () => {
    const sys = createSisyphusAgent().system!;
    expect(sys).toContain('impact_estimate');
    expect(sys).toContain('Oracle 在 Review 阶段执行正式只读审查');
    expect(sys).not.toContain('plan-gate 的预估');
  });
});

describe('方案 B 反重复契约：工具选择规则单一来源', () => {
  const collectSrc = (dir: string): string[] =>
    readdirSync(join(__dirname, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return collectSrc(rel);
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [rel] : [];
    });
  const readSrc = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

  test('工具来源/禁 shell 读文件公共句只定义于 tool-matrix.ts', () => {
    const offenders = collectSrc('..')
      .filter((p) => !p.endsWith('config/tool-matrix.ts'))
      .map((p) => [p, readSrc(p)] as const)
      .filter(([, src]) =>
        src.includes('工具来源：read/grep/glob') ||
        src.includes('不要仅为读取代码而使用 cat/head/tail/sed/awk'),
      );
    expect(offenders.map(([p]) => p)).toEqual([]);
    const matrix = readSrc('../config/tool-matrix.ts');
    for (const fragment of ['工具来源：read/grep/glob', '不要仅为读取代码而使用 cat/head/tail/sed/awk']) {
      expect(matrix).toContain(fragment);
    }
  });

  test('DIRECT_MCP_POLICY 特征复述（仅当 catalog 无 + binary_missing）仅存在于 registry 定义本体', () => {
    const offenders = collectSrc('..')
      .filter((p) => !p.endsWith('cbm/registry.ts'))
      .map((p) => [p, readSrc(p)] as const)
      .filter(([, src]) => src.includes('仅当 catalog 无') && src.includes('binary_missing'));
    expect(offenders.map(([p]) => p)).toEqual([]);
  });

  test('文件操作规则不含旧的全称「优先使用专用文件工具」句，任务语言矩阵已并入', () => {
    for (const rules of [WRITABLE_FILE_OPERATIONS_RULES, READONLY_FILE_OPERATIONS_RULES]) {
      expect(rules).not.toContain('常规代码工作优先使用专用文件工具');
      expect(rules).not.toContain('代码库检查优先使用专用文件工具');
      expect(rules).toContain('符号与调用链检索按下方工具选择矩阵走 CBM 通道');
      expect(rules).toContain('找函数/类/接口/方法的定义或位置');
      expect(rules).toContain('谁调用 X');
      expect(rules).toContain('grep（不用 CBM）');
      // 通道语义保持 direct 优先原样（决策③）
      expect(rules).toContain('search_graph');
      expect(rules).toContain('cbm_search_graph');
    }
  });

  test('explorer 本地无 CBM 分支决策表已收敛到矩阵', () => {
    const explorer = createExplorerAgent().system!;
    expect(explorer).not.toContain('**文本/正则模式**');
    expect(explorer).toContain('工具选择矩阵');
    expect(explorer).toContain('先走矩阵的 CBM 检索行');
  });

  test('场景/阶段文案经 CBM_LOOKUP_ORDER_NOTE 拼装，无通道顺序三要素复述', () => {
    const offenders = collectSrc('..')
      .filter((p) => !p.endsWith('cbm/registry.ts'))
      .map((p) => [p, readSrc(p)] as const)
      .filter(([, src]) => /优先 codebase-memory-mcp 原生工具/.test(src) && /确认唯一健康 project/.test(src));
    expect(offenders.map(([p]) => p)).toEqual([]);
    for (const content of [OCEANUS_DISCUSS_SKILL.content, OCEANUS_REVIEW_SKILL.content]) {
      expect(content).toContain(CBM_LOOKUP_ORDER_NOTE);
    }
  });
});
