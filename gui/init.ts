import plugin from "@opencode/plugin";
import ui from "@opencode/ui";
import {
  builtinWorkflowStages,
  configuredPrompt,
  customStageIdValid,
  itemModel,
  localAgent,
  mergeWorkflowConfigs,
  normalizeWorkflow,
  policyLabels,
  presetNames,
  resolve,
  roles,
  selected,
  stageName,
  stageSummary,
  workflowFeatures,
  workflowPolicies,
  workflowPayload,
  type Change,
  type Edit,
  type Field,
  type Files,
  type RoleName,
  type Scope,
  type WorkflowCustomStage,
  type WorkflowDraft,
  type WorkflowPolicy,
} from "./config";

const RPC_ID = "opencode-oceanus";

type ViewMode = "presets" | "overrides" | "workflow";
type AgentTab = "model" | "prompt";
type MessageTone = "" | "ok" | "warn" | "error";
type ModelEntry = { id: string; name?: string; variants: string[] };

type PreviewState = {
  edit: Edit;
  beforeFiles: Files;
  afterFiles: Files;
  error: string;
};

type DraftState = {
  files: Files;
  changes: Change[];
  target?: string;
  create?: boolean;
  remove?: boolean;
  removeAgents?: string[];
  active?: string | null;
  workflowDraft?: WorkflowDraft;
};

type PageState = {
  directory: string | null;
  started: boolean;
  loading: boolean;
  loaded: boolean;
  busy: boolean;
  error: string;
  message: string;
  messageTone: MessageTone;
  scope: Scope;
  view: ViewMode;
  draft: DraftState | null;
  preview: PreviewState | null;
  models: ModelEntry[] | null;
  modelsLoading: boolean;
  modelsError: string;
  modelsAttempted: boolean;
  catalogToken: number;
  prompts: Record<string, string> | null;
  promptsLoading: boolean;
  promptsError: string;
  promptsAttempted: boolean;
  promptsToken: number;
  expandedAgent: string | null;
  agentTab: AgentTab;
  orchOpen: boolean;
  runtimeOpen: boolean;
  effectiveOpen: boolean;
  customEditId: string | null;
  addBuiltinChoice: string;
  overrideChoice: string;
  pendingOverrideAgents: Set<string>;
  requestToken: number;
};

type RpcSnapshot = {
  directory?: string;
  ok: boolean;
  error?: string;
  files?: Files;
};

type RpcCatalog = {
  ok: boolean;
  error?: string;
  models?: ModelEntry[];
};

type RpcPrompts = {
  ok: boolean;
  error?: string;
  prompts?: Record<string, string>;
};

const ROLE_ENTRIES = (Object.keys(roles) as RoleName[]).map((name) => [name, roles[name]] as const);

const TEXT = Object.freeze({ size: 13, lineHeight: 20, color: "text-base", wrap: true } as const);
const MUTED = Object.freeze({ size: 12, lineHeight: 18, color: "text-weak", wrap: true } as const);
const HINT = Object.freeze({ size: 11, lineHeight: 16, color: "text-weaker", wrap: true } as const);
const SECTION_TITLE = Object.freeze({
  size: 11,
  lineHeight: 16,
  weight: "semibold",
  color: "text-weak",
  wrap: false,
} as const);
const STRONG = Object.freeze({ size: 13, lineHeight: 18, weight: "semibold", color: "text-strong", wrap: true } as const);
const STRONG_SM = Object.freeze({
  size: 12,
  lineHeight: 18,
  weight: "semibold",
  color: "text-strong",
  wrap: true,
} as const);
const MONO = Object.freeze({
  size: 11,
  lineHeight: 16,
  color: "text-weak",
  mono: true,
  wrap: false,
  truncate: true,
} as const);
const CARD = Object.freeze({
  w: "full",
  gap: 12,
  pad: 16,
  fill: "surface-1",
  border: "border-weak",
  borderWidth: 1,
  radius: 8,
} as const);
const SUB_CARD = Object.freeze({
  w: "full",
  gap: 8,
  pad: 12,
  fill: "surface-2",
  border: "border-weak",
  borderWidth: 1,
  radius: 6,
} as const);

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

function snapshotPayload(files: Files) {
  return {
    user: { path: files.user.path, text: files.user.text },
    project: { path: files.project.path, text: files.project.text },
  };
}

function scopeLabel(scope: Scope) {
  return scope === "user" ? "用户默认" : "当前项目";
}

function toneColor(tone: MessageTone): "status-danger" | "status-warning" | "status-success" | "text-weak" {
  if (tone === "error") return "status-danger";
  if (tone === "warn") return "status-warning";
  if (tone === "ok") return "status-success";
  return "text-weak";
}

function badgeVariantForEffective(effective: { model?: string; array?: boolean }, inOverride: boolean, local?: unknown) {
  if (inOverride) return "warning" as const;
  return effective.array ? "warning" : "neutral";
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const Composer = ctx.GetService("Composer");
  const System = ctx.GetService("System");
  const Layout = ctx.GetService("Layout");

  // 固定顺序创建编辑器句柄：宿主按序号在热重载后复用同一个字段。
  const presetNameEditor = ctx.CreateEditor("");
  const agentModelEditor = ctx.CreateEditor("");
  const agentPromptEditor = ctx.CreateEditor("");
  const agentOrchEditor = ctx.CreateEditor("");
  const customIdEditor = ctx.CreateEditor("");
  const customNameEditor = ctx.CreateEditor("");
  const customDescEditor = ctx.CreateEditor("");
  const customInstrEditor = ctx.CreateEditor("");
  const customOutputEditor = ctx.CreateEditor("");

  const changed = ctx.CreateSignal();
  const states = new Map<string, PageState>();
  let activeDirectory: string | null = null;
  let activeState: PageState | null = null;
  let settingsRendered = false;
  let disposed = false;
  let syncingEditor = 0;

  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  function redraw() {
    if (!disposed) changed.Fire();
  }

  function setEditor(editor: Editor, text: string) {
    if (editor.Text() === text) return;
    syncingEditor += 1;
    try {
      editor.SetText(text);
    } finally {
      syncingEditor -= 1;
    }
  }

  function setMessage(st: PageState, text = "", tone: MessageTone = "") {
    st.message = text;
    st.messageTone = tone;
  }

  function createState(directory: string | null): PageState {
    return {
      directory,
      started: false,
      loading: false,
      loaded: false,
      busy: false,
      error: "",
      message: "",
      messageTone: "",
      scope: "user",
      view: "presets",
      draft: null,
      preview: null,
      models: null,
      modelsLoading: false,
      modelsError: "",
      modelsAttempted: false,
      catalogToken: 0,
      prompts: null,
      promptsLoading: false,
      promptsError: "",
      promptsAttempted: false,
      promptsToken: 0,
      expandedAgent: null,
      agentTab: "model",
      orchOpen: false,
      runtimeOpen: false,
      effectiveOpen: false,
      customEditId: null,
      addBuiltinChoice: "",
      overrideChoice: "",
      pendingOverrideAgents: new Set(),
      requestToken: 0,
    };
  }

  function getState(directory: string | null): PageState {
    const key = directory ?? "";
    let state = states.get(key);
    if (!state) {
      state = createState(directory);
      states.set(key, state);
    }
    return state;
  }

  function routedDirectory(): string | null {
    try {
      const routed = Sessions.Routed();
      if (routed && typeof routed.directory === "string" && routed.directory.length > 0) {
        return routed.directory;
      }
    } catch {
      // 忽略服务不可用。
    }
    try {
      const directory = Composer.Directory();
      if (typeof directory === "string" && directory.length > 0) return directory;
    } catch {
      // 忽略服务不可用。
    }
    return null;
  }

  function fallbackSessionDirectory(): string | null {
    try {
      const list = Sessions.List();
      if (Array.isArray(list)) {
        for (const session of list) {
          if (session && typeof session.directory === "string" && session.directory.length > 0) {
            return session.directory;
          }
        }
      }
    } catch {
      // 忽略服务不可用。
    }
    return null;
  }

  function transportDirectory(st: PageState): string | null {
    return st.directory ?? fallbackSessionDirectory();
  }

  function switchDirectory(directory: string | null, notify: boolean) {
    activeDirectory = directory;
    const state = getState(directory);
    activeState = state;
    if (!directory) {
      if (state.scope === "project") state.scope = "user";
    }
    clearCustomForm(state);
    syncEditors(state);
    if (notify) redraw();
  }

  async function callRpc<T>(method: string, input: unknown, routeDirectory: string | null): Promise<T> {
    if (disposed) throw new Error("插件已卸载");
    if (typeof Server.IsLive === "function" && !Server.IsLive()) {
      throw new Error("OpenCode 服务未连接");
    }
    if (typeof Server.RpcAsync !== "function") {
      throw new Error("当前 OpenCode Desktop 版本不支持插件 RPC 调用");
    }
    const options: { directory?: string; timeout?: number } = { timeout: 30 };
    if (routeDirectory) options.directory = routeDirectory;
    const response = await Server.RpcAsync(RPC_ID, method, input, options);
    if (!response || !response.ok) {
      const raw = response?.json;
      let detail = "";
      if (raw && typeof raw === "object") {
        if (typeof (raw as { message?: unknown }).message === "string") {
          detail = (raw as { message: string }).message;
        } else if (typeof (raw as { error?: unknown }).error === "string") {
          detail = (raw as { error: string }).error;
        }
      }
      let message = detail || response?.error || `HTTP ${response?.status ?? 0}`;
      if (/rpc\.unavailable|RPC is unavailable/i.test(message)) {
        message =
          "未能连接 opencode-oceanus 服务端 RPC。请确认已安装并启用新版 opencode-oceanus 服务端插件，并在 OpenCode / Desktop 中重载插件。";
      }
      throw new Error(message);
    }
    const raw = response.json;
    let payload: unknown = raw;
    if (raw && typeof raw === "object") {
      if (Object.prototype.hasOwnProperty.call(raw, "output")) {
        payload = (raw as { output: unknown }).output;
      } else if (
        (raw as { data?: unknown }).data &&
        typeof (raw as { data?: unknown }).data === "object" &&
        Object.prototype.hasOwnProperty.call((raw as { data: object }).data, "output")
      ) {
        payload = ((raw as { data: { output: unknown } }).data).output;
      }
    }
    if (!payload || typeof payload !== "object") throw new Error("服务返回格式错误");
    const envelope = payload as { ok?: unknown; error?: unknown };
    if (envelope.ok === false) {
      throw new Error(typeof envelope.error === "string" && envelope.error ? envelope.error : "服务返回失败");
    }
    return payload as T;
  }

  function currentEdit(st: PageState): Edit {
    const draft = st.draft!;
    const edit: Edit = { scope: st.scope, changes: draft.changes };
    if (draft.target !== undefined) edit.target = draft.target;
    if (draft.create) edit.create = true;
    if (draft.remove) edit.remove = true;
    if (draft.removeAgents && draft.removeAgents.length > 0) edit.removeAgents = [...draft.removeAgents];
    if (draft.active !== undefined) edit.active = draft.active;
    return edit;
  }

  function currentWorkflowEdit(st: PageState): Edit | null {
    const draft = st.draft;
    if (!draft || !draft.workflowDraft) return null;
    const payload = workflowPayload(draft.files, st.scope, draft.workflowDraft);
    if (payload === undefined) return null;
    return { scope: st.scope, changes: [], workflow: payload };
  }

  function editForPreview(st: PageState): Edit | null {
    return st.view === "workflow" ? currentWorkflowEdit(st) : currentEdit(st);
  }

  function clearCustomForm(st: PageState) {
    st.customEditId = null;
    setEditor(customIdEditor, "");
    setEditor(customNameEditor, "");
    setEditor(customDescEditor, "");
    setEditor(customInstrEditor, "");
    setEditor(customOutputEditor, "");
  }

  function resetDraft(st: PageState, files: Files, view: ViewMode = st.view) {
    st.view = view;
    const draft: DraftState = { files, changes: [] };
    if (!st.directory) st.scope = "user";
    if (view === "presets") {
      const names = presetNames(files, st.scope);
      const active = selected(files, st.scope);
      draft.target = active && names.includes(active) ? active : names[0];
    } else if (view === "workflow") {
      draft.workflowDraft = normalizeWorkflow(files[st.scope].config.workflow);
    }
    st.draft = draft;
    st.preview = null;
    st.pendingOverrideAgents.clear();
    st.addBuiltinChoice = "";
    st.overrideChoice = "";
    clearCustomForm(st);
  }

  function countChanges(st: PageState): number {
    const draft = st.draft;
    if (!draft) return 0;
    let total =
      draft.changes.length +
      (draft.create ? 1 : 0) +
      (draft.remove ? 1 : 0) +
      (draft.active !== undefined ? 1 : 0) +
      (draft.removeAgents?.length ?? 0);
    if (st.view === "workflow" && draft.workflowDraft) {
      if (workflowPayload(draft.files, st.scope, draft.workflowDraft) !== undefined) total += 1;
    }
    return total;
  }

  function baseRuntimePrompt(st: PageState, agent: string): string | undefined {
    const runtime = st.prompts?.[agent];
    if (runtime === undefined || !st.draft?.files) return undefined;
    const effectiveOrch = configuredPrompt(st.draft.files, agent, "orchestratorPrompt", currentEdit(st));
    if (effectiveOrch.value && runtime.endsWith(`\n\n${effectiveOrch.value}`)) {
      return runtime.slice(0, -(effectiveOrch.value.length + 2));
    }
    return runtime;
  }

  function modelEditorValue(st: PageState, agent: string): string {
    const draft = st.draft!;
    const change = draft.changes.find((item) => item.agent === agent && item.field === "model");
    if (change) return change.value ?? "";
    const local = localAgent(draft.files, currentEdit(st), agent);
    const raw = local?.model;
    if (typeof raw === "string") return raw;
    if (Array.isArray(raw)) return itemModel(raw);
    return "";
  }

  function promptEditorValue(st: PageState, agent: string): string {
    const draft = st.draft!;
    const change = draft.changes.find((item) => item.agent === agent && item.field === "prompt");
    if (change) return change.value ?? "";
    const local = localAgent(draft.files, currentEdit(st), agent);
    if (local?.prompt !== undefined) return local.prompt;
    return baseRuntimePrompt(st, agent) ?? "";
  }

  function orchEditorValue(st: PageState, agent: string): string {
    const draft = st.draft!;
    const change = draft.changes.find((item) => item.agent === agent && item.field === "orchestratorPrompt");
    if (change) return change.value ?? "";
    const local = localAgent(draft.files, currentEdit(st), agent);
    return local?.orchestratorPrompt ?? "";
  }

  function syncEditors(st: PageState) {
    if (!st.draft?.files) {
      setEditor(presetNameEditor, "");
      setEditor(agentModelEditor, "");
      setEditor(agentPromptEditor, "");
      setEditor(agentOrchEditor, "");
      return;
    }
    setEditor(presetNameEditor, st.view === "presets" && st.draft.create ? (st.draft.target ?? "") : "");
    if (st.view === "workflow") return;
    const agent = st.expandedAgent;
    if (!agent || !Object.hasOwn(roles, agent)) {
      setEditor(agentModelEditor, "");
      setEditor(agentPromptEditor, "");
      setEditor(agentOrchEditor, "");
      return;
    }
    setEditor(agentModelEditor, modelEditorValue(st, agent));
    setEditor(agentPromptEditor, promptEditorValue(st, agent));
    setEditor(agentOrchEditor, orchEditorValue(st, agent));
  }

  function setDraftField(st: PageState, agent: string, field: Field, value?: string) {
    const draft = st.draft;
    if (!draft) return;
    const local = localAgent(draft.files, currentEdit(st), agent);
    const original =
      field === "model"
        ? local?.model
        : field === "variant"
          ? local?.variant
          : field === "prompt"
            ? local?.prompt
            : local?.orchestratorPrompt;
    const index = draft.changes.findIndex((item) => item.agent === agent && item.field === field);
    if (index >= 0) draft.changes.splice(index, 1);
    if (value !== original) {
      draft.changes.push(value === undefined ? { agent, field } : { agent, field, value });
    }
    st.preview = null;
    setMessage(st);
  }

  function effectiveModelId(st: PageState, agent: string): string {
    const draft = st.draft!;
    const change = draft.changes.find((item) => item.agent === agent && item.field === "model");
    if (change) return (change.value ?? "").split("#")[0];
    const local = localAgent(draft.files, currentEdit(st), agent);
    const raw = local?.model;
    if (raw !== undefined) {
      const first = Array.isArray(raw) ? raw[0] : raw;
      const value = typeof first === "string" ? first : (first?.id ?? "");
      return value.split("#")[0];
    }
    return resolve(draft.files, agent, currentEdit(st)).model.split("#")[0];
  }

  function currentVariantValue(st: PageState, agent: string): string {
    const draft = st.draft!;
    const change = draft.changes.find((item) => item.agent === agent && item.field === "variant");
    if (change) return change.value ?? "";
    const local = localAgent(draft.files, currentEdit(st), agent);
    return local?.variant ?? "";
  }

  function catalogEntry(st: PageState, modelId: string): ModelEntry | undefined {
    if (!modelId || !st.models) return undefined;
    return st.models.find((item) => item.id === modelId);
  }

  function variantOptions(st: PageState, agent: string): Array<{ value: string; label: string }> {
    const modelId = effectiveModelId(st, agent);
    const current = currentVariantValue(st, agent);
    const entry = catalogEntry(st, modelId);
    const options: Array<{ value: string; label: string }> = [{ value: "", label: "继承" }];
    if (entry) {
      for (const variant of entry.variants) options.push({ value: variant, label: variant });
    }
    if (current && !(entry?.variants ?? []).includes(current)) {
      const label = entry ? `${current}（当前模型未列出）` : `${current}（当前配置）`;
      options.push({ value: current, label });
    }
    return options;
  }

  function variantStatus(st: PageState, agent: string): { text: string; tone: MessageTone } {
    const modelId = effectiveModelId(st, agent);
    const current = currentVariantValue(st, agent);
    if (st.modelsLoading) return { text: "正在读取当前 OpenCode 模型目录…", tone: "" };
    if (!modelId) return { text: "先设置模型或继承模型后，会加载该模型可用的思考级别。", tone: "" };
    if (st.modelsError && !st.models)
      return { text: `无法读取模型思考级别：${st.modelsError}`, tone: "error" };
    const entry = catalogEntry(st, modelId);
    if (!entry) {
      if (!st.models) return { text: "模型目录尚未读取，点击“刷新模型”重试。", tone: "" };
      return { text: "当前模型列表中没有找到该模型，请检查模型 ID，或点击“刷新模型”。", tone: "warn" };
    }
    if (entry.variants.length === 0) return { text: "当前模型未声明可切换的思考级别，保持继承即可。", tone: "" };
    if (current && !entry.variants.includes(current)) {
      return { text: `当前配置的“${current}”不在该模型的实时变体中，请重新选择。`, tone: "warn" };
    }
    return { text: `已从 OpenCode 加载 ${entry.variants.length} 个思考级别。`, tone: "" };
  }

  function promptMeta(st: PageState, agent: string) {
    const draft = st.draft!;
    const edit = currentEdit(st);
    const local = localAgent(draft.files, edit, agent);
    const promptChange = draft.changes.find((item) => item.agent === agent && item.field === "prompt");
    const orchChange = draft.changes.find((item) => item.agent === agent && item.field === "orchestratorPrompt");
    const runtime = st.prompts?.[agent];
    const base = baseRuntimePrompt(st, agent);
    const inheritedPrompt = configuredPrompt(draft.files, agent, "prompt", edit, false);
    const inheritedOrch = configuredPrompt(draft.files, agent, "orchestratorPrompt", edit);
    const clearingSavedPrompt =
      promptChange && promptChange.value === undefined && local?.prompt !== undefined;
    let promptSource: string;
    if (promptChange) {
      promptSource =
        promptChange.value === undefined
          ? clearingSavedPrompt
            ? inheritedPrompt.value
              ? `将继承${inheritedPrompt.source}覆盖`
              : "已标记恢复默认（重新加载后生效）"
            : "将恢复默认/继承"
          : "本层覆盖（完整替换）";
    } else if (local?.prompt !== undefined) {
      promptSource = "本层覆盖（完整替换）";
    } else if (base !== undefined) {
      promptSource = inheritedPrompt.value ? `继承${inheritedPrompt.source}（运行时）` : "当前运行时（未保存为覆盖）";
    } else {
      promptSource = "继承默认";
    }
    let status = "打开“提示词”标签读取当前运行时提示词。";
    let statusTone: MessageTone = "";
    if (st.promptsLoading && st.prompts === null) {
      status = "正在读取当前运行时提示词…";
    } else if (st.promptsError && st.prompts === null) {
      status = `无法读取运行时提示词：${st.promptsError}`;
      statusTone = "error";
    } else if (st.promptsError) {
      status = `刷新失败：${st.promptsError}`;
      statusTone = "warn";
    } else if (st.prompts && runtime === undefined) {
      status = "当前 OpenCode 列表中没有找到此 Agent。";
      statusTone = "warn";
    } else if (runtime !== undefined) {
      status = `当前运行时提示词：${runtime.length} 字符`;
    }
    const resetDisabled =
      local?.prompt === undefined &&
      local?.orchestratorPrompt === undefined &&
      !promptChange &&
      !orchChange;
    const orchNote = `当前继承值：${inheritedOrch.value ? `${inheritedOrch.source} · ${inheritedOrch.value.length} 字符` : "未配置"}；保存后追加在系统提示词后。`;
    const orchPlaceholder = inheritedOrch.value
      ? `继承 · ${inheritedOrch.value.slice(0, 60)}${inheritedOrch.value.length > 60 ? "…" : ""}`
      : "留空继承；注册时追加在系统提示词后";
    return {
      runtime,
      promptSource,
      status,
      statusTone,
      resetDisabled,
      orchNote,
      orchPlaceholder,
    };
  }

  function ensureLoaded(st: PageState) {
    if (st.started) return;
    st.started = true;
    st.loading = true;
    st.busy = true;
    st.message = "正在读取配置…";
    st.messageTone = "";
    task.spawn(async () => {
      await loadSnapshot(st);
    });
  }

  async function loadSnapshot(st: PageState) {
    const token = ++st.requestToken;
    st.loading = true;
    st.busy = true;
    st.error = "";
    st.preview = null;
    st.message = "正在读取配置…";
    st.messageTone = "";
    if (settingsRendered) redraw();
    try {
      const result = await callRpc<RpcSnapshot>(
        "snapshot",
        { directory: st.directory ?? "" },
        transportDirectory(st),
      );
      if (st.requestToken !== token) return;
      if (!result.files) throw new Error("服务未返回配置");
      if (!st.directory) st.scope = "user";
      resetDraft(st, result.files, st.view);
      st.loaded = true;
      st.error = "";
      st.loading = false;
      st.busy = false;
      setMessage(st);
      if (st.expandedAgent && !Object.hasOwn(roles, st.expandedAgent)) st.expandedAgent = null;
      syncEditors(st);
      if (st.expandedAgent) {
        if (st.agentTab === "model") ensureCatalog(st);
        else ensurePrompts(st);
      }
    } catch (error) {
      if (st.requestToken !== token) return;
      st.loading = false;
      st.busy = false;
      const message = messageOf(error);
      if (st.draft?.files) {
        st.message = message;
        st.messageTone = "error";
      } else {
        st.error = message;
        st.message = "";
      }
    }
    redraw();
  }

  function ensureCatalog(st: PageState) {
    if (st.models || st.modelsLoading || st.modelsAttempted) return;
    void loadCatalog(st, false);
  }

  async function loadCatalog(st: PageState, fresh: boolean) {
    const token = ++st.catalogToken;
    st.modelsAttempted = true;
    if (fresh) st.models = null;
    st.modelsLoading = true;
    st.modelsError = "";
    redraw();
    try {
      const result = await callRpc<RpcCatalog>(
        "catalog",
        { directory: st.directory ?? "" },
        transportDirectory(st),
      );
      if (st.catalogToken !== token) return;
      st.models = result.models ?? [];
      st.modelsError = "";
    } catch (error) {
      if (st.catalogToken !== token) return;
      st.models = null;
      st.modelsError = messageOf(error);
    } finally {
      if (st.catalogToken === token) {
        st.modelsLoading = false;
        redraw();
      }
    }
  }

  function ensurePrompts(st: PageState) {
    if (st.prompts || st.promptsLoading || st.promptsAttempted) return;
    void loadPrompts(st, false);
  }

  async function loadPrompts(st: PageState, fresh: boolean) {
    const token = ++st.promptsToken;
    st.promptsAttempted = true;
    st.promptsLoading = true;
    st.promptsError = "";
    redraw();
    try {
      const result = await callRpc<RpcPrompts>(
        "prompts",
        { directory: st.directory ?? "" },
        transportDirectory(st),
      );
      if (st.promptsToken !== token) return;
      st.prompts = result.prompts ?? {};
      st.promptsError = "";
    } catch (error) {
      if (st.promptsToken !== token) return;
      st.promptsError = messageOf(error);
    } finally {
      if (st.promptsToken === token) {
        st.promptsLoading = false;
        if (activeState === st) syncEditors(st);
        redraw();
      }
    }
  }

  async function refreshAll(st: PageState) {
    if (st.busy) return;
    st.catalogToken += 1;
    st.models = null;
    st.modelsLoading = false;
    st.modelsError = "";
    st.modelsAttempted = false;
    st.promptsToken += 1;
    st.prompts = null;
    st.promptsLoading = false;
    st.promptsError = "";
    st.promptsAttempted = false;
    clearCustomForm(st);
    await loadSnapshot(st);
  }

  function selectActive(st: PageState, value: string | null) {
    const draft = st.draft;
    if (!draft) return;
    const local = draft.files[st.scope].config.preset;
    if (value === draft.active || value === local) draft.active = undefined;
    else draft.active = value;
    st.preview = null;
    setMessage(st);
    redraw();
  }

  function switchView(st: PageState, next: ViewMode) {
    if (st.view === next) return;
    if (countChanges(st) > 0) {
      setMessage(st, "请先预览保存或撤销当前修改，再切换配置类型。", "warn");
      redraw();
      return;
    }
    if (!st.draft?.files) {
      st.view = next;
      redraw();
      return;
    }
    resetDraft(st, st.draft.files, next);
    setMessage(st);
    syncEditors(st);
    redraw();
  }

  function switchScope(st: PageState, next: Scope) {
    if (next === "project" && !st.directory) return;
    if (st.scope === next) return;
    if (countChanges(st) > 0) {
      setMessage(st, "请先预览保存或撤销当前修改，再切换配置范围。", "warn");
      redraw();
      return;
    }
    st.scope = next;
    if (st.draft?.files) resetDraft(st, st.draft.files, st.view);
    setMessage(st);
    syncEditors(st);
    redraw();
  }

  function discardDraft(st: PageState) {
    if (!st.draft?.files || st.busy) return;
    resetDraft(st, st.draft.files, st.view);
    setMessage(st, "已撤销当前草稿修改。", "warn");
    syncEditors(st);
    redraw();
  }

  async function previewDraft(st: PageState) {
    if (!st.draft?.files || st.busy) return;
    if (countChanges(st) === 0) {
      setMessage(st, "没有可保存的修改。", "warn");
      redraw();
      return;
    }
    const edit = editForPreview(st);
    if (!edit) {
      setMessage(st, "没有可保存的修改。", "warn");
      redraw();
      return;
    }
    st.busy = true;
    st.preview = null;
    setMessage(st, "正在生成保存预览…");
    redraw();
    try {
      const result = await callRpc<RpcSnapshot>(
        "apply",
        {
          directory: st.directory ?? "",
          expected: snapshotPayload(st.draft.files),
          edit,
          dryRun: true,
        },
        transportDirectory(st),
      );
      if (!result.files) throw new Error("服务未返回预览结果");
      st.preview = {
        edit,
        beforeFiles: st.draft.files,
        afterFiles: result.files,
        error: "",
      };
      setMessage(st);
    } catch (error) {
      setMessage(st, messageOf(error), "error");
    } finally {
      st.busy = false;
      redraw();
    }
  }

  async function confirmSave(st: PageState) {
    const preview = st.preview;
    if (!preview || !st.draft || st.busy) return;
    const { edit, beforeFiles } = preview;
    const previousDraft = st.draft;
    st.busy = true;
    preview.error = "";
    redraw();
    try {
      const result = await callRpc<RpcSnapshot>(
        "apply",
        {
          directory: st.directory ?? "",
          expected: snapshotPayload(beforeFiles),
          edit,
          dryRun: false,
        },
        transportDirectory(st),
      );
      if (!result.files) throw new Error("服务未返回保存结果");
      const nextFiles = result.files;
      const savedPath = nextFiles[st.scope].path;
      if (st.view === "workflow") {
        resetDraft(st, nextFiles, "workflow");
      } else if (previousDraft.active === null || previousDraft.remove) {
        resetDraft(st, nextFiles, st.view);
      } else {
        st.draft = {
          files: nextFiles,
          changes: [],
          ...(previousDraft.target === undefined ? {} : { target: previousDraft.target }),
        };
        st.preview = null;
        st.pendingOverrideAgents.clear();
      }
      st.busy = false;
      setMessage(st, `已保存：${savedPath}。Oceanus 会通过配置热重载更新 Agent 与阶段 Skills（通常 2 秒内生效）；已有会话的旧提示词建议在新会话中验证。`, "ok");
      clearCustomForm(st);
      syncEditors(st);
    } catch (error) {
      st.busy = false;
      preview.error = messageOf(error);
    }
    redraw();
  }

  // ---- 编辑器事件 ----

  presetNameEditor.Changed.Connect((text) => {
    if (syncingEditor > 0) return;
    const st = activeState;
    if (!st || st.view !== "presets" || !st.draft?.files || !st.draft.create) return;
    if (text === (st.draft.target ?? "")) return;
    const old = st.draft.target;
    const next = text.trim() || undefined;
    st.draft.target = next;
    if (old !== undefined && st.draft.active === old) st.draft.active = next;
    st.preview = null;
    setMessage(st);
    redraw();
  });

  agentModelEditor.Changed.Connect((text) => {
    if (syncingEditor > 0) return;
    const st = activeState;
    if (!st || st.view === "workflow" || !st.draft?.files || !st.expandedAgent) return;
    const agent = st.expandedAgent;
    if (!Object.hasOwn(roles, agent)) return;
    if (text === modelEditorValue(st, agent)) return;
    setDraftField(st, agent, "model", text.trim() || undefined);
    redraw();
  });

  agentPromptEditor.Changed.Connect((text) => {
    if (syncingEditor > 0) return;
    const st = activeState;
    if (!st || st.view === "workflow" || !st.draft?.files || !st.expandedAgent || st.agentTab !== "prompt") {
      return;
    }
    const agent = st.expandedAgent;
    if (!Object.hasOwn(roles, agent)) return;
    if (text === promptEditorValue(st, agent)) return;
    const local = localAgent(st.draft.files, currentEdit(st), agent);
    const base = baseRuntimePrompt(st, agent);
    if (!text.trim()) setDraftField(st, agent, "prompt", undefined);
    else if (local?.prompt === undefined && base !== undefined && text === base) {
      setDraftField(st, agent, "prompt", undefined);
    } else setDraftField(st, agent, "prompt", text);
    redraw();
  });

  agentOrchEditor.Changed.Connect((text) => {
    if (syncingEditor > 0) return;
    const st = activeState;
    if (!st || st.view === "workflow" || !st.draft?.files || !st.expandedAgent || st.agentTab !== "prompt") {
      return;
    }
    const agent = st.expandedAgent;
    if (!Object.hasOwn(roles, agent)) return;
    if (text === orchEditorValue(st, agent)) return;
    setDraftField(st, agent, "orchestratorPrompt", text.trim() ? text : undefined);
    redraw();
  });

  function openAgent(st: PageState, agent: string) {
    if (st.expandedAgent === agent) {
      st.expandedAgent = null;
      syncEditors(st);
      redraw();
      return;
    }
    st.expandedAgent = agent;
    st.agentTab = "model";
    st.orchOpen = false;
    st.runtimeOpen = false;
    ensureLoaded(st);
    ensureCatalog(st);
    syncEditors(st);
    redraw();
  }

  function switchAgentTab(st: PageState, agent: string, tab: AgentTab) {
    st.agentTab = tab;
    if (tab === "prompt") ensurePrompts(st);
    else ensureCatalog(st);
    syncEditors(st);
    redraw();
  }

  function addOverride(st: PageState) {
    if (st.view !== "overrides" || st.busy) return;
    const agent = st.overrideChoice || firstAvailableOverride(st);
    if (!agent || !Object.hasOwn(roles, agent)) return;
    st.pendingOverrideAgents.add(agent);
    st.expandedAgent = agent;
    st.agentTab = "model";
    st.overrideChoice = "";
    st.preview = null;
    setMessage(st, `已添加 ${agent} 的独立覆盖草稿，填写要覆盖的字段后预览保存。`);
    ensureCatalog(st);
    syncEditors(st);
    redraw();
  }

  function removeOverrideDraft(st: PageState, agent: string) {
    const draft = st.draft;
    if (!draft) return;
    const saved = Object.hasOwn(draft.files[st.scope].config.agents ?? {}, agent);
    for (let i = draft.changes.length - 1; i >= 0; i -= 1) {
      if (draft.changes[i].agent === agent) draft.changes.splice(i, 1);
    }
    st.pendingOverrideAgents.delete(agent);
    if (saved) {
      const current = draft.removeAgents ?? [];
      if (!current.includes(agent)) draft.removeAgents = [...current, agent];
      setMessage(st, `已标记删除 ${agent} 的独立覆盖，保存前可取消。`, "warn");
    } else {
      setMessage(st, `已移除 ${agent} 的新增草稿。`, "warn");
    }
    st.expandedAgent = null;
    st.preview = null;
    syncEditors(st);
    redraw();
  }

  function cancelRemoveOverride(st: PageState, agent: string) {
    const draft = st.draft;
    if (!draft) return;
    const rest = (draft.removeAgents ?? []).filter((item) => item !== agent);
    if (rest.length > 0) draft.removeAgents = rest;
    else delete draft.removeAgents;
    st.preview = null;
    setMessage(st);
    redraw();
  }

  function firstAvailableOverride(st: PageState): string {
    const draft = st.draft;
    if (!draft) return "";
    const saved = new Set(Object.keys(draft.files[st.scope].config.agents ?? {}));
    const pendingChanged = new Set(draft.changes.map((item) => item.agent));
    for (const [agent] of ROLE_ENTRIES) {
      if (!saved.has(agent) && !st.pendingOverrideAgents.has(agent) && !pendingChanged.has(agent)) return agent;
    }
    return "";
  }

  function updateWorkflowDraft(st: PageState, next: WorkflowDraft) {
    if (!st.draft || st.view !== "workflow") return;
    st.draft.workflowDraft = next;
    st.preview = null;
    setMessage(st);
    redraw();
  }

  function moveStage(st: PageState, index: number, delta: -1 | 1) {
    const draft = st.draft;
    if (!draft?.workflowDraft) return;
    const target = index + delta;
    if (target < 0 || target >= draft.workflowDraft.stages.length) return;
    const stages = [...draft.workflowDraft.stages];
    const [item] = stages.splice(index, 1);
    stages.splice(target, 0, item);
    updateWorkflowDraft(st, { ...draft.workflowDraft, stages });
  }

  function removeStage(st: PageState, index: number) {
    const draft = st.draft;
    if (!draft?.workflowDraft) return;
    const wf = draft.workflowDraft;
    if (wf.stages.length <= 1) {
      setMessage(st, "工作流至少保留一个阶段。", "warn");
      redraw();
      return;
    }
    const removed = wf.stages[index];
    const removedId = typeof removed === "string" ? removed : removed.id;
    const stages = wf.stages.filter((_, i) => i !== index);
    if (st.customEditId === removedId) clearCustomForm(st);
    setMessage(st, `已移除阶段：${stageName(removed)}`);
    updateWorkflowDraft(st, { ...wf, stages });
  }

  function loadCustomStageIntoForm(st: PageState, stage: WorkflowCustomStage) {
    st.customEditId = stage.id;
    setEditor(customIdEditor, stage.id);
    setEditor(customNameEditor, stage.name);
    setEditor(customDescEditor, stage.description ?? "");
    setEditor(customInstrEditor, stage.instructions);
    setEditor(customOutputEditor, stage.output ?? "");
    redraw();
  }

  function addCustomStage(st: PageState) {
    const draft = st.draft;
    if (!draft?.workflowDraft || st.view !== "workflow") return;
    const wf = draft.workflowDraft;
    const existingIds = new Set(wf.stages.map((stage) => (typeof stage === "string" ? stage : stage.id)));
    const id = customIdEditor.Text().trim();
    const name = customNameEditor.Text().trim();
    const description = customDescEditor.Text().trim();
    const instructions = customInstrEditor.Text().trim();
    const output = customOutputEditor.Text().trim();
    if (!customStageIdValid(id, existingIds)) {
      setMessage(
        st,
        "自定义阶段 id 需以字母开头，仅包含小写字母、数字和连字符（最多 32 字符），且不能与内置/已有阶段重名。",
        "error",
      );
      redraw();
      return;
    }
    if (!name) {
      setMessage(st, "请填写自定义阶段名称。", "error");
      redraw();
      return;
    }
    if (!instructions) {
      setMessage(st, "请填写自定义阶段指令。", "error");
      redraw();
      return;
    }
    const custom: WorkflowCustomStage = {
      id,
      name,
      ...(description ? { description } : {}),
      instructions,
      ...(output ? { output } : {}),
    };
    const stages = [...wf.stages, custom];
    clearCustomForm(st);
    setMessage(st, `已添加自定义阶段：${name}`);
    updateWorkflowDraft(st, { ...wf, stages });
  }

  function saveCustomStageEdit(st: PageState) {
    const draft = st.draft;
    if (!draft?.workflowDraft || st.view !== "workflow" || !st.customEditId) return;
    const wf = draft.workflowDraft;
    const name = customNameEditor.Text().trim();
    const description = customDescEditor.Text().trim();
    const instructions = customInstrEditor.Text().trim();
    const output = customOutputEditor.Text().trim();
    if (!name) {
      setMessage(st, "请填写自定义阶段名称。", "error");
      redraw();
      return;
    }
    if (!instructions) {
      setMessage(st, "请填写自定义阶段指令。", "error");
      redraw();
      return;
    }
    const stages = wf.stages.map((stage) => {
      if (typeof stage === "string" || stage.id !== st.customEditId) return stage;
      return {
        id: stage.id,
        name,
        ...(description ? { description } : {}),
        instructions,
        ...(output ? { output } : {}),
      };
    });
    const editedName = name;
    clearCustomForm(st);
    setMessage(st, `已更新自定义阶段：${editedName}`);
    updateWorkflowDraft(st, { ...wf, stages });
  }

  // ---- 渲染辅助 ----

  function renderLoading(): UiNode {
    return ui.frame({ key: "oceanus-loading", ...CARD }, [
      ui.row({ w: "full", gap: 10, align: "center" }, [
        ui.loader({ size: 16 }),
        ui.text("正在读取 Oceanus 配置…", MUTED),
      ]),
    ]);
  }

  function renderError(st: PageState): UiNode {
    const children: UiNode[] = [
      ui.text("无法读取 Oceanus 配置", STRONG),
      ui.text(st.error, { size: 12, lineHeight: 18, color: "status-danger", wrap: true }),
      ui.text(
        "该配置页通过 opencode-oceanus 服务端 RPC 读取与保存配置。请确认已安装新版 opencode-oceanus 插件、在 opencode.jsonc 的 plugins 中启用，并已在 OpenCode Desktop 中批准 server-rpc 能力；如配置文件 JSONC 语法有误，请先修正后重新读取。",
        HINT,
      ),
    ];
    if (!st.directory) {
      children.push(
        ui.text(
          "当前未检测到项目目录。请先在 OpenCode Desktop 中打开一个项目会话，再返回设置页；仅有项目会话时才可编辑当前项目配置并建立 RPC 位置上下文。",
          { ...HINT, color: "status-warning" },
        ),
      );
    }
    children.push(
      ui.row({ w: "full", gap: 8, align: "center" }, [
        ui.button({
          key: "oceanus-error-retry",
          text: "重新读取",
          size: "small",
          variant: "primary",
          onPress: () => {
            void loadSnapshot(st);
          },
        }),
      ]),
    );
    return ui.frame({ key: "oceanus-error", ...CARD }, children);
  }

  function renderAgentCard(view: View, st: PageState, agent: RoleName, forceOverrideMode: boolean): UiNode {
    const draft = st.draft!;
    const edit = currentEdit(st);
    const local = localAgent(draft.files, edit, agent);
    const effective = resolve(draft.files, agent, edit);
    const isOverride = forceOverrideMode || (st.view === "overrides" && !draft.target && !draft.create);
    const pendingChanged = draft.changes.some((item) => item.agent === agent);
    const open = st.expandedAgent === agent;
    const roleText = roles[agent] + (effective.disabled ? " · 已禁用" : "");
    let summaryModel: string;
    let summaryBadge: string;
    let summaryVariant: "neutral" | "accent" | "warning" = "neutral";
    if (isOverride) {
      const localModelText =
        typeof local?.model === "string" ? local.model : Array.isArray(local?.model) ? itemModel(local.model) : "";
      const overriddenFields = [
        local?.model !== undefined ? "模型" : "",
        local?.variant !== undefined ? "思考级别" : "",
        local?.prompt !== undefined || local?.orchestratorPrompt !== undefined ? "提示词" : "",
      ].filter(Boolean);
      summaryModel = localModelText || effective.model || "继承预设";
      summaryBadge = overriddenFields.length ? overriddenFields.join(" · ") : "待配置";
      summaryVariant = badgeVariantForEffective(effective, overriddenFields.length > 0, local);
    } else {
      summaryModel = effective.model || "跟随会话";
      summaryBadge = (effective.array ? "数组首项 · " : "") + (effective.variant || "默认");
      summaryVariant = effective.variant ? "accent" : "neutral";
    }

    const header = ui.row(
      { key: `${agent}-header`, w: "full", gap: 10, align: "center", onPress: () => openAgent(st, agent) },
      [
        ui.box({ w: 30, h: 30, center: true, radius: 7, fill: "surface-2", border: "border-weak", borderWidth: 1 }, [
          ui.text(agent.slice(0, 1).toUpperCase(), { size: 13, weight: "semibold", color: "text-interactive" }),
        ]),
        ui.col({ grow: 1, minW: 0, gap: 1 }, [
          ui.text(agent + (pendingChanged ? " •" : ""), STRONG),
          ui.text(roleText, HINT),
        ]),
        ui.col({ align: "end", shrink: true, gap: 2, maxW: 260 }, [
          ui.text(summaryModel, MONO),
          ui.badge({ text: summaryBadge, variant: summaryVariant }),
        ]),
        ui.icon(open ? "chevron-down" : "chevron-right", { size: 14, color: "icon-weak" }),
      ],
    );

    const children: UiNode[] = [header];
    if (!open) {
      return ui.frame({ key: `agent-${agent}`, ...CARD, gap: 0, pad: 12 }, children);
    }

    const tabs = ui.tabs({
      key: `${agent}-tabs`,
      w: "full",
      variant: "pill",
      size: "small",
      value: st.agentTab,
      items: [
        { id: "model", label: "模型与思考级别" },
        { id: "prompt", label: "提示词" },
      ],
      onChange: (event) => {
        const value = event.value === "prompt" ? "prompt" : "model";
        switchAgentTab(st, agent, value);
      },
    });
    children.push(ui.divider({ key: `${agent}-divider` }), tabs);

    if (st.agentTab === "model") {
      const arrayModel = Array.isArray(local?.model);
      const modelId = effectiveModelId(st, agent);
      const variantCurrent = currentVariantValue(st, agent);
      const modelOptions = [
        { value: "", label: st.modelsLoading ? "正在加载当前模型列表…" : "从当前模型列表选择…" },
        ...(st.models ?? []).map((item) => ({
          value: item.id,
          label: item.name ? `${item.id} · ${item.name}` : item.id,
        })),
      ];
      const modelPickerValue = modelId && (st.models ?? []).some((item) => item.id === modelId) ? modelId : "";
      const status = variantStatus(st, agent);
      const modelPane: UiNode[] = [];
      if (arrayModel) {
        modelPane.push(
          ui.text(`高级模型数组只读：${JSON.stringify(local?.model)}`, {
            ...HINT,
            color: "status-warning",
          }),
        );
      }
      modelPane.push(
        ui.col({ w: "full", gap: 4 }, [
          ui.text("模型覆盖", SECTION_TITLE),
          ui.field({
            key: `${agent}-model`,
            editor: agentModelEditor,
            w: "full",
            placeholder: effective.model ? `继承 · ${effective.model}` : "继承 · provider/model",
            mono: true,
            disabled: arrayModel || st.busy,
          }),
          ui.select({
            key: `${agent}-model-pick`,
            w: "full",
            value: modelPickerValue,
            placeholder: "从当前模型列表选择…",
            options: modelOptions,
            disabled: arrayModel || st.busy || st.modelsLoading || !st.models,
            onChange: (event) => {
              const value = event.value ?? "";
              if (!value || arrayModel) return;
              setEditor(agentModelEditor, value);
              setDraftField(st, agent, "model", value);
              redraw();
            },
          }),
          ui.text(`模型：${effective.modelSource} · 变体：${effective.variantSource}`, HINT),
        ]),
      );
      modelPane.push(
        ui.col({ w: "full", gap: 4 }, [
          ui.text("思考级别", SECTION_TITLE),
          ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.select({
              key: `${agent}-variant`,
              grow: 1,
              value: variantCurrent,
              placeholder: "继承",
              options: variantOptions(st, agent),
              disabled: st.busy || st.modelsLoading || !modelId,
              onChange: (event) => {
                const value = event.value ?? "";
                setDraftField(st, agent, "variant", value || undefined);
                redraw();
              },
            }),
            ui.button({
              key: `${agent}-refresh-models`,
              text: "刷新模型",
              size: "small",
              variant: "outline",
              disabled: st.busy || st.modelsLoading,
              onPress: () => {
                void loadCatalog(st, true);
              },
            }),
          ]),
          ui.text(status.text, {
            size: 11,
            lineHeight: 16,
            color: toneColor(status.tone),
            wrap: true,
          }),
          ui.text("思考级别实时读取自当前 OpenCode 模型目录；留空表示继承，不保存固定值。", HINT),
          ui.row({ w: "full", gap: 8, justify: "end", align: "center" }, [
            ui.button({
              key: `${agent}-reset-model`,
              text: arrayModel ? "清除变体覆盖" : "恢复模型继承",
              size: "small",
              variant: "ghost",
              disabled: st.busy,
              onPress: () => {
                if (!arrayModel) {
                  setEditor(agentModelEditor, "");
                  setDraftField(st, agent, "model", undefined);
                }
                setDraftField(st, agent, "variant", undefined);
                syncEditors(st);
                redraw();
              },
            }),
          ]),
        ]),
      );
      children.push(ui.col({ key: `${agent}-model-pane`, w: "full", gap: 10 }, modelPane));
    } else {
      const meta = promptMeta(st, agent);
      const promptPane: UiNode[] = [
        ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
          ui.text(meta.status, {
            size: 11,
            lineHeight: 16,
            color: toneColor(meta.statusTone),
            wrap: true,
            grow: 1,
            minW: 140,
          }),
          ui.button({
            key: `${agent}-copy-prompt`,
            text: "复制运行时",
            size: "small",
            variant: "ghost",
            disabled: meta.runtime === undefined,
            onPress: () => {
              const runtime = st.prompts?.[agent];
              if (runtime === undefined) return;
              System.CopyText(runtime);
              setMessage(st, `已复制 ${agent} 的运行时提示词。`, "ok");
              redraw();
            },
          }),
          ui.button({
            key: `${agent}-refresh-prompts`,
            text: "刷新",
            size: "small",
            variant: "ghost",
            disabled: st.promptsLoading,
            onPress: () => {
              void loadPrompts(st, true);
            },
          }),
        ]),
        ui.col({ w: "full", gap: 4 }, [
          ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
            ui.text("系统提示词覆盖", SECTION_TITLE),
            ui.text(meta.promptSource, HINT),
          ]),
          ui.field({
            key: `${agent}-prompt`,
            editor: agentPromptEditor,
            w: "full",
            minH: 170,
            multiline: true,
            mono: true,
            placeholder: "留空继承默认或上层提示词",
            disabled: st.busy,
          }),
          ui.text(
            "保存后完整替换默认系统提示词（不是追加）；可清空或点击“恢复默认提示词”移除本层覆盖，保存并重新加载后恢复继承或默认。“当前运行时”来自当前项目已注册的 Agent，编辑未启用预设时仅供参考。",
            HINT,
          ),
        ]),
        ui.collapsible(
          {
            key: `${agent}-orch-section`,
            w: "full",
            title: "附加编排提示词（orchestratorPrompt）",
            open: st.orchOpen,
            size: "small",
            ghost: true,
            onToggle: (event) => {
              st.orchOpen = event.open === true;
              redraw();
            },
          },
          [
            ui.col({ w: "full", gap: 4, pt: 4 }, [
              ui.field({
                key: `${agent}-orchestratorPrompt`,
                editor: agentOrchEditor,
                w: "full",
                minH: 78,
                multiline: true,
                mono: true,
                placeholder: meta.orchPlaceholder,
                disabled: st.busy,
              }),
              ui.text(meta.orchNote, HINT),
            ]),
          ],
        ),
        ui.collapsible(
          {
            key: `${agent}-runtime-section`,
            w: "full",
            title: `当前运行时完整提示词${meta.runtime !== undefined ? `（${meta.runtime.length} 字符）` : ""}`,
            open: st.runtimeOpen,
            size: "small",
            ghost: true,
            onToggle: (event) => {
              st.runtimeOpen = event.open === true;
              redraw();
            },
          },
          [
            ui.col({ w: "full", gap: 4, pt: 4 }, [
              meta.runtime !== undefined
                ? ui.code({
                    key: `${agent}-runtime-code`,
                    w: "full",
                    content: meta.runtime,
                    language: "markdown",
                    wrap: true,
                    maxLines: 14,
                  })
                : ui.text(
                    st.promptsError
                      ? `读取失败：${st.promptsError}`
                      : "当前 OpenCode Agent 列表中没有找到此 Agent（可能已禁用）。",
                    HINT,
                  ),
            ]),
          ],
        ),
        ui.row({ w: "full", gap: 8, justify: "end", align: "center" }, [
          ui.button({
            key: `${agent}-reset-prompt`,
            text: "恢复默认提示词",
            size: "small",
            variant: "ghost",
            disabled: st.busy || meta.resetDisabled,
            onPress: () => {
              setDraftField(st, agent, "prompt", undefined);
              setDraftField(st, agent, "orchestratorPrompt", undefined);
              syncEditors(st);
              redraw();
            },
          }),
        ]),
      ];
      children.push(ui.col({ key: `${agent}-prompt-pane`, w: "full", gap: 10 }, promptPane));
    }

    if (st.view === "overrides" && isOverride) {
      const saved = Object.hasOwn(draft.files[st.scope].config.agents ?? {}, agent);
      children.push(
        ui.divider({ key: `${agent}-override-divider` }),
        ui.row({ w: "full", gap: 8, justify: "end", align: "center" }, [
          ui.button({
            key: `${agent}-delete-override`,
            text: saved ? "删除独立覆盖" : "移除新增覆盖",
            size: "small",
            variant: "danger",
            disabled: st.busy,
            onPress: () => removeOverrideDraft(st, agent),
          }),
        ]),
      );
    }

    return ui.frame({ key: `agent-${agent}`, ...CARD, gap: 10, pad: 12 }, children);
  }

  function renderEffective(view: View, st: PageState): UiNode {
    const files = st.draft!.files;
    const activePreset = selected(files, "project");
    const projectOverrides = Object.keys(files.project.config.agents ?? {}).length;
    const userOverrides = Object.keys(files.user.config.agents ?? {}).length;
    const rows: UiNode[] = [
      ui.text(
        `按已保存配置合并（项目独立覆盖 ${projectOverrides} 个 · 用户独立覆盖 ${userOverrides} 个）；不含未保存草稿。当前项目预设：${activePreset || "未设置"}。`,
        HINT,
      ),
    ];
    const emptyEdit: Edit = { scope: "project", changes: [] };
    for (const [agent, role] of ROLE_ENTRIES) {
      const effective = resolve(files, agent);
      const prompt = configuredPrompt(files, agent, "prompt", emptyEdit);
      const orch = configuredPrompt(files, agent, "orchestratorPrompt", emptyEdit);
      const promptLine = `模型：${effective.modelSource} · 变体：${effective.variantSource} · 提示词：${
        prompt.value ? `${prompt.source}（${prompt.value.length} 字符）` : "默认"
      }${orch.value ? ` · 附加：${orch.source}` : ""}`;
      rows.push(
        ui.col({ key: `eff-${agent}`, w: "full", gap: 3, pt: 8 }, [
          ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
            ui.col({ grow: 1, minW: 130, gap: 1 }, [
              ui.text(agent + (effective.disabled ? " · 已禁用" : ""), STRONG_SM),
              ui.text(role, HINT),
            ]),
            ui.row({ gap: 6, align: "center", wrap: true }, [
              ui.badge({ text: effective.model || "跟随会话", mono: true }),
              ui.badge({
                text: (effective.array ? "数组首项 · " : "") + (effective.variant || "默认"),
                variant: effective.variant ? "accent" : "neutral",
              }),
            ]),
          ]),
          ui.text(promptLine, HINT),
        ]),
      );
    }
    const workflow = mergeWorkflowConfigs(files.user.config.workflow, files.project.config.workflow);
    const hasReview = workflow.stages.includes("review");
    const hasIntake = workflow.stages.includes("intake");
    const featureBadges: UiNode[] = [];
    for (const feature of workflowFeatures) {
      let policy: WorkflowPolicy = workflow.features[feature.id];
      let suffix = "";
      if (feature.id === "review_loop" && !hasReview) {
        policy = "off";
        suffix = "（无 Review 阶段）";
      } else if (policy === "ask" && !hasIntake) {
        policy = "off";
        suffix = "（无 Intake 阶段）";
      }
      featureBadges.push(
        ui.badge({
          key: `eff-feature-${feature.id}`,
          text: `${feature.label}：${policyLabels[policy]}${suffix}`,
          variant: policy === "on" ? "success" : policy === "off" ? "warning" : "neutral",
        }),
      );
    }
    const stageLine = workflow.stages.map((stage, index) => `${index + 1}. ${stageName(stage)}`).join(" → ");
    rows.push(
      ui.col({ key: "eff-workflow", w: "full", gap: 4, pt: 8 }, [
        ui.row({ w: "full", gap: 8, align: "center" }, [
          ui.col({ grow: 1, minW: 0, gap: 1 }, [
            ui.text("Sisyphus 工作流", STRONG_SM),
            ui.text("用户 / 项目 workflow 合并", HINT),
          ]),
        ]),
        ui.row({ w: "full", gap: 6, align: "center", wrap: true }, featureBadges),
        ui.text(`阶段顺序：${stageLine || "未配置"}`, HINT),
      ]),
    );
    return ui.collapsible(
      {
        key: "effective-overview",
        w: "full",
        title: "最终生效配置",
        badge: `预设：${activePreset || "未设置"}`,
        open: st.effectiveOpen,
        onToggle: (event) => {
          st.effectiveOpen = event.open === true;
          redraw();
        },
      },
      [ui.col({ key: "effective-body", w: "full", gap: 2, pt: 4 }, rows)],
    );
  }

  function renderPresetCard(view: View, st: PageState): UiNode {
    const draft = st.draft!;
    const files = draft.files;
    const names = presetNames(files, st.scope);
    const active = selected(files, st.scope);
    const localPreset = files[st.scope].config.preset;
    const inherited = st.scope === "project" && files.project.config.preset === undefined && active;
    const target = draft.target;
    const pending = countChanges(st);
    const selectorOptions = [
      ...names.map((name) => {
        const user = Boolean(files.user.config.presets?.[name]);
        const project = st.scope === "project" && Boolean(files.project.config.presets?.[name]);
        const source = project ? (user ? "项目 + 用户" : "项目") : "用户";
        return { value: `preset:${name}`, label: `${name} · ${source}` };
      }),
      { value: "__new__", label: "＋ 新建预设" },
    ];
    const selectorValue = draft.create ? "__new__" : target ? `preset:${target}` : "";
    const children: UiNode[] = [
      ui.row({ w: "full", gap: 8, align: "center", justify: "between", wrap: true }, [
        ui.text("预设", SECTION_TITLE),
        ui.pill({
          text: `${st.scope === "user" ? "用户默认预设" : "当前预设"}：${active || "未设置"}${inherited ? " · 继承" : ""}`,
        }),
      ]),
      ui.col({ w: "full", gap: 4 }, [
        ui.text("编辑对象", SECTION_TITLE),
        ui.select({
          key: "preset-selector",
          w: "full",
          value: selectorValue,
          placeholder: "选择预设或新建…",
          options: selectorOptions,
          disabled: pending > 0 || st.busy,
          onChange: (event) => {
            const value = event.value ?? "";
            if (value === "__new__") {
              draft.target = undefined;
              draft.create = true;
              draft.changes = [];
              draft.remove = false;
              draft.active = undefined;
              st.preview = null;
              setMessage(st, "新预设草稿：填写名称后，直接展开下方 Agent 配置模型和提示词。");
              syncEditors(st);
              redraw();
              return;
            }
            if (value.startsWith("preset:")) {
              draft.target = value.slice("preset:".length);
              draft.create = false;
              draft.remove = false;
              draft.changes = [];
              st.preview = null;
              setMessage(st);
              syncEditors(st);
              redraw();
            }
          },
        }),
      ]),
    ];
    if (draft.create) {
      children.push(
        ui.col({ w: "full", gap: 4 }, [
          ui.text("新预设名称", SECTION_TITLE),
          ui.field({
            key: "new-preset-name",
            editor: presetNameEditor,
            w: "full",
            placeholder: "输入预设名称",
            disabled: st.busy,
          }),
          ui.text("填写名称后配置下方 Agent，保存前可选择启用。", HINT),
        ]),
      );
    }

    const actionRow: UiNode[] = [];
    if (target) {
      const activateDisabled =
        st.busy || Boolean(draft.remove) || (localPreset === target && draft.active === undefined);
      const activateText =
        draft.active === target
          ? "取消切换"
          : localPreset === target && draft.active === undefined
            ? "已设为当前预设"
            : st.scope === "project" && target === selected(files, st.scope)
              ? "固定为项目预设"
              : "设为当前预设";
      actionRow.push(
        ui.button({
          key: "preset-activate",
          text: activateText,
          size: "small",
          variant: "primary",
          disabled: activateDisabled,
          onPress: () => selectActive(st, target),
        }),
      );
    }
    if (localPreset !== undefined) {
      const inheritText =
        draft.active === null
          ? "取消清除"
          : st.scope === "project"
            ? "恢复用户默认"
            : "清除默认预设";
      actionRow.push(
        ui.button({
          key: "preset-inherit",
          text: inheritText,
          size: "small",
          variant: "outline",
          disabled: st.busy || Boolean(draft.remove),
          onPress: () => selectActive(st, null),
        }),
      );
    }
    if (target && !draft.create && Object.hasOwn(files[st.scope].config.presets ?? {}, target)) {
      actionRow.push(
        ui.button({
          key: "preset-delete",
          text: draft.remove ? "取消删除" : "删除本层预设",
          size: "small",
          variant: draft.remove ? "outline" : "danger",
          disabled: st.busy || (!draft.remove && pending > 0),
          onPress: () => {
            draft.remove = !draft.remove;
            st.preview = null;
            setMessage(st);
            redraw();
          },
        }),
      );
    }
    if (actionRow.length > 0) children.push(ui.row({ w: "full", gap: 8, wrap: true, align: "center" }, actionRow));

    if (draft.remove) {
      children.push(
        ui.text(`待删除：${target}（仅${scopeLabel(st.scope)}配置，须预览确认）`, {
          ...HINT,
          color: "status-warning",
        }),
      );
    } else if (draft.active !== undefined) {
      children.push(
        ui.text(
          draft.active === null
            ? "待保存：移除本层的预设选择，保留预设内容。"
            : `待保存：切换到 ${draft.active}`,
          { ...HINT, color: "status-warning" },
        ),
      );
    }

    const noteParts: string[] = [];
    if (target || draft.create) {
      noteParts.push("预设摘要仅包含所选预设本身，不含独立覆盖；选择预设不会自动激活，按“设为当前预设”并保存后才切换。");
    } else {
      noteParts.push("请选择或新建预设。最终合并结果见上方“最终生效配置”。");
    }
    if (st.scope === "user" && files.project.config.preset !== undefined) {
      noteParts.push(`当前项目已固定预设：${files.project.config.preset}。`);
    }
    if (files.project.text === null && files.user.text === null) {
      noteParts.push("尚未找到配置文件，请确认已安装 Oceanus。");
    }
    if (active && !names.includes(active)) noteParts.push("当前预设不存在。");
    children.push(ui.text(noteParts.join(" "), HINT));

    const wrapper = ui.frame({ key: "preset-card", ...CARD }, children);
    const agentNodes: UiNode[] = [];
    if (target || draft.create) {
      for (const [agent] of ROLE_ENTRIES) {
        agentNodes.push(renderAgentCard(view, st, agent, false));
      }
    } else {
      agentNodes.push(
        ui.frame({ key: "preset-empty", ...CARD }, [
          ui.text("当前作用域还没有可编辑的预设。", STRONG_SM),
          ui.text("请在“编辑对象”选择“＋ 新建预设”，或切换到“独立覆盖”配置单个 Agent。", HINT),
        ]),
      );
    }
    return ui.col({ key: "presets-view", w: "full", gap: 10 }, [wrapper, ...agentNodes]);
  }

  function renderOverridesCard(view: View, st: PageState): UiNode {
    const draft = st.draft!;
    const files = draft.files;
    const savedOverrides = new Set(Object.keys(files[st.scope].config.agents ?? {}));
    const pendingChanged = new Set(draft.changes.map((item) => item.agent));
    const renderedAgents = new Set<string>([...savedOverrides, ...st.pendingOverrideAgents, ...pendingChanged]);
    const available = ROLE_ENTRIES.filter(([agent]) => !renderedAgents.has(agent));
    const selectorValue =
      st.overrideChoice && available.some(([agent]) => agent === st.overrideChoice)
        ? st.overrideChoice
        : (available[0]?.[0] ?? "");
    const selectorOptions =
      available.length > 0
        ? available.map(([agent, role]) => ({ value: agent, label: `${agent} · ${role}` }))
        : [{ value: "", label: "所有 Agent 均已配置独立覆盖" }];

    const toolbar = ui.frame({ key: "override-toolbar", ...CARD }, [
      ui.row({ w: "full", gap: 8, align: "center", justify: "between", wrap: true }, [
        ui.text("独立 Agent 覆盖", SECTION_TITLE),
        ui.pill({ text: `${savedOverrides.size} 个已保存` }),
      ]),
      ui.text("独立覆盖优先级高于所有预设，可单独新增、编辑或删除。", HINT),
      ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        ui.select({
          key: "override-selector",
          grow: 1,
          value: selectorValue,
          placeholder: "选择要添加独立覆盖的 Agent",
          options: selectorOptions,
          disabled: st.busy || available.length === 0,
          onChange: (event) => {
            st.overrideChoice = event.value ?? "";
            redraw();
          },
        }),
        ui.button({
          key: "override-add",
          text: "添加独立覆盖",
          size: "small",
          variant: "primary",
          disabled: st.busy || available.length === 0,
          onPress: () => addOverride(st),
        }),
      ]),
    ]);

    const nodes: UiNode[] = [toolbar];
    const list: UiNode[] = [];
    const orderedAgents = ROLE_ENTRIES.filter(([agent]) => renderedAgents.has(agent));
    if (orderedAgents.length === 0) {
      list.push(
        ui.frame({ key: "override-empty", ...CARD }, [
          ui.text("暂无独立 Agent 覆盖", STRONG_SM),
          ui.text("在上方选择 Agent 并点击“添加独立覆盖”。", HINT),
        ]),
      );
    }
    for (const [agent] of orderedAgents) {
      if (draft.removeAgents?.includes(agent) && savedOverrides.has(agent)) {
        list.push(
          ui.frame({ key: `removed-${agent}`, ...CARD, gap: 8, pad: 12 }, [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.text(agent, STRONG_SM),
              ui.badge({ text: "待删除", variant: "warning" }),
            ]),
            ui.text(
              `保存后将删除 ${agent} 的整个独立覆盖（模型、思考级别与提示词），恢复继承预设或默认值。`,
              { ...TEXT, color: "status-warning" },
            ),
            ui.row({ w: "full", gap: 8, justify: "end" }, [
              ui.button({
                key: `cancel-remove-${agent}`,
                text: "取消删除",
                size: "small",
                variant: "outline",
                onPress: () => cancelRemoveOverride(st, agent),
              }),
            ]),
          ]),
        );
      } else {
        list.push(renderAgentCard(view, st, agent, true));
      }
    }
    return ui.col({ key: "overrides-view", w: "full", gap: 10 }, [nodes[0], ...list]);
  }

  function renderWorkflowCard(view: View, st: PageState): UiNode {
    const draft = st.draft!;
    const files = draft.files;
    if (!draft.workflowDraft) draft.workflowDraft = normalizeWorkflow(files[st.scope].config.workflow);
    const wf = draft.workflowDraft;
    const hasReview = wf.stages.includes("review");
    const passedConfig = Boolean(files[st.scope].config.workflow);
    const featureRows: UiNode[] = [];
    for (const feature of workflowFeatures) {
      featureRows.push(
        ui.row({ key: `wf-feature-${feature.id}`, w: "full", gap: 12, align: "center", wrap: true }, [
          ui.col({ grow: 1, minW: 180, gap: 1 }, [
            ui.text(feature.label, STRONG_SM),
            ui.text(feature.description, HINT),
          ]),
          ui.select({
            key: `wf-policy-${feature.id}`,
            w: 140,
            value: wf.features[feature.id],
            options: workflowPolicies.map((policy) => ({ value: policy, label: policyLabels[policy] })),
            disabled: st.busy,
            onChange: (event) => {
              const policy = (event.value ?? "ask") as WorkflowPolicy;
              if (!workflowPolicies.includes(policy)) return;
              const next: WorkflowDraft = {
                ...wf,
                features: { ...wf.features, [feature.id]: policy },
              };
              updateWorkflowDraft(st, next);
            },
          }),
        ]),
      );
    }

    const stageNodes: UiNode[] = [];
    wf.stages.forEach((stage, index) => {
      const isCustom = typeof stage !== "string";
      const id = isCustom ? stage.id : stage;
      const stageActions: UiNode[] = [];
      if (isCustom && st.view === "workflow") {
        stageActions.push(
          ui.button({
            key: `stage-${id}-edit`,
            text: "编辑",
            size: "small",
            variant: "ghost",
            disabled: st.busy,
            onPress: () => loadCustomStageIntoForm(st, stage),
          }),
        );
      }
      stageActions.push(
        ui.button({
          key: `stage-${id}-up`,
          text: "上移",
          size: "small",
          variant: "ghost",
          disabled: st.busy || index === 0,
          onPress: () => moveStage(st, index, -1),
        }),
        ui.button({
          key: `stage-${id}-down`,
          text: "下移",
          size: "small",
          variant: "ghost",
          disabled: st.busy || index === wf.stages.length - 1,
          onPress: () => moveStage(st, index, 1),
        }),
        ui.button({
          key: `stage-${id}-remove`,
          text: "移除",
          size: "small",
          variant: "danger",
          disabled: st.busy,
          onPress: () => removeStage(st, index),
        }),
      );
      const subLine =
        typeof stage === "string"
          ? `${builtinWorkflowStages.find((item) => item.id === stage)?.description ?? ""} · ${stage}`
          : `自定义阶段 · ${stage.id}${stage.description ? ` · ${stage.description}` : ""}`;
      stageNodes.push(
        ui.frame({ key: `stage-${id}`, ...SUB_CARD, gap: 6, pad: 10 }, [
          ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
            ui.box({ w: 24, h: 24, center: true, radius: 6, fill: "surface-3" }, [
              ui.text(String(index + 1), { size: 11, weight: "semibold", color: "text-weak" }),
            ]),
            ui.col({ grow: 1, minW: 140, gap: 1 }, [
              ui.text(stageName(stage), STRONG_SM),
              ui.text(subLine, HINT),
            ]),
            ui.row({ gap: 4, align: "center", wrap: true }, stageActions),
          ]),
        ]),
      );
    });

    const existingIds = new Set(wf.stages.map((stage) => (typeof stage === "string" ? stage : stage.id)));
    const availableBuiltins = builtinWorkflowStages.filter((stage) => !existingIds.has(stage.id));
    const builtinChoice = availableBuiltins.some((stage) => stage.id === st.addBuiltinChoice)
      ? st.addBuiltinChoice
      : (availableBuiltins[0]?.id ?? "");

    const editingStage =
      st.customEditId
        ? wf.stages.find(
            (stage): stage is WorkflowCustomStage => typeof stage !== "string" && stage.id === st.customEditId,
          )
        : undefined;
    const customFormTitle = editingStage ? `编辑自定义阶段：${editingStage.name}` : "添加自定义阶段";

    const customForm = ui.frame({ key: "custom-stage-form", ...SUB_CARD }, [
      ui.text(customFormTitle, STRONG_SM),
      ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        ui.col({ grow: 1, minW: 160, gap: 4 }, [
          ui.text("阶段 id", SECTION_TITLE),
          ui.field({
            key: "custom-stage-id",
            editor: customIdEditor,
            w: "full",
            placeholder: "如 security-review",
            mono: true,
            disabled: Boolean(editingStage) || st.busy,
          }),
        ]),
        ui.col({ grow: 1, minW: 160, gap: 4 }, [
          ui.text("阶段名称", SECTION_TITLE),
          ui.field({
            key: "custom-stage-name",
            editor: customNameEditor,
            w: "full",
            placeholder: "阶段名称",
            disabled: st.busy,
          }),
        ]),
      ]),
      ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        ui.col({ grow: 2, minW: 180, gap: 4 }, [
          ui.text("阶段说明（可选）", SECTION_TITLE),
          ui.field({
            key: "custom-stage-description",
            editor: customDescEditor,
            w: "full",
            placeholder: "阶段说明（可选）",
            disabled: st.busy,
          }),
        ]),
        ui.col({ grow: 1, minW: 130, gap: 4 }, [
          ui.text("产出名（可选）", SECTION_TITLE),
          ui.field({
            key: "custom-stage-output",
            editor: customOutputEditor,
            w: "full",
            placeholder: "默认 <id>_report",
            disabled: st.busy,
          }),
        ]),
      ]),
      ui.col({ w: "full", gap: 4 }, [
        ui.text("阶段执行指令（必填）", SECTION_TITLE),
        ui.field({
          key: "custom-stage-instructions",
          editor: customInstrEditor,
          w: "full",
          minH: 84,
          multiline: true,
          mono: true,
          placeholder: "Sisyphus 在此阶段执行的具体指令",
          disabled: st.busy,
        }),
      ]),
      ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        ui.button({
          key: "custom-stage-submit",
          text: editingStage ? "保存修改" : "添加自定义阶段",
          size: "small",
          variant: "primary",
          disabled: st.busy,
          onPress: () => {
            if (editingStage) saveCustomStageEdit(st);
            else addCustomStage(st);
          },
        }),
        ...(editingStage
          ? [
              ui.button({
                key: "custom-stage-cancel",
                text: "取消编辑",
                size: "small",
                variant: "outline",
                disabled: st.busy,
                onPress: () => {
                  clearCustomForm(st);
                  redraw();
                },
              }),
            ]
          : []),
      ]),
    ]);

    return ui.frame({ key: "workflow-card", ...CARD, gap: 14 }, [
      ui.row({ w: "full", gap: 8, align: "center", justify: "between", wrap: true }, [
        ui.text("Sisyphus 工作流", STRONG),
        ui.pill({ text: passedConfig ? "本层已配置" : "默认（未配置）" }),
      ]),
      ui.text(
        `当前编辑${scopeLabel(st.scope)}作用域的顶层 workflow 配置；特性开关为“每次询问”时保留逐任务询问，“强制开启/关闭”时固定且不再询问。`,
        HINT,
      ),
      ui.col({ w: "full", gap: 8 }, [
        ui.text("特性开关", SECTION_TITLE),
        ...featureRows,
        ...(hasReview
          ? []
          : [
              ui.text("当前阶段列表未包含 Review；review_loop 规则不会生效。", {
                ...HINT,
                color: "status-warning",
              }),
            ]),
      ]),
      ui.divider(),
      ui.col({ w: "full", gap: 8 }, [
        ui.text("阶段顺序", SECTION_TITLE),
        ...stageNodes,
        ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
          ui.select({
            key: "add-builtin-select",
            grow: 1,
            value: builtinChoice,
            placeholder: availableBuiltins.length === 0 ? "全部内置阶段均已添加" : "选择要添加的内置阶段",
            options:
              availableBuiltins.length > 0
                ? availableBuiltins.map((stage) => ({ value: stage.id, label: `${stage.name} · ${stage.description}` }))
                : [{ value: "", label: "全部内置阶段均已添加" }],
            disabled: st.busy || availableBuiltins.length === 0,
            onChange: (event) => {
              st.addBuiltinChoice = event.value ?? "";
              redraw();
            },
          }),
          ui.button({
            key: "add-builtin-button",
            text: "添加内置阶段",
            size: "small",
            variant: "outline",
            disabled: st.busy || availableBuiltins.length === 0 || !builtinChoice,
            onPress: () => {
              const id = availableBuiltins.find((stage) => stage.id === builtinChoice)?.id;
              if (!id) return;
              st.addBuiltinChoice = "";
              updateWorkflowDraft(st, { ...wf, stages: [...wf.stages, id] });
            },
          }),
        ]),
        customForm,
        ui.text(
          "允许任意裁剪、重排内置阶段并插入自定义阶段；自定义阶段第一版由 Sisyphus 主 Agent 执行。也可使用“添加内置阶段”恢复已移除阶段。",
          HINT,
        ),
      ]),
    ]);
  }

  function renderPreviewLines(st: PageState): UiNode[] {
    const preview = st.preview;
    if (!preview) return [];
    const { edit, beforeFiles, afterFiles } = preview;
    const nodes: UiNode[] = [];
    const targetPath = afterFiles[st.scope].path;

    if (st.view === "workflow") {
      const beforeDraft = normalizeWorkflow(beforeFiles[st.scope].config.workflow);
      const afterDraft = normalizeWorkflow(afterFiles[st.scope].config.workflow);
      const payload = edit.workflow;
      nodes.push(
        ui.text(
          `${scopeLabel(st.scope)}工作流配置${payload === null ? "将恢复为默认（移除本层 workflow 配置）" : "将写入顶层 workflow 字段"}；保存前请核对以下差异。`,
          MUTED,
        ),
      );
      for (const feature of workflowFeatures) {
        const before = beforeDraft.features[feature.id];
        const after = afterDraft.features[feature.id];
        if (before !== after) {
          nodes.push(ui.text(`${feature.label}：${policyLabels[before]} → ${policyLabels[after]}`, TEXT));
        }
      }
      const beforeIds = beforeDraft.stages.map((stage) => (typeof stage === "string" ? stage : stage.id));
      const afterIds = afterDraft.stages.map((stage) => (typeof stage === "string" ? stage : stage.id));
      if (JSON.stringify(beforeDraft.stages) !== JSON.stringify(afterDraft.stages)) {
        nodes.push(
          ui.text(
            `阶段顺序：之前 ${beforeDraft.stages.map(stageName).join(" → ") || "空"}；之后 ${
              afterDraft.stages.map(stageName).join(" → ") || "空"
            }`,
            { ...TEXT, color: "status-warning" },
          ),
        );
        const addedCustom = afterDraft.stages.filter(
          (stage): stage is WorkflowCustomStage =>
            typeof stage !== "string" && !beforeIds.includes(stage.id),
        );
        for (const stage of addedCustom) {
          nodes.push(
            ui.text(
              `新增自定义阶段 ${stage.name}（${stage.id}，由 Sisyphus 执行）：${stage.instructions.slice(0, 120)}${stage.instructions.length > 120 ? "…" : ""}`,
              HINT,
            ),
          );
        }
        const removedNames = beforeDraft.stages
          .filter((stage) => !afterIds.includes(typeof stage === "string" ? stage : stage.id))
          .map(stageName);
        if (removedNames.length > 0) {
          nodes.push(ui.text(`移除阶段：${removedNames.join("、")}（对应阶段 Skill 不再注册）`, { ...HINT, color: "status-warning" }));
        }
        if (beforeIds.includes("review") && !afterIds.includes("review")) {
          nodes.push(
            ui.text(
              "已移除 Review 阶段：保存后不再注册 oceanus-review Skill，Finish 与总契约会适配为直接接收上一阶段交接与验证证据。",
              { ...HINT, color: "status-warning" },
            ),
          );
        }
      }
      if (payload === null) {
        nodes.push(ui.text("本层 workflow 将与默认值一致：保存时移除 workflow 字段，恢复六阶段与全部“每次询问”。", HINT));
      }
      nodes.push(
        ui.text("保存后需等待 Oceanus 热重载或重新加载 OpenCode；已有会话的旧提示词建议在新会话中完全刷新。", HINT),
      );
      return nodes;
    }

    const target = edit.target;
    const editing = target;
    if (edit.remove) {
      nodes.push(
        ui.text(
          `确认删除${scopeLabel(edit.scope)}配置中的预设“${editing}”，该预设的全部字段将被移除。`,
          { ...TEXT, color: "status-warning" },
        ),
      );
      if (edit.scope === "project" && editing && Object.hasOwn(beforeFiles.user.config.presets ?? {}, editing)) {
        nodes.push(ui.text("用户级同名预设仍然保留，项目将继承它。", { ...HINT, color: "status-warning" }));
      }
      if (edit.scope === "user" && editing && Object.hasOwn(beforeFiles.project.config.presets ?? {}, editing)) {
        nodes.push(ui.text("当前项目的同名预设仍然保留；其他项目的引用无法检查。", { ...HINT, color: "status-warning" }));
      }
      if (beforeFiles[edit.scope].config.preset === editing && afterFiles[edit.scope].config.preset === undefined) {
        nodes.push(ui.text("本层当前预设选择也将清除。", { ...HINT, color: "status-warning" }));
      }
      if (edit.scope === "user") {
        nodes.push(ui.text("其他项目可能引用此用户预设，本操作无法检查或修改它们。", { ...HINT, color: "status-warning" }));
      }
    }
    if (edit.create || edit.changes.length || edit.removeAgents?.length) {
      nodes.push(
        ui.text(
          editing ? `${edit.create ? "新建" : "编辑"}预设：${editing}` : "编辑独立覆盖",
          TEXT,
        ),
      );
    }
    if (edit.removeAgents?.length) {
      nodes.push(
        ui.text(`删除独立覆盖：${edit.removeAgents.join("、")}（将恢复继承预设或默认值）`, {
          ...TEXT,
          color: "status-warning",
        }),
      );
    }
    if (edit.active !== undefined) {
      nodes.push(
        ui.text(`本层预设：${beforeFiles[edit.scope].config.preset ?? "未设置"} → ${edit.active ?? "移除选择"}`, TEXT),
      );
    }
    const nextPreset = selected(afterFiles, "project");
    nodes.push(ui.text(`保存后当前项目使用：${nextPreset || "无预设"}`, TEXT));
    if (edit.scope === "user" && beforeFiles.project.config.preset !== undefined) {
      nodes.push(ui.text("项目已固定预设，用户默认选择不会替换项目选择。", { ...HINT, color: "status-warning" }));
    }
    if (editing && nextPreset !== editing && (edit.changes.length || edit.create)) {
      nodes.push(ui.text("正在编辑的预设在当前项目中未启用。", { ...HINT, color: "status-warning" }));
    }

    const affected = new Set<string>(edit.changes.map((change) => change.agent));
    for (const agent of edit.removeAgents ?? []) affected.add(agent);
    if (edit.active !== undefined || edit.remove) {
      for (const [agent] of ROLE_ENTRIES) affected.add(agent);
    }
    const emptyEdit: Edit = { scope: "project", changes: [] };
    for (const agent of affected) {
      const before = resolve(beforeFiles, agent);
      const after = resolve(afterFiles, agent);
      const lines: string[] = [];
      if (edit.removeAgents?.includes(agent)) lines.push("独立覆盖：删除（恢复继承）");
      for (const change of edit.changes.filter((item) => item.agent === agent)) {
        const current = localAgent(beforeFiles, edit, agent)?.[change.field];
        if (change.field === "prompt" || change.field === "orchestratorPrompt") {
          const label = change.field;
          if (change.value === undefined) lines.push(`${label}：恢复默认（清除本层覆盖）`);
          else {
            const oldLength = typeof current === "string" ? current.length : 0;
            lines.push(`${label}：${current === undefined ? "新增覆盖" : "修改覆盖"}（${oldLength} → ${change.value.length} 字符）`);
          }
        } else {
          lines.push(`${change.field}：${current ?? "继承"} → ${change.value ?? "继承"}`);
        }
      }
      const promptAfter = configuredPrompt(afterFiles, agent, "prompt", emptyEdit);
      const orchAfter = configuredPrompt(afterFiles, agent, "orchestratorPrompt", emptyEdit);
      const infoChildren: UiNode[] = [];
      if (lines.length > 0) {
        infoChildren.push(
          ui.text(`${agent} · ${lines.join(" · ")}`, TEXT),
        );
      }
      infoChildren.push(
        ui.text(
          `预计：${after.model || "跟随会话"} · ${after.variant || "默认"}（${after.modelSource} / ${after.variantSource}） · 提示词：${
            promptAfter.value ? `${promptAfter.source}（${promptAfter.value.length} 字符）` : "默认"
          }${orchAfter.value ? ` + ${orchAfter.source} 附加` : ""}`,
          HINT,
        ),
      );
      if (before.model !== after.model && after.variant) {
        infoChildren.push(ui.text(`请确认新模型支持 ${after.variant}`, { ...HINT, color: "status-warning" }));
      }
      const promptChanges = edit.changes.filter(
        (change) =>
          change.agent === agent && (change.field === "prompt" || change.field === "orchestratorPrompt"),
      );
      for (const change of promptChanges) {
        const beforeValue = localAgent(beforeFiles, edit, agent)?.[change.field];
        infoChildren.push(
          ui.collapsible(
            {
              key: `${agent}-${change.field}-diff`,
              w: "full",
              title: `${change.field} 修改前后`,
              size: "small",
              ghost: true,
              open: true,
            },
            [
              ui.code({
                key: `${agent}-${change.field}-code`,
                w: "full",
                content: `之前：\n${
                  typeof beforeValue === "string" && beforeValue ? beforeValue : "继承（未在本层设置）"
                }\n\n之后：\n${change.value ?? "继承（清除本层覆盖）"}`,
                language: "markdown",
                wrap: true,
                maxLines: 10,
              }),
            ],
          ),
        );
      }
      if (promptChanges.some((change) => change.field === "prompt" && change.value !== undefined)) {
        infoChildren.push(
          ui.text("prompt 会完整替换默认系统提示词，请确认默认协作约束是否保留。", {
            ...HINT,
            color: "status-warning",
          }),
        );
      }
      if (promptChanges.some((change) => change.field === "prompt" && change.value === undefined)) {
        const remaining = configuredPrompt(afterFiles, agent, "prompt", edit, false);
        if (remaining.value) {
          infoChildren.push(
            ui.text(
              `本层覆盖将清除，但仍继承${remaining.source}的提示词覆盖（${remaining.value.length} 字符），请到对应作用域或预设恢复默认。`,
              { ...HINT, color: "status-warning" },
            ),
          );
        } else {
          infoChildren.push(
            ui.text("保存并重新加载 Oceanus / OpenCode 后恢复默认系统提示词。", HINT),
          );
        }
      }
      if (
        lines.length > 0 &&
        before.model === after.model &&
        before.variant === after.variant &&
        (!editing || nextPreset === editing) &&
        promptChanges.length === 0 &&
        !edit.removeAgents?.includes(agent)
      ) {
        infoChildren.push(
          ui.text("当前项目推算结果未变化，请检查覆盖优先级。", {
            ...HINT,
            color: "status-warning",
          }),
        );
      }
      nodes.push(ui.col({ key: `preview-${agent}`, w: "full", gap: 3 }, infoChildren));
    }
    return nodes;
  }

  function renderPreview(view: View, st: PageState): UiNode | null {
    const preview = st.preview;
    if (!preview) return null;
    const draft = st.draft!;
    const edit = preview.edit;
    const scope = edit.scope;
    const beforeLabel = scopeLabel(scope);
    const remove = Boolean(edit.remove);
    const path = preview.afterFiles[scope].path;
    const lines = renderPreviewLines(st);
    const children: UiNode[] = [
      ui.row({ w: "full", gap: 8, align: "center", justify: "between", wrap: true }, [
        ui.text(`保存到 ${path}`, STRONG),
        ui.pill({ text: beforeLabel }),
      ]),
      ...lines,
    ];
    if (preview.error) {
      children.push(
        ui.text(preview.error, { size: 12, lineHeight: 18, color: "status-danger", wrap: true }),
      );
    }
    children.push(
      ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        ui.button({
          key: "preview-confirm",
          text: remove ? "确认删除并保存" : "确认保存",
          variant: "primary",
          size: "small",
          disabled: st.busy,
          onPress: () => {
            void confirmSave(st);
          },
        }),
        ui.button({
          key: "preview-cancel",
          text: "取消预览",
          variant: "outline",
          size: "small",
          disabled: st.busy,
          onPress: () => {
            st.preview = null;
            setMessage(st);
            redraw();
          },
        }),
      ]),
    );
    return ui.frame({ key: "preview-card", ...CARD }, children);
  }

  function renderSettingsPage(view: View): UiNode | null {
    settingsRendered = true;
    const directory = routedDirectory();
    if (directory !== activeDirectory || !activeState) {
      switchDirectory(directory, false);
    }
    let st = activeState!;
    if (!st.started) ensureLoaded(st);
    // Editor versions include text, selection, composition and focus; reading them
    // also registers the host's reactive dependencies even on a memo cache hit.
    const editorVersions = [
      presetNameEditor, agentModelEditor, agentPromptEditor, agentOrchEditor,
      customIdEditor, customNameEditor, customDescEditor, customInstrEditor, customOutputEditor,
    ].map((editor) => editor.Version()).join(":");
    const memoVersion = `${changed.Version()}:${editorVersions}:${st.directory ?? ""}:${st.started}:${st.loading}:${st.loaded}:${st.busy}:${st.view}:${st.scope}:${st.expandedAgent ?? ""}:${st.agentTab}:${st.effectiveOpen}:${st.orchOpen}:${st.runtimeOpen}:${st.customEditId ?? ""}:${st.message}:${st.messageTone}:${st.error}`;
    return view.Memo("oceanus-settings", memoVersion, () => {
      if (!st.draft?.files) {
        if (st.error) return ui.col({ key: "oceanus-root", w: "full", gap: 12 }, [renderError(st)]);
        return ui.col({ key: "oceanus-root", w: "full", gap: 12 }, [renderLoading()]);
      }
      const draft = st.draft;
      const pending = countChanges(st);
      const layer = draft.files[st.scope];
      const pathText = `${layer.text === null ? "将新建" : "编辑"} ${layer.path}`;
      const children: UiNode[] = [];

      children.push(
        ui.frame({ key: "oceanus-controls", ...CARD, gap: 12, pad: 14 }, [
          ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
            ui.text("配置范围", SECTION_TITLE),
            ui.button({
              key: "scope-user",
              text: "用户默认",
              size: "small",
              variant: st.scope === "user" ? "primary" : "outline",
              disabled: st.busy,
              onPress: () => switchScope(st, "user"),
            }),
            ui.button({
              key: "scope-project",
              text: st.directory ? "当前项目" : "当前项目（未选择）",
              size: "small",
              variant: st.scope === "project" ? "primary" : "outline",
              disabled: st.busy || !st.directory,
              help: st.directory
                ? `项目目录：${st.directory}`
                : "请先在 OpenCode Desktop 中打开一个项目会话，再配置项目级覆盖。",
              onPress: () => switchScope(st, "project"),
            }),
            ui.spacer(),
            ui.pill({ text: pending > 0 ? `${pending} 项待保存` : "无未保存修改" }),
            ui.button({
              key: "oceanus-reload",
              text: "重新读取配置",
              size: "small",
              variant: "outline",
              disabled: pending > 0 || st.busy,
              help:
                pending > 0
                  ? "有未保存修改，请先预览保存或撤销修改后再重新读取。"
                  : "重新从磁盘读取用户与项目配置，并刷新模型目录和运行时提示词。",
              onPress: () => {
                void refreshAll(st);
              },
            }),
          ]),
          ui.tabs({
            key: "oceanus-view-tabs",
            w: "full",
            variant: "underline",
            value: st.view,
            items: [
              { id: "presets", label: "预设配置" },
              { id: "overrides", label: "独立覆盖" },
              { id: "workflow", label: "工作流" },
            ],
            onChange: (event) => {
              const value = event.value;
              if (value === "presets" || value === "overrides" || value === "workflow") {
                switchView(st, value);
              }
            },
          }),
          ui.text(pathText, { ...MONO, wrap: true, truncate: false, selectable: true }),
          ...(st.message
            ? [
                ui.text(st.message, {
                  size: 12,
                  lineHeight: 18,
                  color: toneColor(st.messageTone),
                  wrap: true,
                }),
              ]
            : []),
          ui.text(
            st.view === "overrides"
              ? `独立覆盖优先于所有预设；当前为${scopeLabel(st.scope)}作用域。按 Agent 单独新增、编辑或删除，最终结果见上方“最终生效配置”。`
              : st.view === "workflow"
                ? `工作流为顶层配置（${scopeLabel(st.scope)}作用域），独立于 preset；保存后由 Oceanus 读取 workflow.features 与 workflow.stages。`
                : "预设与工作流共用用户默认 / 当前项目两层配置文件；未保存草稿不会影响最终生效配置。",
            HINT,
          ),
        ]),
      );

      children.push(renderEffective(view, st));

      if (st.view === "presets") {
        children.push(renderPresetCard(view, st));
      } else if (st.view === "overrides") {
        children.push(renderOverridesCard(view, st));
      } else {
        children.push(renderWorkflowCard(view, st));
      }

      const previewNode = renderPreview(view, st);
      if (previewNode) children.push(previewNode);

      children.push(
        ui.frame({ key: "oceanus-action-bar", ...CARD, gap: 10, pad: 12 }, [
          ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
            ui.text(pending > 0 ? `${pending} 项待保存` : "无未保存修改", HINT),
            ui.spacer(),
            ui.button({
              key: "oceanus-discard",
              text: "撤销修改",
              size: "small",
              variant: "outline",
              disabled: pending === 0 || st.busy,
              onPress: () => discardDraft(st),
            }),
            ui.button({
              key: "oceanus-preview",
              text: "预览变更",
              size: "small",
              variant: "primary",
              disabled: pending === 0 || st.busy,
              loading: st.busy,
              onPress: () => {
                void previewDraft(st);
              },
            }),
          ]),
        ]),
      );
      return ui.col({ key: "oceanus-root", w: "full", gap: 12 }, children);
    });
  }

  Sessions.RoutedChanged.Connect(() => {
    const dir = routedDirectory();
    if (dir !== activeDirectory) {
      switchDirectory(dir, settingsRendered);
      const st = activeState;
      if (settingsRendered && st && !st.started) ensureLoaded(st);
    }
  });
  if (typeof Sessions.Changed?.Connect === "function") {
    Sessions.Changed.Connect(() => {
      const dir = routedDirectory();
      if (dir !== activeDirectory) {
        switchDirectory(dir, settingsRendered);
        const st = activeState;
        if (settingsRendered && st && !st.started) ensureLoaded(st);
      }
    });
  }
  if (typeof Server.Connected?.Connect === "function") {
    Server.Connected.Connect(() => {
      const st = activeState;
      if (settingsRendered && st && !st.loaded && !st.loading) {
        void loadSnapshot(st);
      }
    });
  }

  ctx.AddSettingsPage({
    id: "oceanus",
    icon: "settings-gear",
    title: "Oceanus",
    description: "配置 Oceanus Agent 模型、思考级别、提示词与 Sisyphus 工作流",
    render: (view) => renderSettingsPage(view),
  });

  ctx.AddCommand({
    id: "open",
    title: "Oceanus：打开配置",
    description: "打开 Oceanus 预设、独立覆盖与工作流配置页",
    group: "设置",
    keywords: "oceanus preset workflow agent model prompt 预设 工作流",
    run: () => {
      Layout.OpenSettings("oceanus");
    },
  });

  ctx.AddSetting({
    id: "open",
    title: "Oceanus 配置",
    description: "管理预设、独立 Agent 覆盖与 Sisyphus 工作流",
    render: () =>
      ui.button({
        key: "oceanus-open-settings",
        text: "打开配置",
        size: "small",
        variant: "outline",
        onPress: () => {
          Layout.OpenSettings("oceanus");
        },
      }),
  });

  switchDirectory(routedDirectory(), false);
});
