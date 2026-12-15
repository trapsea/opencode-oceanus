import { homedir } from 'node:os';
import { join } from 'node:path';

/** 自动更新的独立缓存目录。 */
export function getUpdateCacheRoot(platform: NodeJS.Platform = process.platform): string {
  const base = platform === 'win32'
    ? process.env.LOCALAPPDATA || process.env.APPDATA || join(homedir(), 'AppData', 'Local')
    : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(base, 'opencode-oceanus', 'update');
}
