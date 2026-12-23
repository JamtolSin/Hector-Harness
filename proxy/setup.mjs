import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

process.chdir(import.meta.dirname);
for (const dir of ['.local/ocx', '.local/codex']) mkdirSync(dir, { recursive: true });
if (!existsSync('.local/token')) {
  writeFileSync('.local/token', randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
}
const config = JSON.parse(readFileSync('config.json', 'utf8'));
config.apiKeys = [{
  id: 'vibe-local',
  createdAt: new Date().toISOString(),
  name: 'Vibe local',
  key: readFileSync('.local/token', 'utf8').trim(),
  allowedProviders: [config.defaultProvider],
}];
writeFileSync('.local/ocx/config.json', JSON.stringify(config, null, 2), { flag: 'wx', mode: 0o600 });
