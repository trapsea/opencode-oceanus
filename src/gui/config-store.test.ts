import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from './config-core';
import {
  loadLayerFiles,
  parseExpectedFiles,
  resolveProjectConfigPath,
  resolveUserConfigPath,
  writeLayerAtomic,
} from './config-store';
import { createGuiRpcHandlers, registerGuiRpc, type GuiRpcContext } from './rpc-service';

let root: string;
let userDir: string;
let projectDir: string;
let previousConfigDir: string | undefined;
let previousXdgConfigHome: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'oceanus-gui-'));
  userDir = join(root, 'user-config');
  projectDir = join(root, 'project');
  mkdirSync(userDir, { recursive: true });
  mkdirSync(join(projectDir, '.opencode'), { recursive: true });
  previousConfigDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = userDir;
  previousXdgConfigHome = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(root, 'xdg');
});

afterEach(() => {
  if (previousConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
  else process.env.OPENCODE_CONFIG_DIR = previousConfigDir;
  if (previousXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = previousXdgConfigHome;
  rmSync(root, { recursive: true, force: true });
});

describe('配置磁盘读写', () => {
  test('按加载器优先级选择用户/项目 JSONC 或 JSON，并解析为 GUI 字段子集', () => {
    writeFileSync(
      join(userDir, 'opencode-oceanus.json'),
      '{"preset":"legacy","agents":{"oracle":{"model":"a/b"}},"tools":{"cbm_index":{"enabled":false}}}',
    );
    const projectFile = join(projectDir, '.opencode', 'opencode-oceanus.jsonc');
    writeFileSync(
      projectFile,
      '{\n // 项目注释\n "workflow":{"features":{"sdd":"off"}}\n}\n',
    );
    expect(resolveUserConfigPath()).toBe(join(userDir, 'opencode-oceanus.json'));
    expect(resolveProjectConfigPath(projectDir)).toBe(projectFile);
    const files = loadLayerFiles(projectDir);
    expect(files.user.path).toBe(join(userDir, 'opencode-oceanus.json'));
    expect(files.user.config).toEqual({ preset: 'legacy', agents: { oracle: { model: 'a/b' } } });
    expect(files.project.path).toBe(projectFile);
    expect(files.project.config.workflow).toEqual({ features: { sdd: 'off' } });

    writeFileSync(join(userDir, 'opencode-oceanus.jsonc'), '{ "preset": "jsonc" }');
    expect(resolveUserConfigPath()).toBe(join(userDir, 'opencode-oceanus.jsonc'));
    expect(loadLayerFiles(null).project).toEqual({ path: '', text: null, config: {} });
  });

  test('没有配置文件时目标路径默认 jsonc，原子写入创建目录并保留文件权限', () => {
    const target = join(projectDir, '.opencode', 'nested', 'opencode-oceanus.jsonc');
    const layer = { path: target, text: '{}\n', config: {} };
    writeLayerAtomic(layer);
    expect(readFileSync(target, 'utf8')).toBe('{}\n');
    expect(statSync(target).mode & 0o777).toBe(0o600);
    expect(resolveProjectConfigPath(join(root, 'fresh-project'))).toBe(
      join(root, 'fresh-project', '.opencode', 'opencode-oceanus.jsonc'),
    );
    expect(resolveUserConfigPath()).toBe(join(userDir, 'opencode-oceanus.jsonc'));
  });

  test('parseExpectedFiles 读取快照文本用于预览，非法快照拒绝', () => {
    const parsed = parseExpectedFiles({
      user: { path: 'u.jsonc', text: '{"preset":"a"}' },
      project: { path: 'p.jsonc', text: null },
    });
    expect(parsed.user.config).toEqual({ preset: 'a' });
    expect(parsed.project).toEqual({ path: 'p.jsonc', text: null, config: {} });
    expect(() => parseExpectedFiles({ user: { path: 'u', text: '{"agents":' }, project: { path: '', text: null } })).toThrow(
      '配置快照无效',
    );
    expect(() => parseExpectedFiles(null)).toThrow('配置快照格式错误');
  });

  test('配置文件语法错误直接报告并包含文件路径', () => {
    const file = join(projectDir, '.opencode', 'opencode-oceanus.jsonc');
    writeFileSync(file, '{"agents":');
    expect(() => loadLayerFiles(projectDir)).toThrow(`${file}：`);
  });
});

function rpcContext(overrides: Partial<GuiRpcContext> = {}): GuiRpcContext {
  return {
    location: { directory: projectDir },
    agent: {
      list: () => ({
        data: [
          { id: 'oceanus', name: 'Oceanus', system: 'OCEANUS RUNTIME PROMPT' },
          { id: 'oracle', name: 'Oracle', system: 'ORACLE RUNTIME PROMPT' },
          { id: 'nested', name: 'Nested', system: 'IGNORED' },
        ],
      }),
    },
    model: {
      list: () => ({
        data: [
          { providerID: 'example', id: 'test', name: 'Example Test', variants: [{ id: 'low' }, { id: 'high' }] },
          { providerID: 'example', id: 'embed', type: 'embedding', variants: [] },
        ],
      }),
    },
    ...overrides,
  };
}

describe('桌面配置 RPC 服务', () => {
  test('snapshot 读取两层配置，catalog 过滤非聊天模型并返回变体，prompts 映射 Oceanus Agent', async () => {
    writeFileSync(join(userDir, 'opencode-oceanus.jsonc'), '{"preset":"fast","presets":{"fast":{}}}');
    writeFileSync(
      join(projectDir, '.opencode', 'opencode-oceanus.jsonc'),
      '{\n // 保留\n "agents":{"oracle":{"prompt":"自定义"}}\n}\n',
    );
    const handlers = createGuiRpcHandlers(rpcContext(), projectDir);
    const snapshot = (await handlers.snapshot({ directory: projectDir })) as {
      ok: boolean;
      files?: { user: { path: string }; project: { path: string } };
    };
    expect(snapshot.ok).toBe(true);
    expect(snapshot.files?.user.path).toBe(join(userDir, 'opencode-oceanus.jsonc'));
    expect(snapshot.files?.project.path).toBe(join(projectDir, '.opencode', 'opencode-oceanus.jsonc'));

    const catalog = (await handlers.catalog({ directory: projectDir })) as {
      ok: boolean;
      models?: Array<{ id: string; variants: string[] }>;
    };
    expect(catalog.ok).toBe(true);
    expect(catalog.models).toEqual([{ id: 'example/test', name: 'Example Test', variants: ['low', 'high'] }]);

    const prompts = (await handlers.prompts({ directory: projectDir })) as {
      ok: boolean;
      prompts?: Record<string, string>;
    };
    expect(prompts.ok).toBe(true);
    expect(prompts.prompts).toEqual({
      oceanus: 'OCEANUS RUNTIME PROMPT',
      oracle: 'ORACLE RUNTIME PROMPT',
    });
  });

  test('apply 支持 dryRun 预览与真实保存，保留注释并拒绝外部修改冲突', async () => {
    const projectFile = join(projectDir, '.opencode', 'opencode-oceanus.jsonc');
    writeFileSync(projectFile, '{\n  // 保留注释\n  "agents": {}\n}\n');
    const handlers = createGuiRpcHandlers(rpcContext(), projectDir);
    const snapshot = (await handlers.snapshot({ directory: projectDir })) as { ok: boolean; files: any };
    const expected = {
      user: { path: snapshot.files.user.path, text: snapshot.files.user.text },
      project: { path: snapshot.files.project.path, text: snapshot.files.project.text },
    };
    const edit = {
      scope: 'project',
      changes: [
        { agent: 'oceanus', field: 'model', value: 'example/test' },
        { agent: 'oceanus', field: 'variant', value: 'high' },
      ],
    };
    const preview = (await handlers.apply({
      directory: projectDir,
      expected,
      edit,
      dryRun: true,
    })) as { ok: boolean; files?: any };
    expect(preview.ok).toBe(true);
    expect(preview.files.project.config.agents.oceanus).toEqual({ model: 'example/test', variant: 'high' });
    expect(readFileSync(projectFile, 'utf8')).toContain('"agents": {}');

    const saved = (await handlers.apply({
      directory: projectDir,
      expected,
      edit,
      dryRun: false,
    })) as { ok: boolean; files?: any };
    expect(saved.ok).toBe(true);
    const savedText = readFileSync(projectFile, 'utf8');
    expect(savedText).toContain('// 保留注释');
    expect(decode(savedText).agents?.oceanus).toEqual({ model: 'example/test', variant: 'high' });

    // 使用过期快照保存必须被拒绝，不得覆盖外部修改。
    writeFileSync(projectFile, `${savedText}\n// external change\n`);
    const conflict = (await handlers.apply({
      directory: projectDir,
      expected,
      edit,
      dryRun: false,
    })) as { ok: boolean; error?: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toContain('外部修改');
  });

  test('apply 支持独立覆盖删除与 workflow 保存，并校验目录与 scope', async () => {
    const projectFile = join(projectDir, '.opencode', 'opencode-oceanus.jsonc');
    writeFileSync(
      projectFile,
      '{"agents":{"oracle":{"model":"a/b"}},"workflow":{"features":{"sdd":"off"}}}',
    );
    const handlers = createGuiRpcHandlers(rpcContext(), projectDir);
    const snapshot = (await handlers.snapshot({ directory: projectDir })) as { files: any };
    const expected = {
      user: { path: snapshot.files.user.path, text: snapshot.files.user.text },
      project: { path: snapshot.files.project.path, text: snapshot.files.project.text },
    };
    const removed = (await handlers.apply({
      directory: projectDir,
      expected,
      edit: { scope: 'project', removeAgents: ['oracle'], changes: [] },
    })) as { ok: boolean; files?: any };
    expect(removed.ok).toBe(true);
    expect(removed.files.project.config.agents).toBeUndefined();

    const afterRemove = (await handlers.snapshot({ directory: projectDir })) as { files: any };
    const expectedAfterRemove = {
      user: { path: afterRemove.files.user.path, text: afterRemove.files.user.text },
      project: { path: afterRemove.files.project.path, text: afterRemove.files.project.text },
    };
    const workflow = (await handlers.apply({
      directory: projectDir,
      expected: expectedAfterRemove,
      edit: {
        scope: 'project',
        changes: [],
        workflow: {
          features: { sdd: 'ask', tdd: 'on' },
          stages: ['intake', { id: 'security', name: '安全评审', instructions: '检查权限边界。' }, 'finish'],
        },
      },
    })) as { ok: boolean; files?: any };
    expect(workflow.ok).toBe(true);
    expect(workflow.files.project.config.workflow.stages.map((stage: any) => (typeof stage === 'string' ? stage : stage.id))).toEqual([
      'intake',
      'security',
      'finish',
    ]);

    const wrongDir = (await handlers.apply({
      directory: join(root, 'other'),
      expected,
      edit: { scope: 'user', active: null, changes: [] },
    })) as { ok: boolean; error?: string };
    expect(wrongDir.ok).toBe(false);
    expect(wrongDir.error).toContain('不一致');

    const emptyDir = createGuiRpcHandlers(rpcContext({ location: {} }), '');
    const noProject = (await emptyDir.apply({
      directory: '',
      expected,
      edit: { scope: 'project', changes: [] },
    })) as { ok: boolean; error?: string };
    expect(noProject.ok).toBe(false);
    expect(noProject.error).toContain('未选择当前项目');
  });

  test('缺少模型/Agent 列表能力时返回可读错误', async () => {
    const handlers = createGuiRpcHandlers(rpcContext({ agent: {}, model: {} }), projectDir);
    const catalog = (await handlers.catalog({ directory: projectDir })) as { ok: boolean; error?: string };
    expect(catalog.ok).toBe(false);
    expect(catalog.error).toContain('模型目录');
    const prompts = (await handlers.prompts({ directory: projectDir })) as { ok: boolean; error?: string };
    expect(prompts.ok).toBe(false);
    expect(prompts.error).toContain('运行时提示词');
  });

  test('registerGuiRpc 在旧宿主缺少 ctx.rpc 时跳过，在新宿主注册契约与处理器', async () => {
    expect(await registerGuiRpc(rpcContext(), projectDir)).toBeNull();
    let definition: any;
    let handlers: Record<string, Function> | undefined;
    const registration = await registerGuiRpc(
      rpcContext({
        rpc: {
          register: async (def: unknown, given: Record<string, Function>) => {
            definition = def;
            handlers = given;
            return { dispose: async () => {} };
          },
        },
      }),
      projectDir,
    );
    expect(definition.id).toBe('opencode-oceanus');
    expect(Object.keys(definition.methods)).toEqual(['snapshot', 'catalog', 'prompts', 'apply']);
    expect(Object.keys(handlers ?? {}).sort()).toEqual(['apply', 'catalog', 'prompts', 'snapshot']);
    expect(typeof registration?.dispose).toBe('function');
  });
});
