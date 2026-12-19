/**
 * GUI 配置页的磁盘读写边界：只读写 opencode-oceanus 用户级与项目级 JSONC 配置。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getConfigDir, getConfigSearchDirs } from '../config/paths';
import { decode, type Files, type Layer } from './config-core';

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveUserConfigPath(): string {
  for (const dir of getConfigSearchDirs()) {
    for (const ext of ['jsonc', 'json']) {
      const candidate = path.join(dir, `opencode-oceanus.${ext}`);
      if (isFile(candidate)) return candidate;
    }
  }
  return path.join(getConfigDir(), 'opencode-oceanus.jsonc');
}

export function resolveProjectConfigPath(directory: string | null | undefined): string {
  if (!directory) return '';
  const base = path.join(directory, '.opencode', 'opencode-oceanus');
  for (const ext of ['jsonc', 'json']) {
    const candidate = `${base}.${ext}`;
    if (isFile(candidate)) return candidate;
  }
  return `${base}.jsonc`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function readLayer(filePath: string): Layer {
  if (!filePath) return { path: '', text: null, config: {} };
  let text: string | null = null;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== 'ENOENT') throw Error(`${filePath}：${errorMessage(error)}`);
  }
  if (text === null) return { path: filePath, text: null, config: {} };
  try {
    return { path: filePath, text, config: decode(text) };
  } catch (error) {
    throw Error(`${filePath}：${errorMessage(error)}`);
  }
}

/** 与 opencode-oceanus 配置加载器相同的路径优先级，读取两层配置文本与 GUI 字段。 */
export function loadLayerFiles(directory?: string | null): Files {
  const userPath = resolveUserConfigPath();
  const projectPath = resolveProjectConfigPath(directory);
  return {
    user: readLayer(userPath),
    project: readLayer(projectPath),
  };
}

/** 解析 GUI 回传的配置快照（用于预览与保存前冲突检测）。 */
export function parseExpectedFiles(raw: unknown): Files {
  const parseLayer = (value: unknown, scope: 'user' | 'project'): Layer => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw Error('配置快照格式错误');
    }
    const source = value as { path?: unknown; text?: unknown };
    if (typeof source.path !== 'string' || (source.text !== null && typeof source.text !== 'string')) {
      throw Error('配置快照格式错误');
    }
    const text = source.text as string | null;
    let config = {};
    if (text !== null) {
      try {
        config = decode(text);
      } catch (error) {
        throw Error(`${scope === 'user' ? '用户' : '项目'}配置快照无效：${errorMessage(error)}`);
      }
    }
    return { path: source.path, text, config };
  };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw Error('配置快照格式错误');
  }
  const value = raw as { user?: unknown; project?: unknown };
  return {
    user: parseLayer(value.user, 'user'),
    project: parseLayer(value.project, 'project'),
  };
}

/** 原子替换写入：先写同目录临时文件，再 rename 到目标文件，保留既有权限。 */
export function writeLayerAtomic(layer: Layer): void {
  if (!layer.path) throw Error('缺少配置文件路径');
  if (layer.text === null) throw Error('缺少配置文本');
  const target = layer.path;
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const temporaryPath = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  const mode = isFile(target) ? fs.statSync(target).mode & 0o777 : 0o600;
  try {
    fs.writeFileSync(temporaryPath, layer.text, { encoding: 'utf8', mode });
    fs.renameSync(temporaryPath, target);
  } catch (error) {
    try {
      fs.rmSync(temporaryPath, { force: true });
    } catch {
      // 保留原始写入错误。
    }
    throw error;
  }
}
