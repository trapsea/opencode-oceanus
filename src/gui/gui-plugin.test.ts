import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from './config-core';
import { createGuiRpcHandlers, type GuiRpcContext } from './rpc-service';

type MockNode = {
  type: string;
  props: Record<string, any>;
  content?: unknown;
  children: MockNode[];
};

function createUi() {
  return new Proxy(
    {},
    {
      get: (_target, rawType) => {
        const type = String(rawType);
        return (...args: any[]) => {
          let props: Record<string, any> = {};
          let content: unknown;
          let children: MockNode[] = [];
          if (type === "text" || type === "rich" || type === "shimmer") {
            content = args[0];
            if (args[1] && typeof args[1] === "object" && !Array.isArray(args[1])) props = args[1];
          } else {
            if (args[0] && typeof args[0] === "object" && !Array.isArray(args[0])) props = args[0];
            for (const item of args.slice(1)) {
              if (Array.isArray(item)) children = children.concat(item.filter(Boolean));
              else if (item && typeof item === "object" && "type" in item) children.push(item);
            }
          }
          return { type, props, ...(content === undefined ? {} : { content }), children };
        };
      },
    },
  );
}

function allNodes(node: MockNode | null | undefined): MockNode[] {
  if (!node) return [];
  const out: MockNode[] = [];
  const visit = (item: MockNode) => {
    out.push(item);
    for (const child of item.children) visit(child);
  };
  visit(node);
  return out;
}

function findNode(root: MockNode, predicate: (node: MockNode) => boolean): MockNode {
  const found = allNodes(root).find(predicate);
  if (!found) throw new Error("未找到期望的节点");
  return found;
}

function byKey(root: MockNode, key: string): MockNode {
  return findNode(root, (node) => node.props?.key === key);
}

function allText(root: MockNode): string {
  return allNodes(root)
    .map((node) => {
      if (node.content !== undefined) return String(node.content);
      const title = typeof node.props?.title === "string" ? node.props.title : "";
      const badge = typeof node.props?.badge === "string" ? node.props.badge : "";
      const text = typeof node.props?.text === "string" ? node.props.text : "";
      const code = typeof node.props?.content === "string" ? node.props.content : "";
      return [title, badge, text, code].filter(Boolean).join(" ");
    })
    .filter(Boolean)
    .join("\n");
}

function mockSignal() {
  const listeners: Array<(...args: any[]) => void> = [];
  let version = 0;
  return {
    Connect(callback: (...args: any[]) => void) {
      listeners.push(callback);
      return { Disconnect() {} };
    },
    Once(callback: (...args: any[]) => void) {
      return this.Connect(callback);
    },
    Wait() {
      return Promise.resolve(undefined);
    },
    Fire(...args: any[]) {
      version += 1;
      for (const callback of [...listeners]) callback(...args);
    },
    Version() {
      return version;
    },
  };
}

function mockEditor(initial: string) {
  const changed = mockSignal();
  let text = initial;
  let stateVersion = 0;
  return {
    Text: () => text,
    SetText(next: string) {
      if (text === next) return;
      text = next;
      changed.Fire(next);
    },
    Version: () => changed.Version() + stateVersion,
    simulateSelectionOrFocusChange() {
      stateVersion += 1;
    },
    Changed: changed,
    Focus() {},
    Blur() {},
    SelectAll() {},
    Focused: () => false,
    Selection: () => ({ start: 0, end: 0 }),
    SetSelection() {},
    SelectionUtf16: () => ({ start: 0, end: 0 }),
    SetSelectionUtf16: () => false,
    Insert() {},
    Undo() {},
    Redo() {},
    Submitted: mockSignal(),
    FocusChanged: mockSignal(),
    KeyPressed: mockSignal(),
  };
}

let rootDir: string;
let userDir: string;
let projectDir: string;
let previousConfigDir: string | undefined;
let previousXdgConfigHome: string | undefined;
let previousXdgStateHome: string | undefined;

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), "oceanus-gui-plugin-"));
  userDir = join(rootDir, "user-config");
  projectDir = join(rootDir, "project");
  mkdirSync(userDir, { recursive: true });
  mkdirSync(join(projectDir, ".opencode"), { recursive: true });
  previousConfigDir = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = userDir;
  previousXdgConfigHome = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(rootDir, "xdg");
  previousXdgStateHome = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(rootDir, "state");
});

afterEach(() => {
  if (previousConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
  else process.env.OPENCODE_CONFIG_DIR = previousConfigDir;
  if (previousXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = previousXdgConfigHome;
  if (previousXdgStateHome === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = previousXdgStateHome;
  rmSync(rootDir, { recursive: true, force: true });
});

describe("OpenCode Desktop GUI 插件（模拟宿主）", () => {
  test("配置页加载、独立覆盖编辑预览保存，以及工作流特性/阶段/自定义阶段编辑", async () => {
    const userFile = join(userDir, "opencode-oceanus.jsonc");
    const projectFile = join(projectDir, ".opencode", "opencode-oceanus.jsonc");
    writeFileSync(
      userFile,
      '{\n  // 保留用户注释\n  "preset": "fast",\n  "presets": { "fast": { "oracle": { "model": "example/user" } } }\n}\n',
    );
    writeFileSync(
      projectFile,
      '{\n  // 保留项目注释\n  "agents": { "fixer": { "model": "example/project" } }\n}\n',
    );

    const serverCtx: GuiRpcContext = {
      location: { directory: projectDir },
      agent: {
        list: () => ({
          data: [
            { id: "oceanus", name: "Oceanus", system: "OCEANUS RUNTIME PROMPT" },
            { id: "oracle", name: "Oracle", system: "ORACLE RUNTIME PROMPT" },
          ],
        }),
      },
      model: {
        list: () => ({
          data: [
            { providerID: "example", id: "test", name: "Example Test", variants: [{ id: "low" }, { id: "high" }] },
            { providerID: "example", id: "other", name: "Other", variants: [{ id: "none" }] },
          ],
        }),
      },
    };
    const handlers = createGuiRpcHandlers(serverCtx, projectDir);
    const rpcCalls: Array<{ method: string; options: any }> = [];
    const Server = {
      IsLive: () => true,
      RpcAsync: async (_rpcId: string, method: string, input: any, options: any) => {
        rpcCalls.push({ method, options });
        const handler = (handlers as Record<string, (value: unknown) => Promise<unknown>>)[method];
        if (!handler) return { ok: false, status: 404, json: { message: "not found" }, text: "", error: "404" };
        const result = await handler(input);
        return { ok: true, status: 200, json: { output: result }, text: JSON.stringify({ output: result }) };
      },
    };
    const routedChanged = mockSignal();
    const sessionsChanged = mockSignal();
    const routedSession = { id: "session-1", directory: projectDir };
    const Sessions = {
      Routed: () => routedSession,
      List: () => [routedSession],
      RoutedChanged: routedChanged,
      Changed: sessionsChanged,
    };
    const copied: string[] = [];
    const System = { CopyText: (text: string) => copied.push(text) };
    const opened: string[] = [];
    const Layout = { OpenSettings: (id: string) => opened.push(id) };
    const Composer = { Directory: () => projectDir };

    const editors: ReturnType<typeof mockEditor>[] = [];
    const contributions: Record<string, any> = {};
    const disposing = mockSignal();
    const ctx = {
      id: "opencode-oceanus",
      CreateSignal: () => mockSignal(),
      CreateEditor: (initial = "") => {
        const editor = mockEditor(initial);
        editors.push(editor);
        return editor;
      },
      BindHotState() {},
      GetService(name: string) {
        return { Server, Sessions, System, Layout, Composer }[name];
      },
      AddSettingsPage(spec: any) {
        contributions.page = spec;
      },
      AddCommand(spec: any) {
        contributions.command = spec;
      },
      AddSetting(spec: any) {
        contributions.setting = spec;
      },
      Disposing: disposing,
    };

    const ui = createUi();
    const pluginMock = {
      defineWindow(setup: (context: any) => void) {
        return { setup };
      },
      defineApp(setup: (context: any) => void) {
        return { setup };
      },
    };
    const build = await Bun.build({
      entrypoints: ["gui/init.ts"],
      format: "cjs",
      target: "node",
      external: ["@opencode/plugin", "@opencode/ui"],
    });
    expect(build.success).toBe(true);
    const code = await build.outputs[0].text();
    const moduleObj = { exports: {} as any };
    const pending: Promise<unknown>[] = [];
    const taskMock = {
      spawn(callback: () => unknown) {
        const promise = Promise.resolve().then(callback);
        pending.push(promise);
        return { cancel() {} };
      },
      defer(callback: () => unknown) {
        return this.spawn(callback);
      },
      delay() {
        return { cancel() {} };
      },
      cancel() {},
      wait: () => Promise.resolve(0),
    };
    const requireMock = (id: string) => {
      if (id === "@opencode/plugin") return { __esModule: true, default: pluginMock };
      if (id === "@opencode/ui") return { __esModule: true, default: ui };
      throw new Error(`未预期的模块：${id}`);
    };
    const runner = new Function("require", "module", "exports", "task", "console", code);
    runner(requireMock, moduleObj, moduleObj.exports, taskMock, console);
    const windowPlugin = moduleObj.exports.default ?? moduleObj.exports;
    const plug = windowPlugin.setup ?? windowPlugin;
    // defineWindow 返回的对象携带 setup 回调。
    const handle = plug(ctx);
    void handle;

    const page = contributions.page;
    expect(page.id).toBe("oceanus");
    expect(contributions.command.title).toContain("Oceanus");
    contributions.command.run();
    expect(opened).toEqual(["oceanus"]);
    const settingButton = contributions.setting.render({
      Memo: (_key: string, _v: string, cb: () => MockNode) => cb(),
    }) as MockNode;
    findNode(settingButton, (node) => node.props?.key === "oceanus-open-settings").props.onPress();
    expect(opened).toEqual(["oceanus", "oceanus"]);

    const memo = new Map<string, { version: string; node: MockNode }>();
    const view = {
      Memo: (key: string, version: string, build: () => MockNode) => {
        const cached = memo.get(key);
        if (cached?.version === version) return cached.node;
        const node = build();
        memo.set(key, { version, node });
        return node;
      },
      Handler: (callback: any) => callback,
    };
    const flush = async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.resolve();
    };
    const render = () => page.render(view) as MockNode;

    // 初次渲染触发配置加载。
    render();
    await flush();
    expect(rpcCalls.some((call) => call.method === "snapshot" && call.options.directory === projectDir)).toBe(true);
    let tree = render();
    let text = allText(tree);
    expect(text).toContain("用户默认");
    expect(text).toContain("当前项目");
    // 焦点、选区或输入法状态变化也必须使缓存失效，且不依赖 Changed 信号。
    for (const editor of editors) {
      const previous = tree;
      editor.simulateSelectionOrFocusChange();
      tree = render();
      expect(tree === previous).toBe(false);
      expect(render()).toBe(tree);
    }
    expect(text).toContain("最终生效配置");
    expect(text).toContain("预设：fast");
    expect(allNodes(tree).some((node) => node.props?.key === "preset-card")).toBe(true);
    // 顶部工具条提供“重新读取配置”按钮，并触发新的 snapshot 读取。
    const snapshotCallsBeforeReload = rpcCalls.filter((call) => call.method === "snapshot").length;
    const reloadButton = byKey(tree, "oceanus-reload");
    expect(reloadButton.props.text).toBe("重新读取配置");
    expect(reloadButton.props.disabled).toBe(false);
    reloadButton.props.onPress();
    await flush();
    tree = render();
    expect(rpcCalls.filter((call) => call.method === "snapshot").length).toBe(snapshotCallsBeforeReload + 1);
    // 预设 Agent 卡片展示用户预设 oracle 的模型。
    expect(allText(byKey(tree, "agent-oracle"))).toContain("example/user");

    // 切换到当前项目作用域，再切到独立覆盖页。
    byKey(tree, "scope-project").props.onPress();
    tree = render();
    expect(allText(tree)).toContain("编辑 " + projectFile);

    // 切到独立覆盖，新增 oceanus 覆盖并设置模型/思考级别/提示词。
    byKey(tree, "oceanus-view-tabs").props.onChange({ value: "overrides" });
    tree = render();
    expect(byKey(tree, "override-toolbar")).toBeDefined();
    byKey(tree, "override-selector").props.onChange({ value: "oceanus" });
    tree = render();
    byKey(tree, "override-add").props.onPress();
    await flush();
    tree = render();
    expect(byKey(tree, "oceanus-model")).toBeDefined();
    // 模型目录加载后，选择 example/test，再选择 high。
    const modelField = byKey(tree, "oceanus-model");
    modelField.props.editor.SetText("example/test");
    tree = render();
    const variantSelect = byKey(tree, "oceanus-variant");
    expect(variantSelect.props.options.map((item: any) => item.value)).toEqual(["", "low", "high"]);
    variantSelect.props.onChange({ value: "high" });
    tree = render();

    // 切换提示词页签，等待运行时提示词读取，然后编辑覆盖。
    byKey(tree, "oceanus-tabs").props.onChange({ value: "prompt" });
    await flush();
    tree = render();
    const promptEditor = byKey(tree, "oceanus-prompt").props.editor;
    expect(promptEditor.Text()).toBe("OCEANUS RUNTIME PROMPT");
    byKey(tree, "oceanus-copy-prompt").props.onPress();
    expect(copied).toEqual(["OCEANUS RUNTIME PROMPT"]);
    promptEditor.SetText("CUSTOM OCEANUS PROMPT");
    tree = render();
    expect(allText(byKey(tree, "oceanus-prompt-pane"))).toContain("本层覆盖（完整替换）");

    // 预览并确认保存。
    byKey(tree, "oceanus-preview").props.onPress();
    await flush();
    tree = render();
    const previewText = allText(byKey(tree, "preview-card"));
    expect(previewText).toContain("example/test");
    expect(previewText).toContain("high");
    expect(previewText).toContain("CUSTOM OCEANUS PROMPT");
    expect(previewText).toContain("新增覆盖");
    expect(readFileSync(projectFile, "utf8")).not.toContain("oceanus");
    byKey(tree, "preview-confirm").props.onPress();
    await flush();
    tree = render();
    expect(allText(tree)).toContain("已保存");
    const savedProject = readFileSync(projectFile, "utf8");
    expect(savedProject).toContain("// 保留项目注释");
    const savedConfig = decode(savedProject);
    expect(savedConfig.agents?.fixer).toEqual({ model: "example/project" });
    expect(savedConfig.agents?.oceanus).toEqual({
      model: "example/test",
      variant: "high",
      prompt: "CUSTOM OCEANUS PROMPT",
    });
    expect(allText(byKey(tree, "effective-overview"))).toContain("项目覆盖");

    // 切到用户默认作用域，编辑工作流：关闭 SDD、移除 Review、添加并前移自定义阶段。
    byKey(tree, "scope-user").props.onPress();
    tree = render();
    byKey(tree, "oceanus-view-tabs").props.onChange({ value: "workflow" });
    tree = render();
    const workflowCard = byKey(tree, "workflow-card");
    expect(allNodes(workflowCard).filter((node) => node.props?.key?.startsWith?.("stage-") && node.type === "frame")).toHaveLength(6);
    byKey(tree, "wf-policy-sdd").props.onChange({ value: "off" });
    tree = render();
    byKey(tree, "stage-review-remove").props.onPress();
    tree = render();
    expect(allNodes(byKey(tree, "workflow-card")).some((node) => node.props?.key === "stage-review")).toBe(false);
    const beforeEditorChange = tree;
    byKey(tree, "custom-stage-id").props.editor.SetText("security-review");
    tree = render();
    expect(tree).not.toBe(beforeEditorChange);
    byKey(tree, "custom-stage-name").props.editor.SetText("安全评审");
    byKey(tree, "custom-stage-description").props.editor.SetText("检查权限边界");
    byKey(tree, "custom-stage-instructions").props.editor.SetText("输出威胁模型与缓解措施。");
    byKey(tree, "custom-stage-output").props.editor.SetText("security_review_report");
    byKey(tree, "custom-stage-submit").props.onPress();
    tree = render();
    for (let i = 0; i < 3; i += 1) {
      byKey(tree, "stage-security-review-up").props.onPress();
      tree = render();
    }
    const stageOrder = allNodes(byKey(tree, "workflow-card"))
      .filter((node) => node.type === "frame" && node.props?.key?.startsWith?.("stage-") && node.props.key !== "custom-stage-form")
      .map((node) => node.props.key.replace(/^stage-/, ""));
    expect(stageOrder).toEqual(["intake", "discuss", "security-review", "plan", "execute", "finish"]);

    byKey(tree, "oceanus-preview").props.onPress();
    await flush();
    tree = render();
    const workflowPreview = allText(byKey(tree, "preview-card"));
    expect(workflowPreview).toContain("阶段顺序：之前 Intake → Discuss → Plan → Execute → Review → Finish");
    expect(workflowPreview).toContain("安全评审");
    expect(workflowPreview).toContain("移除阶段：Review");
    expect(workflowPreview).toContain("已移除 Review 阶段");
    expect(workflowPreview).toContain("SDD：每次询问 → 关闭");
    byKey(tree, "preview-confirm").props.onPress();
    await flush();
    tree = render();
    const savedUser = readFileSync(userFile, "utf8");
    expect(savedUser).toContain("// 保留用户注释");
    expect(decode(savedUser).workflow).toEqual({
      features: { sdd: "off" },
      stages: [
        "intake",
        "discuss",
        {
          id: "security-review",
          name: "安全评审",
          description: "检查权限边界",
          instructions: "输出威胁模型与缓解措施。",
          output: "security_review_report",
        },
        "plan",
        "execute",
        "finish",
      ],
    });
    const effectiveText = allText(byKey(tree, "effective-overview"));
    expect(effectiveText).toContain("SDD：关闭");
    expect(effectiveText).toContain("Review 循环：关闭（无 Review 阶段）");
    expect(effectiveText).toContain("安全评审");

    // 重新渲染后用户默认作用域显示已保存的 workflow 配置。
    tree = render();
    expect(allText(byKey(tree, "workflow-card"))).toContain("本层已配置");
    expect(allNodes(byKey(tree, "workflow-card")).some((node) => node.props?.key === "stage-security-review")).toBe(true);

    // 预设页：新建预设、配置 oceanus 模型变体、设为当前预设并保存。
    byKey(tree, "oceanus-view-tabs").props.onChange({ value: "presets" });
    tree = render();
    byKey(tree, "preset-selector").props.onChange({ value: "__new__" });
    tree = render();
    byKey(tree, "new-preset-name").props.editor.SetText("轻量");
    tree = render();
    if (!allNodes(tree).some((node) => node.props?.key === "oceanus-model")) {
      if (allNodes(tree).some((node) => node.props?.key === "oceanus-tabs")) {
        byKey(tree, "oceanus-tabs").props.onChange({ value: "model" });
      } else {
        byKey(tree, "oceanus-header").props.onPress();
      }
      await flush();
      tree = render();
    }
    byKey(tree, "oceanus-model").props.editor.SetText("example/other");
    await flush();
    tree = render();
    byKey(tree, "oceanus-variant").props.onChange({ value: "none" });
    tree = render();
    byKey(tree, "preset-activate").props.onPress();
    tree = render();
    byKey(tree, "oceanus-preview").props.onPress();
    await flush();
    tree = render();
    const createPreview = allText(byKey(tree, "preview-card"));
    expect(createPreview).toContain("新建预设：轻量");
    expect(createPreview).toContain("本层预设：fast → 轻量");
    byKey(tree, "preview-confirm").props.onPress();
    await flush();
    tree = render();
    const savedUserWithPreset = readFileSync(userFile, "utf8");
    expect(savedUserWithPreset).toContain("// 保留用户注释");
    const configWithPreset = decode(savedUserWithPreset);
    expect(configWithPreset.preset).toBe("轻量");
    expect(configWithPreset.presets?.轻量?.oceanus).toEqual({ model: "example/other", variant: "none" });
    expect(configWithPreset.presets?.fast).toEqual({ oracle: { model: "example/user" } });
    expect(configWithPreset.workflow?.features?.sdd).toBe("off");

    // 删除当前预设与预设选择，用户文件中的其它预设与 workflow 保留。
    byKey(tree, "preset-delete").props.onPress();
    tree = render();
    expect(allText(byKey(tree, "preset-card"))).toContain("待删除：轻量");
    byKey(tree, "oceanus-preview").props.onPress();
    await flush();
    tree = render();
    expect(allText(byKey(tree, "preview-card"))).toContain("确认删除用户默认配置中的预设“轻量”");
    expect(allText(byKey(tree, "preview-card"))).toContain("本层当前预设选择也将清除");
    byKey(tree, "preview-confirm").props.onPress();
    await flush();
    tree = render();
    const configAfterDelete = decode(readFileSync(userFile, "utf8"));
    expect(configAfterDelete.preset).toBeUndefined();
    expect(configAfterDelete.presets?.轻量).toBeUndefined();
    expect(configAfterDelete.presets?.fast).toEqual({ oracle: { model: "example/user" } });
    expect(configAfterDelete.workflow?.stages).toHaveLength(6);
  });
});
