import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = await mkdtemp(path.join(tmpdir(), 'estudismo-mind-map-test-'));
const outfile = path.join(out, 'tests.mjs');
await build({
	entryPoints: [path.join(here, 'core.test.ts')],
	bundle: true,
	platform: 'node',
	format: 'esm',
	outfile,
	alias: { obsidian: path.join(here, 'obsidian-stub.ts') },
	logLevel: 'error',
});
const { status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', outfile], { stdio: 'inherit', timeout: 60_000 });
await rm(out, { recursive: true, force: true });
process.exit(status ?? 1);
