import { describe, expect, test } from 'bun:test';
import { createDesignerAgent } from './designer';
import { createExplorerAgent } from './explorer';
import { createFixerAgent } from './fixer';
import { createLibrarianAgent } from './librarian';
import { createObserverAgent } from './observer';
import { createOracleAgent } from './oracle';
import { createPrometheusAgent } from './prometheus';
import { createSisyphusAgent } from './sisyphus';
import { buildOceanusPrompt } from './oceanus';
import {
  CORE_RESULT_CONTRACT,
  ROLE_CONTRACT_PREAMBLE,
  ROLE_RESULT_CONTRACTS,
  withCoreResultContract,
} from './result-contract';
import { CHILD_BLOCKING_PROTOCOL } from './protocol';
import { OCEANUS_SKILLS } from '../skills';

const agents = [
  ['explorer', createExplorerAgent],
  ['librarian', createLibrarianAgent],
  ['fixer', createFixerAgent],
  ['designer', createDesignerAgent],
  ['observer', createObserverAgent],
  ['oracle', createOracleAgent],
] as const;

describe('内置 subagent Markdown 返回契约', () => {
  test('实际提示词和阶段模板不再提供英文输出标签或对照表', () => {
    const prompts = [
      ...agents.map(([, create]) => create().system!),
      createPrometheusAgent().system!, createSisyphusAgent().system!, buildOceanusPrompt(),
    ];
    for (const prompt of prompts) expect(prompt).toContain('不附英文对照');
    const phases = OCEANUS_SKILLS.filter((item) => item.category === 'phase');
    for (const text of [...prompts, CHILD_BLOCKING_PROTOCOL, ...phases.map((item) => item.content)]) {
      expect(text).not.toMatch(/\b(dimension|severity|required_property|fix_hint|source_version|negative_findings|QUESTIONS|IMPACT)\b|STATUS:|Negative Findings/);
      expect(text).not.toMatch(/^\s*(?:- )?(?:Current|Target|Acceptance|Run|Expected|Decisions|Validation)[:：]|\| criterion \|/m);
    }
    expect(CHILD_BLOCKING_PROTOCOL).toContain('状态：BLOCKED');
  });

  test('所有默认 subagent prompt 使用最小核心契约并按角色追加专属要求', () => {
    for (const [name, createAgent] of agents) {
      const system = createAgent().system!;
      console.log(createAgent.name);
      console.log(system);
      for (const section of ['# 结果', '## 状态', '## 摘要', '## 详情']) {
        expect(system, `${name} 包含 ${section}`).toContain(section);
      }
      expect(system).toContain(CORE_RESULT_CONTRACT.trim());
      expect(system).toContain(ROLE_CONTRACT_PREAMBLE);
      expect(system).toContain(`角色输出契约（${name}）`);
      expect(system).toContain('所有报告、表格、进度和交接的标题、字段标签和说明使用中文，不附英文对照');
    }
  });

  test('角色专属契约只保留该角色需要的字段，不强制旧 9 章节', () => {
    const roleChecks: Record<string, { include: string[]; exclude: string[] }> = {
      explorer: {
        include: [
          '每条内联：主张、状态、来源版本或代码当前状态、证据（文件路径:行号或符号路径）、影响、置信度',
          '默认最多列出 15 条',
          '未列范围/剩余数量',
        ],
        exclude: ['## 证据', '## 验证', '## 未确认项', '## 负向发现', '## 剩余风险'],
      },
      librarian: {
        include: ['来源 URL、文档版本或发布日期/访问日期', '官方或社区来源属性', '负向发现'],
        exclude: ['## 证据', '## 验证', '## 未确认项', '## 负向发现', '## 剩余风险'],
      },
      oracle: {
        include: [
          '正式 review/diff-review 必须包含二级标题“负向发现”',
          'UNCERTAIN 是核验状态而非严重程度',
          'state_head',
        ],
        exclude: ['## 证据', '## 验证', '## 剩余风险'],
      },
      observer: {
        include: ['L1-L5 分级模板内容', 'L5 视觉验收', '未确认项'],
        exclude: ['## 证据', '## 验证', '## 负向发现', '## 剩余风险'],
      },
      designer: {
        include: ['接口契约（props/回调/数据形状）', '关键设计意图', '偏差与未完成项'],
        exclude: ['## 证据', '## 未确认项', '## 负向发现', '## 剩余风险'],
      },
      fixer: {
        include: ['逐文件说明变更', '通过、失败或未知结果', '不输出“证据”“未确认项”“负向发现”固定章节'],
        exclude: ['## 证据', '## 验证', '## 未确认项', '## 负向发现', '## 剩余风险'],
      },
    };

    for (const [name, createAgent] of agents) {
      const system = createAgent().system!;
      const check = roleChecks[name]!;
      for (const include of check.include) {
        expect(system, `${name} 包含 ${include}`).toContain(include);
      }
      for (const exclude of check.exclude) {
        expect(system, `${name} 不强制 ${exclude}`).not.toContain(exclude);
      }
      for (const otherRole of Object.keys(ROLE_RESULT_CONTRACTS)) {
        if (otherRole !== name) {
          expect(system, `${name} 不混入 ${otherRole}`).not.toContain(`## 角色输出契约（${otherRole}）`);
        }
      }
    }
    expect(ROLE_RESULT_CONTRACTS.explorer).not.toContain('## 证据');
  });

  test('withCoreResultContract 只追加最小核心，不追加任何角色专属契约与引用', () => {
    const system = withCoreResultContract('自定义提示词');
    expect(system).toContain('自定义提示词');
    expect(system).toContain(CORE_RESULT_CONTRACT.trim());
    expect(system).not.toContain(ROLE_CONTRACT_PREAMBLE);
    expect(system).not.toContain('角色专属要求见下方');
    expect(system).not.toContain('角色契约要求');
    for (const role of Object.keys(ROLE_RESULT_CONTRACTS)) {
      expect(system).not.toContain(`角色输出契约（${role}）`);
    }
  });

  test('CORE_RESULT_CONTRACT 本身不引用未追加的角色契约', () => {
    expect(CORE_RESULT_CONTRACT).not.toContain('角色契约要求');
    expect(CORE_RESULT_CONTRACT).not.toContain('角色专属要求见下方');
    expect(CORE_RESULT_CONTRACT).toContain('存在适用角色专属字段或可选章节时按对应标题输出');
  });

  test('固定 XML 返回格式不再出现在默认 prompt', () => {
    const explorer = createExplorerAgent().system!;
    const fixer = createFixerAgent().system!;
    const oracle = createOracleAgent().system!;

    expect(explorer).not.toContain('<results>');
    expect(explorer).not.toContain('<findings>');
    expect(fixer).not.toContain('<summary>');
    expect(fixer).not.toContain('<changes>');
    expect(fixer).not.toContain('<verification>');
    expect(oracle).not.toContain('<oracle_scene');
  });

  test('工厂层自定义 prompt 保留核心与对应角色契约', () => {
    for (const [name, createAgent] of agents) {
      const system = createAgent(undefined, '自定义提示词').system!;
      expect(system, `${name} 保留自定义内容`).toContain('自定义提示词');
      expect(system, `${name} 保留结果标题`).toContain('# 结果');
      expect(system, `${name} 保留角色契约`).toContain(`角色输出契约（${name}）`);
    }
  });
});
