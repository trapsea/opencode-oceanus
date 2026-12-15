import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { getUpdateCacheRoot } from './paths';

describe('自动更新缓存', () => {
  test('不受 CBM_CACHE_DIR 影响', () => {
    const previous = process.env.CBM_CACHE_DIR;
    try {
      process.env.CBM_CACHE_DIR = '/tmp/legacy-cbm';
      expect(getUpdateCacheRoot('linux')).toEndWith(join('opencode-oceanus', 'update'));
      expect(getUpdateCacheRoot('linux')).not.toContain('legacy-cbm');
    } finally {
      if (previous === undefined) delete process.env.CBM_CACHE_DIR;
      else process.env.CBM_CACHE_DIR = previous;
    }
  });
});
