// Whatever this prints becomes part of a new tab's context, so "continue" is enough of a prompt.
import { spawnSync } from 'node:child_process'; import { dirname, join } from 'node:path'; import { fileURLToPath } from 'node:url';
const kit = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit.mjs');
console.log('[tomato-live project state]\n' + spawnSync(process.execPath, [kit, 'next'], { encoding: 'utf8' }).stdout + '\nIf the user says "continue", carry out exactly this module by following CLAUDE.md.');
