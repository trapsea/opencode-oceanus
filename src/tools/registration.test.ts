import { describe, expect, test } from 'bun:test';
import { registerOceanusTools } from './index';
import type { PluginConfig } from '../config/schema';
import type { ToolDefinition, ToolingContext } from '../runtime/types';

function mockContext(added: ToolDefinition[]): ToolingContext {
  return {
    tool: {
      transform: async (cb) => {
        cb({ add: (tool) => added.push(tool) });
      },
      hook: async () => {},
    },
  } as unknown as ToolingContext;
}

describe('工具注册目录', () => {
  test('仅注册四个核心工具，不注册 CBM 包装工具', async () => {
    const added: ToolDefinition[] = [];
    await registerOceanusTools(mockContext(added), {} as PluginConfig);
    expect(added.map(tool => tool.name).sort()).toEqual([
      'ast_grep_replace', 'ast_grep_search', 'clipboard_image', 'oceanus_config_generate',
    ]);
  });
});
