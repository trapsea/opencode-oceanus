import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');

describe('OpenCode Desktop GUI 包清单', () => {
  test('package.json 导出 ./gui-experimental 且 files 包含 gui', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version: string;
      exports: Record<string, unknown>;
      files: string[];
    };
    expect(pkg.exports['./gui-experimental']).toBe('./gui/plugin.toml');
    expect(pkg.files).toContain('gui');
    expect(existsSync(join(root, 'gui', 'plugin.toml'))).toBe(true);
    expect(existsSync(join(root, 'gui', 'init.ts'))).toBe(true);
    expect(existsSync(join(root, 'gui', 'config.ts'))).toBe(true);
  });

  test('plugin.toml 清单与包版本/入口/能力一致', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
    const raw = readFileSync(join(root, 'gui', 'plugin.toml'), 'utf8');
    const value = (key: string) => {
      const match = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, 'm').exec(raw);
      return match?.[1];
    };
    expect(value('id')).toBe('opencode-oceanus');
    expect(value('name')).toBe('Oceanus');
    expect(value('version')).toBe(pkg.version);
    expect(value('contract')).toBe('1.22');
    expect(value('entry')).toBe('init.ts');
    expect(raw).toMatch(/^capabilities\s*=\s*\["server-rpc"\]/m);
    expect(raw).not.toMatch(/^app\s*=/m);
  });

  test('GUI 文件夹包含独立 TypeScript 配置', () => {
    const config = JSON.parse(readFileSync(join(root, 'gui', 'tsconfig.json'), 'utf8')) as {
      extends?: string;
    };
    expect(config.extends).toBe('@opencode/plugin/gui-experimental/tsconfig.json');
  });
});
