import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TFile, TFolder } from 'obsidian';
import { draftId } from '../src/core/node';
import { parseReady, tallyProperty, tallyTasks } from '../src/core/progress';
import { applyLayout, boundsOf, restingPosition } from '../src/core/layout';
import { leadingGroup, LENS_COLORS, readLens, suggestLensKeys } from '../src/core/lens';
import { type MapLink, placeLinks, readLinks } from '../src/core/links';
import { MapModel, type ModelInput } from '../src/core/model';
import type { MapNode } from '../src/core/node';
import { Physics, type PhysicsInput } from '../src/core/physics';
import { hasBalloons, type PropertyRow, propertyRows, readable } from '../src/core/properties';
import { createRule, type Facts, matchesRule, type Rule } from '../src/core/rules';
import { VaultIndex } from '../src/core/vault-index';
import { IconizeBridge, isEmoji } from '../src/integrations/iconize';
import { floatingPlaces, layoutBalloon, wrap } from '../src/render/balloons';
import { contrastBetween, contrastOn, toHex, toRgb } from '../src/render/color';
import type { Theme } from '../src/render/theme';
import { addressOf, coverOf } from '../src/render/covers';
import { linkCurve, Outline } from '../src/render/link-paths';
import { regionsOf } from '../src/render/regions';
import { branchRoute, lanesOf, pointsOf, roughen } from '../src/render/routes';
import { dress, groundOf, linesOf, toneFor } from '../src/render/skins';
import { growFolders } from '../src/view/styling';
import { parseEmbed } from '../src/view/embed-options';
import { type Align, ALIGNMENTS, DEFAULT_SETTINGS, hydrateSettings, type LayoutMode, LAYOUT_MODES, LINE_STYLES, LOOK_KEYS, renameKeys, SKINS } from '../src/settings/settings';

type Tree = { [name: string]: Tree | Record<string, unknown> | null };
const FM = Symbol('frontmatter');
/** One character per checkbox, as in `x x-`. */
const TASKS = '__tasks';
const note = (frontmatter: Record<string, unknown> = {}) => ({ [FM]: frontmatter }) as never;

function vault(tree: Tree) {
	const meta = new Map<string, Record<string, unknown>>();
	const files: TFile[] = [];
	const make = (name: string, value: Tree, parent: TFolder | null): TFolder => {
		const folder = new TFolder();
		folder.name = name;
		folder.parent = parent;
		folder.path = !parent ? '/' : parent.path === '/' ? name : `${parent.path}/${name}`;
		for (const [key, child] of Object.entries(value)) {
			const isNote = child === null || (typeof child === 'object' && FM in (child as object));
			if (!isNote) {
				folder.children.push(make(key, child as Tree, folder));
				continue;
			}
			const file = new TFile();
			file.name = key;
			file.parent = folder;
			file.path = folder.path === '/' ? key : `${folder.path}/${key}`;
			file.extension = key.split('.').pop() ?? '';
			file.basename = key.slice(0, -file.extension.length - 1);
			if (child) meta.set(file.path, (child as never)[FM]);
			folder.children.push(file);
			files.push(file);
		}
		return folder;
	};
	const root = make('', tree, null);
	const app = {
		vault: { getRoot: () => root, getMarkdownFiles: () => files },
		metadataCache: {
			getFileCache: (file: TFile) => {
				const frontmatter = meta.get(file.path);
				const tasks = frontmatter?.[TASKS as never] as string | undefined;
				return { frontmatter, tags: (frontmatter?.['tags'] as string[]) ?? [], listItems: tasks && Array.from(tasks, (task) => ({ task })) };
			},
		},
	};
	return app as never;
}

function big(folders: number, files: number, depth: number): Tree {
	const tree: Tree = {};
	for (let i = 0; i < files; i++) tree[`note ${i}.md`] = null;
	if (depth > 0) for (let i = 0; i < folders; i++) tree[`folder ${i}`] = big(folders, files, depth - 1);
	return tree;
}

function open(app: never, layout: LayoutMode, settings = hydrateSettings(null)) {
	const index = new VaultIndex(app, settings);
	index.rebuild();
	const expanded = new Set<string>();
	const walk = (path: string) => index.get(path)?.folders.forEach((f) => (expanded.add(f.path), walk(f.path)));
	walk('/');
	const input: ModelInput = {
		index, settings, layout, rootPath: '/', vaultName: 'Vault', expanded, limits: new Map(), spawn: { x: 0, y: 0 },
	};
	const model = new MapModel();
	const refresh = () => {
		model.sync(input);
		for (const node of model.order) size(node, layout);
		applyLayout(model.root!, layout, { spacing: 1, columns: settings.columns, align: settings.align });
	};
	refresh();
	return { model, input, refresh, settings, index, expanded };
}

function size(node: MapNode, layout: LayoutMode) {
	node.labelBelow = layout === 'radial' || layout === 'organic';
	node.textWidth = (node.name.length + 3) * 7;
	node.fontSize = 13;
	node.badge = node.labelBelow ? 18 : 8;
	node.w = node.labelBelow ? node.badge : node.textWidth + 40;
	node.h = node.labelBelow ? node.badge : 26;
}

function physicsInput(model: MapModel, mode: LayoutMode): PhysicsInput {
	return { order: model.order, dying: model.dying, mode, bounce: 0.4, idleMotion: false, dragged: null, dragX: 0, dragY: 0, time: 0 };
}

const facts = (frontmatter: Record<string, unknown> | null, extra: Partial<Facts> = {}): Facts => ({
	path: 'Work/Plans/Note.md', name: 'Note', isFolder: false, tags: () => ['#work/urgent'], frontmatter: () => frontmatter, ...extra,
});
const rule = (partial: Partial<Rule>) => createRule(partial);

test('property rules compare values the way people read them', () => {
	const is = rule({ key: 'status', value: 'Done' });
	assert.ok(matchesRule(is, facts({ status: 'done ' })));
	assert.ok(matchesRule(is, facts({ Status: ['open', 'Done'] })));
	assert.ok(matchesRule(is, facts({ status: '[[Done|Finished]]' })));
	assert.ok(!matchesRule(is, facts({ status: 'Almost done' })));
	assert.ok(!matchesRule(is, facts(null)));
	assert.ok(matchesRule(rule({ key: 'draft', value: 'true' }), facts({ draft: true })));
	assert.ok(matchesRule(rule({ key: 'year', value: '2026' }), facts({ year: 2026 })));
	assert.ok(matchesRule(rule({ key: 'status', op: 'contains', value: 'don' }), facts({ status: 'Done' })));
	assert.ok(matchesRule(rule({ key: 'status', op: 'is-not', value: 'Done' }), facts({ status: 'open' })));
	assert.ok(!matchesRule(rule({ key: 'status', op: 'is-not', value: 'Done' }), facts({ other: 1 })));
	assert.ok(matchesRule(rule({ key: 'status', op: 'missing' }), facts({ other: 1 })));
	assert.ok(matchesRule(rule({ key: 'status', op: 'exists' }), facts({ status: null })));
});

test('unfinished, disabled and folder cases never match by accident', () => {
	assert.ok(!matchesRule(rule({}), facts({ status: 'Done' })));
	assert.ok(!matchesRule(rule({ key: 'status', value: ' ' }), facts({ status: '' })));
	assert.ok(!matchesRule(rule({ field: 'path', value: '/' }), facts(null)));
	assert.ok(!matchesRule(rule({ key: 'status', value: 'Done', enabled: false }), facts({ status: 'Done' })));
	assert.ok(!matchesRule(rule({ key: 'status', op: 'missing' }), facts(null, { isFolder: true })));
});

test('path, name and tag rules', () => {
	assert.ok(matchesRule(rule({ field: 'path', value: 'Work' }), facts(null)));
	assert.ok(matchesRule(rule({ field: 'path', value: 'work/plans/' }), facts(null)));
	assert.ok(!matchesRule(rule({ field: 'path', value: 'Wor' }), facts(null)));
	assert.ok(matchesRule(rule({ field: 'name', op: 'contains', value: 'ot' }), facts(null)));
	assert.ok(matchesRule(rule({ field: 'tag', value: 'work' }), facts(null)));
	assert.ok(!matchesRule(rule({ field: 'tag', value: 'wor' }), facts(null)));
});

test('the index hides filtered notes, attachments and counts what is left', () => {
	const settings = hydrateSettings({ exclude: [rule({ key: 'status', value: 'archived' })] });
	const app = vault({
		A: { 'one.md': note({ status: 'archived' }), 'two.md': null, 'pic.png': null },
		B: { 'three.md': note({ status: 'archived' }) },
	});
	const index = new VaultIndex(app, settings);
	index.rebuild();
	assert.equal(index.get('/')?.count, 1);
	assert.deepEqual(index.get('A')?.files.map((f) => f.name), ['two.md']);
	assert.equal(index.get('/')?.folders.length, 2);
	settings.showEmptyFolders = false;
	settings.showAttachments = true;
	index.rebuild();
	assert.deepEqual(index.get('/')?.folders.map((f) => f.name), ['A']);
	assert.equal(index.get('A')?.count, 2);
});

test('large folders are cut and never lose items', () => {
	const { model, input, refresh } = open(vault({ Big: big(0, 75, 0) }), 'tree');
	const folder = model.nodes.get('Big')!;
	assert.equal(folder.children.length, 31);
	assert.equal(folder.children[30]!.kind, 'more');
	assert.equal(folder.children[30]!.count, 45);
	(input.limits as Map<string, number>).set('Big', 75);
	refresh();
	assert.equal(model.nodes.get('Big')!.children.length, 75);
});

for (const layout of ['mindmap', 'tree'] as const) {
	test(`${layout}: no two nodes overlap`, () => {
		const { model } = open(vault(big(3, 4, 3)), layout);
		const { order } = model;
		assert.ok(order.length > 100);
		for (let i = 0; i < order.length; i++) {
			for (let j = i + 1; j < order.length; j++) {
				const a = order[i]!, b = order[j]!;
				const apart = Math.abs(a.tx - b.tx) >= (a.w + b.w) / 2 - 0.01 || Math.abs(a.ty - b.ty) >= (a.h + b.h) / 2 - 0.01;
				assert.ok(apart, `${a.id} overlaps ${b.id}`);
			}
		}
	});
}

test('radial: circles never overlap', () => {
	const { order } = open(vault(big(4, 5, 2)), 'radial').model;
	for (let i = 0; i < order.length; i++) {
		for (let j = i + 1; j < order.length; j++) {
			const a = order[i]!, b = order[j]!;
			assert.ok(Math.hypot(a.tx - b.tx, a.ty - b.ty) >= (a.badge + b.badge) / 2 - 0.01, `${a.id} ${b.id}`);
		}
	}
});

test('mind map: opening a branch never sends another to the other side', () => {
	const { model, expanded, refresh } = open(vault(big(6, 2, 2)), 'mindmap');
	const sides = () => model.root!.children.map((child) => child.dir);
	const before = sides();
	expanded.clear();
	refresh();
	assert.deepEqual(sides(), before);
	assert.ok(before.includes(1) && before.includes(-1));
});

test('mind map: a main branch dragged across the center turns around', () => {
	const settings = hydrateSettings(null);
	settings.pins.mindmap['folder 0'] = [-1200, 0];
	const { model } = open(vault(big(4, 2, 1)), 'mindmap', settings);
	const branch = model.nodes.get('folder 0')!;
	assert.equal(branch.dir, -1);
	assert.ok(branch.children.every((child) => child.tx < branch.tx));
});

for (const mode of LAYOUT_MODES) {
	test(`${mode}: motion settles, stays finite and stops`, () => {
		const { model } = open(vault(big(4, 5, 2)), mode);
		const physics = new Physics();
		physics.reheat(1);
		const input = physicsInput(model, mode);
		let frames = 0;
		while (physics.step(1 / 60, input) && frames < 1200) frames++;
		assert.ok(frames < 1200, 'still moving after 20 seconds');
		for (const node of model.order) {
			assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
			assert.equal(node.scale, 1);
			if (mode === 'organic') continue;
			const rest = restingPosition(node, mode);
			assert.ok(Math.hypot(rest.x - node.x, rest.y - node.y) < 1, node.id);
		}
	});
}

test('organic: branches spread out instead of piling up', () => {
	const { model } = open(vault(big(4, 6, 2)), 'organic');
	const physics = new Physics();
	physics.settle(physicsInput(model, 'organic'));
	let touching = 0;
	const { order } = model;
	for (let i = 0; i < order.length; i++)
		for (let j = i + 1; j < order.length; j++)
			if (Math.hypot(order[i]!.x - order[j]!.x, order[i]!.y - order[j]!.y) < 16) touching++;
	assert.ok(touching < order.length * 0.05, `${touching} of ${order.length} touching`);
});

test('a dragged branch keeps its children together and stays where it was left', () => {
	const { model, settings, refresh } = open(vault(big(3, 3, 1)), 'tree');
	const physics = new Physics();
	physics.settle(physicsInput(model, 'tree'));
	const branch = model.nodes.get('folder 1')!;
	const child = branch.children[0]!;
	const gap = [child.x - branch.x, child.y - branch.y];
	settings.pins.tree['folder 1'] = [300, -220];
	refresh();
	const input = physicsInput(model, 'tree');
	for (let i = 0; i < 600 && physics.step(1 / 60, input); i++);
	assert.ok(Math.abs(branch.x - (branch.tx + 300)) < 1);
	assert.ok(Math.abs(child.x - branch.x - gap[0]!) < 1 && Math.abs(child.y - branch.y - gap[1]!) < 1);
});

test('closed branches leave, reopened ones come back, renamed ones keep their place', () => {
	const { model, expanded, refresh } = open(vault(big(2, 3, 1)), 'mindmap');
	const physics = new Physics();
	physics.settle(physicsInput(model, 'mindmap'));
	const kept = model.nodes.get('folder 0/note 0.md')!;
	expanded.delete('folder 0');
	refresh();
	assert.equal(model.dying.length, 3);
	expanded.add('folder 0');
	refresh();
	assert.equal(model.nodes.get('folder 0/note 0.md'), kept);
	assert.equal(model.dying.length, 0);
	model.rename('folder 0', 'renamed');
	assert.equal(model.nodes.get('renamed/note 0.md'), kept);
	expanded.delete('folder 1');
	refresh();
	const input = physicsInput(model, 'mindmap');
	for (let i = 0; i < 300; i++) physics.step(1 / 60, input);
	assert.equal(model.dying.length, 0);
});

test('bounds contain every node', () => {
	const { model } = open(vault(big(3, 3, 2)), 'mindmap');
	const bounds = boundsOf(model.order, 'mindmap')!;
	for (const node of model.order) assert.ok(node.tx >= bounds.minX && node.tx <= bounds.maxX && node.ty >= bounds.minY && node.ty <= bounds.maxY);
});

test('settings never share state with the defaults, and follow renames', () => {
	const settings = hydrateSettings({ palette: 'ocean', pins: { tree: { a: [1, 2] } } as never });
	settings.pins.mindmap['x'] = [1, 1];
	settings.nodeColors['Work'] = '#fff';
	settings.nodeColors['Work/a.md'] = '#000';
	settings.nodeColors['Workshop'] = '#111';
	assert.deepEqual(DEFAULT_SETTINGS.pins.mindmap, {});
	assert.deepEqual(settings.pins.tree, { a: [1, 2] });
	assert.ok(renameKeys(settings.nodeColors, 'Work', 'Job'));
	assert.deepEqual(Object.keys(settings.nodeColors).sort(), ['Job', 'Job/a.md', 'Workshop']);
	assert.ok(!renameKeys(settings.nodeColors, 'missing', 'other'));
});

test('Iconize: direct icons, rules, frontmatter and emoji', () => {
	const plugin = {
		getData: () => ({ A: 'TiBooks', B: { iconName: 'LiHome', iconColor: '#ff0000' }, settings: {} }),
		getSettings: () => ({
			rules: [{ rule: '^Daily', icon: 'LiSun', color: '#00ff00', order: 0, for: 'files' }],
			iconInFrontmatterEnabled: true,
		}),
	};
	const bridge = new IconizeBridge({ plugins: { plugins: { 'obsidian-icon-folder': plugin } } } as never);
	bridge.refresh();
	assert.deepEqual(bridge.lookup('A', true, null), { name: 'TiBooks', color: null });
	assert.deepEqual(bridge.lookup('B', true, null), { name: 'LiHome', color: '#ff0000' });
	assert.deepEqual(bridge.lookup('x/Daily 1.md', false, null), { name: 'LiSun', color: '#00ff00' });
	assert.deepEqual(bridge.lookup('x/Daily', true, null), { name: null, color: null });
	assert.deepEqual(bridge.lookup('z.md', false, { icon: '🔥' }), { name: '🔥', color: null });
	assert.deepEqual(bridge.lookup('settings', false, null), { name: null, color: null });
	assert.ok(isEmoji('🔥') && isEmoji('👩‍💻') && isEmoji('🇧🇷') && !isEmoji('LiHome') && !isEmoji('12'));
	const missing = new IconizeBridge({} as never);
	missing.refresh();
	assert.equal(missing.available, false);
	assert.deepEqual(missing.lookup('A', true, null), { name: null, color: null });
});

test('colors parse and stay readable', () => {
	assert.deepEqual(toRgb('#fff'), [255, 255, 255]);
	assert.deepEqual(toRgb('rgb(1, 2, 3)'), [1, 2, 3]);
	assert.equal(toHex([10, 200, 7]), '#0ac807');
	assert.deepEqual(contrastOn([20, 20, 40]), [255, 255, 255]);
	assert.notDeepEqual(contrastOn([250, 240, 120]), [255, 255, 255]);
});

test('a node dropped on others makes room without piling them up', () => {
	const settings = hydrateSettings(null);
	const { model, refresh } = open(vault(big(8, 0, 1)), 'tree', settings);
	const physics = new Physics();
	physics.settle(physicsInput(model, 'tree'));
	const target = model.nodes.get('folder 4')!;
	const moved = model.nodes.get('folder 0')!;
	settings.pins.tree['folder 0'] = [target.tx - moved.tx, target.ty - moved.ty - 6];
	refresh();
	const input = physicsInput(model, 'tree');
	let frames = 0;
	while (physics.step(1 / 60, input) && frames < 1200) frames++;
	assert.ok(frames < 1200, 'pushing never settles');
	const siblings = model.root!.children;
	for (const a of siblings) for (const b of siblings) {
		if (a.index >= b.index) continue;
		assert.ok(Math.abs(a.y - b.y) > 14, `${a.id} covers ${b.id}: ${Math.abs(a.y - b.y).toFixed(1)}`);
	}
});

test('organic: links of a new map rarely cross', () => {
	const { model } = open(vault(big(7, 3, 2)), 'organic');
	new Physics().settle(physicsInput(model, 'organic'));
	const links = model.order.filter((node) => node.parent && node.children.length > 0);
	const side = (a: MapNode, b: MapNode, c: MapNode) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
	let crossings = 0;
	for (const a of links) for (const b of links) {
		const [p, q] = [a.parent!, b.parent!];
		if (a.id >= b.id || p === q || a === q || b === p) continue;
		if (side(p, a, q) !== side(p, a, b) && side(q, b, p) !== side(q, b, a)) crossings++;
	}
	assert.ok(crossings <= 1, `${crossings} crossings`);
});

test('organic: thousands of nodes do not freeze the screen', () => {
	const { model } = open(vault(big(17, 16, 2)), 'organic');
	assert.ok(model.order.length > 5000);
	const physics = new Physics();
	const start = performance.now();
	physics.settle(physicsInput(model, 'organic'));
	assert.ok(performance.now() - start < 900, `settle took ${performance.now() - start}`);
	const costs: number[] = [];
	for (let i = 0; i < 40; i++) {
		const before = performance.now();
		physics.step(1 / 60, physicsInput(model, 'organic'));
		costs.push(performance.now() - before);
	}
	costs.sort((a, b) => a - b);
	assert.ok(costs[20]! < 40, `a frame takes ${costs[20]!.toFixed(1)} ms`);
});

test('organic: nobody is left behind when leaving a very tall mind map', () => {
	const settings = hydrateSettings(null);
	const { model } = open(vault(big(17, 16, 2)), 'mindmap', settings);
	const physics = new Physics();
	physics.settle(physicsInput(model, 'mindmap'));
	for (const node of model.order) size(node, 'organic');
	applyLayout(model.root!, 'organic', { spacing: 1, columns: true, align: 'free' });
	physics.reheat(1);
	const input = physicsInput(model, 'organic');
	for (let i = 0; i < 120; i++) physics.step(1 / 60, input);
	// Seventeen clusters of this size need a ring of about 1800 around the center.
	const lost = model.order.filter(
		(node) => node.parent && Math.hypot(node.x - node.parent.x, node.y - node.parent.y) > 3000,
	);
	const worst = lost.slice(0, 4).map((n) => `${n.id} ${Math.hypot(n.x - n.parent!.x, n.y - n.parent!.y).toFixed(0)} of ${n.linkLength.toFixed(0)} heat ${physics.heat.toFixed(2)}`);
	assert.equal(lost.length, 0, `${lost.length} lost nodes: ${worst.join('; ')}`);
});

const near = (a: MapNode, b: MapNode) =>
	Math.abs(a.tx - b.tx) < (a.w + b.w) / 2 - 0.01 && Math.abs(a.ty - b.ty) < (a.h + b.h) / 2 - 0.01;

for (const layout of ['mindmap', 'tree'] as const) {
	for (const files of [16, 31, 100, 500]) {
		test(`${layout}: ${files} notes become a block, in order, without overlaps`, () => {
			const settings = hydrateSettings({ chunk: 1000, columns: true });
			const { model } = open(vault({ A: big(2, 3, 1), Big: { ...big(3, files, 0), Sub: big(0, 20, 0) }, Z: big(1, 2, 1) }), layout, settings);
			const folder = model.nodes.get('Big')!;
			assert.equal(folder.grids.length, 1);
			const columns = folder.grids[0]!;
			assert.equal(columns.flat().length, files);
			assert.deepEqual(columns.flat().map((n) => n.index), [...columns.flat().keys()].map((i) => i + 1));
			const notes = columns.flat();
			const height = Math.max(...notes.map((n) => n.ty + n.h / 2)) - Math.min(...notes.map((n) => n.ty - n.h / 2));
			const width = Math.max(...notes.map((n) => n.tx + n.w / 2)) - Math.min(...notes.map((n) => n.tx - n.w / 2));
			assert.ok(height < (files * 35) / 1.9, `${files} notes are ${height} tall`);
			if (files >= 100) assert.ok(width / height > 0.7 && width / height < 2.4, `${width} x ${height}`);
			const { order } = model;
			for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) assert.ok(!near(order[i]!, order[j]!), `${order[i]!.id} ${order[j]!.id}`);
			for (const node of notes) assert.equal(Math.sign(node.tx - folder.tx), folder.dir);
		});
	}
}

test('columns are optional, and leave no trace in the round layouts', () => {
	const off = open(vault({ Big: big(0, 60, 0) }), 'tree', hydrateSettings({ chunk: 100 })).model;
	assert.equal(off.nodes.get('Big')!.grids.length, 0);
	const { model, settings } = open(vault({ Big: big(0, 60, 0) }), 'tree', hydrateSettings({ chunk: 100, columns: true }));
	assert.equal(model.nodes.get('Big')!.grids.length, 1);
	applyLayout(model.root!, 'radial', settings);
	assert.ok(model.order.every((n) => n.grids.length === 0 && n.column === 0));
});

test('progress: tasks and properties add up through folders', () => {
	assert.deepEqual(tallyTasks([{ task: 'x' }, { task: ' ' }, { task: '-' }, {}, { task: 'X' }, { task: '/' }]), { done: 2, total: 4 });
	assert.deepEqual(tallyTasks(undefined), { done: 0, total: 0 });
	const ready = parseReady(' Done , [[Archive|old]],, ');
	assert.deepEqual([...ready], ['done', 'archive']);
	assert.deepEqual(tallyProperty({ Status: ['draft', 'DONE'] }, 'status', ready), { done: 1, total: 1 });
	assert.deepEqual(tallyProperty({ status: '' }, 'status', ready), { done: 0, total: 0 });
	assert.deepEqual(tallyProperty(null, 'status', ready), { done: 0, total: 0 });

	const app = vault({ P: { 'a.md': note({ [TASKS]: 'xx ' }), Q: { 'b.md': note({ [TASKS]: ' ', status: 'old' }) } }, 'c.md': note() });
	const settings = hydrateSettings({ progress: 'tasks', showNotes: false });
	const index = new VaultIndex(app, settings);
	index.rebuild();
	assert.deepEqual(index.tally('P'), { done: 2, total: 4 });
	assert.deepEqual(index.tally('/'), { done: 2, total: 4 });
	assert.equal(index.tally('c.md'), null);
	settings.exclude.push(rule({ key: 'status', value: 'old' }));
	index.rebuild();
	assert.deepEqual(index.tally('P'), { done: 2, total: 3 });
	settings.progress = 'off';
	index.rebuild();
	assert.equal(index.tally('P'), null);
});

test('lens: values get colors that filters and focus never change', () => {
	const tree: Tree = { A: { 'n.md': note() }, B: {} };
	for (const [i, value] of ['Active', 'active', '[[Done|Finished]]', 'Draft', 'Draft', 'Draft'].entries()) {
		(tree[i < 4 ? 'A' : 'B'] as Tree)[`${i}.md`] = note({ status: value });
	}
	const app = vault(tree);
	const settings = hydrateSettings(null);
	const index = new VaultIndex(app, settings);
	index.rebuild();
	const lens = { kind: 'property', key: 'Status' } as const;
	const all = readLens(app, index, lens, '/', {});
	assert.deepEqual(all.groups.filter((g) => g.count).map((g) => [g.label, g.role, g.count]), [['Active', 'value', 2], ['Draft', 'value', 3], ['Finished', 'value', 1], ['', 'none', 1]]);
	const color = (reading: typeof all, label: string) => reading.groups.find((g) => g.label === label)?.color;
	const focused = readLens(app, index, lens, 'B', {});
	assert.equal(color(focused, 'Draft'), color(all, 'Draft'));
	assert.equal(focused.groups.reduce((sum, g) => sum + g.count, 0), 2);
	settings.exclude.push(rule({ key: 'status', value: 'active' }));
	index.rebuild();
	const filtered = readLens(app, index, lens, '/', {});
	assert.equal(color(filtered, 'Draft'), color(all, 'Draft'));
	assert.equal(filtered.groups.find((g) => g.label === 'Active')!.count, 0);
	assert.equal(readLens(app, index, lens, '/', { status: { draft: '#123456' } }).groups.find((g) => g.label === 'Draft')!.color, '#123456');
	assert.equal(all.groups[leadingGroup(all, all.folders.get('A')!)]!.label, 'Active');
	assert.deepEqual(suggestLensKeys(app), ['status']);
});

test('lens: a ninth value joins the others, and dates go from lit to faded', () => {
	const tree: Tree = {};
	for (let i = 0; i < 12; i++) for (let j = 0; j <= i; j++) tree[`${i} ${j}.md`] = note({ kind: `v${i}` });
	const app = vault(tree);
	const index = new VaultIndex(app, hydrateSettings(null));
	index.rebuild();
	const { groups } = readLens(app, index, { kind: 'property', key: 'kind' }, '/', {});
	const values = groups.filter((g) => g.role === 'value');
	assert.equal(values.length, LENS_COLORS.length);
	assert.equal(new Set(values.map((g) => g.color)).size, LENS_COLORS.length);
	assert.deepEqual(values.map((g) => g.label), ['v4', 'v5', 'v6', 'v7', 'v8', 'v9', 'v10', 'v11']);
	assert.equal(groups.find((g) => g.role === 'other')!.count, 1 + 2 + 3 + 4);

	const day = 86_400_000;
	const files = [...index.all()] as TFile[];
	files.forEach((file, i) => (file.stat = { ...file.stat, mtime: 1000 * day - i * 7 * day }));
	const time = readLens(app, index, { kind: 'edited', key: '' }, '/', {}, 1000 * day);
	assert.equal(time.groups.reduce((sum, g) => sum + g.count, 0), files.length);
	assert.deepEqual(time.groups.slice(0, 3).map((g) => g.count), [1, 0, 4]);
	assert.equal(leadingGroup(time, time.folders.get('/')!), 0);
});

test('a draft waits next to its sibling, then the real item takes its place without a jump', () => {
	const { model, input, refresh, index } = open(vault(big(3, 3, 1)), 'mindmap');
	const ids = (path: string) => model.nodes.get(path)!.children.map((n) => n.id);
	input.draft = { parent: 'folder 0', after: 'folder 0/note 0.md', isFolder: false, text: '' };
	refresh();
	const id = draftId('folder 0');
	assert.equal(ids('folder 0')[1], id);
	input.draft = { parent: 'folder 0/note 1.md', after: null, isFolder: false, text: 'New' };
	refresh();
	assert.deepEqual(ids('folder 0/note 1.md'), [draftId('folder 0/note 1.md')]);
	input.draft = { parent: '/', after: null, isFolder: true, text: '' };
	refresh();
	assert.equal(ids('/')[3], draftId('/'));

	const draft = model.nodes.get(draftId('/'))!;
	draft.x = 321;
	draft.y = -45;
	model.adoptDraft('/', 'zz.md');
	input.draft = null;
	const file = new TFile();
	Object.assign(file, { path: 'zz.md', name: 'zz.md', basename: 'zz', parent: index.get('/')!.folder });
	index.get('/')!.folder.children.push(file);
	index.rebuild();
	refresh();
	const born = model.nodes.get('zz.md')!;
	assert.deepEqual([born.x, born.y, born.scale], [321, -45, 1]);
	assert.ok(!model.dying.some((n) => n.kind === 'draft' && n.path === '/'));
	assert.ok(![...model.nodes.values()].some((n) => n.kind === 'draft'));
});

test('maps inside notes read their options and ignore the rest', () => {
	assert.deepEqual(parseEmbed('view: Active projects\nheight: 300'), { view: 'Active projects', folder: null, layout: null, lens: null, connections: null, depth: null, height: 300 });
	const custom = parseEmbed('Folder: /Work/Plans/\nlayout: RADIAL\nlens: status\ndepth: 9\nheight: 5\nfoo: bar\nnonsense');
	assert.deepEqual(custom, { view: null, folder: 'Work/Plans', layout: 'radial', lens: { kind: 'property', key: 'status' }, connections: null, depth: 5, height: 160 });
	assert.deepEqual(parseEmbed('lens: edited').lens, { kind: 'edited', key: '' });
	assert.equal(parseEmbed('layout: spiral').layout, null);
	assert.equal(parseEmbed('').height, 420);
});

test('settings from version 1.0 gain the new options and keep everything else', () => {
	const old = { layout: 'radial', nodeColors: { A: '#fff' }, pins: { mindmap: { A: [1, 2] } } } as never;
	const settings = hydrateSettings(old);
	assert.equal(settings.layout, 'radial');
	assert.deepEqual(settings.pins.mindmap, { A: [1, 2] });
	assert.equal(settings.lens, null);
	assert.equal(settings.progress, 'off');
	assert.deepEqual(settings.views, []);
	settings.views.push({} as never);
	settings.lensColors['x'] = {};
	assert.equal(DEFAULT_SETTINGS.views.length, 0);
	assert.deepEqual(DEFAULT_SETTINGS.lensColors, {});
});

function overlapping(model: MapModel): string[] {
	const boxes = model.order.map((n) => ({ n, ...restingPosition(n, 'mindmap') }));
	const found: string[] = [];
	for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
		const [a, b] = [boxes[i]!, boxes[j]!];
		if (Math.abs(a.x - b.x) < (a.n.w + b.n.w) / 2 && Math.abs(a.y - b.y) < (a.n.h + b.n.h) / 2) found.push(`${a.n.id} x ${b.n.id}`);
	}
	return found;
}

/** Position from the parent, as someone looking at the map sees it. */
function seen(node: MapNode): [number, number] {
	const [me, parent] = [restingPosition(node, 'mindmap'), restingPosition(node.parent!, 'mindmap')];
	return [me.x - parent.x, me.y - parent.y];
}

for (const layout of ['mindmap', 'tree'] as const) {
	test(`${layout}: whatever is dragged, opened or closed, nothing ends up covered`, () => {
		let seed = 7;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		for (let round = 0; round < 24; round++) {
			const settings = hydrateSettings({ columns: round % 3 === 0 });
			const { model, expanded, refresh, input } = open(vault(big(4, 3 + (round % 5) * 5, 2)), layout, settings);
			const everything = [...expanded];
			for (let step = 0; step < 12; step++) {
				if (random() < 0.45) {
					const node = model.order[1 + Math.floor(random() * (model.order.length - 1))]!;
					if (node.kind === 'more') continue;
					const far = random() < 0.3 ? 900 : 90;
					settings.pins[layout][node.path] = [Math.round((random() - 0.5) * far), Math.round((random() - 0.5) * far * 2)];
				} else {
					const path = everything[Math.floor(random() * everything.length)]!;
					if (!expanded.delete(path)) expanded.add(path);
				}
				refresh();
				assert.deepEqual(overlapping(model), [], `round ${round}, step ${step}`);
				assert.ok(model.order.every((n) => Number.isFinite(n.tx) && Number.isFinite(n.ty)));
			}
			assert.equal(input.layout, layout);
		}
	});
}

test('a node placed by hand stays put and keeps its neighbors in order while folders open and close', () => {
	const settings = hydrateSettings(null);
	const { model, expanded, refresh } = open(vault(big(6, 12, 2)), 'tree', settings);
	expanded.clear();
	refresh();
	const at = (i: number) => model.nodes.get(`folder ${i}`)!;
	// The last folder is taken above the second one, as when sorting by hand.
	settings.pins.tree['folder 5'] = [4, at(1).homeY - at(5).homeY - 14];
	refresh();
	const order = () => [...model.root!.children].filter((n) => n.isFolder).sort((a, b) => seen(a)[1] - seen(b)[1]).map((n) => n.name.slice(-1)).join('');
	assert.equal(order(), '051234');
	const before = seen(at(5));
	for (const path of ['folder 0', 'folder 1', 'folder 3', 'folder 5', 'folder 1/folder 2', 'folder 0', 'folder 1']) {
		if (!expanded.delete(path)) expanded.add(path);
		refresh();
		assert.equal(order(), '051234', path);
		const now = seen(at(5));
		assert.ok(Math.hypot(now[0] - before[0], now[1] - before[1]) < 1, `moved by ${now[1] - before[1]} after ${path}`);
		assert.deepEqual(overlapping(model), []);
	}
});

test('a branch dropped inside another is never mixed with its notes', () => {
	const settings = hydrateSettings(null);
	const { model, refresh } = open(vault({ A: big(0, 30, 0), B: big(0, 6, 0), 'z.md': null }), 'tree', settings);
	const [a, b] = [model.nodes.get('A')!, model.nodes.get('B')!];
	const home = seen(b);
	settings.pins.tree['B'] = [30, seen(a)[1] + 25 - home[1]];
	refresh();
	assert.deepEqual(overlapping(model), []);
	const column = [...a.children, ...b.children].sort((x, y) => restingPosition(x, 'tree').y - restingPosition(y, 'tree').y);
	const owners = column.map((n) => n.parent!.name).join('').replace(/(.)\1+/g, '$1');
	assert.ok(owners.length <= 3, owners);
});

test('making room for one moved node is quick on a huge map', () => {
	const settings = hydrateSettings(null);
	const { model, refresh } = open(vault(big(12, 28, 2)), 'mindmap', settings);
	assert.ok(model.order.length > 4000, String(model.order.length));
	settings.pins.mindmap['folder 3'] = [700, 420];
	settings.pins.mindmap['folder 5/folder 1'] = [-60, 300];
	refresh();
	const start = performance.now();
	applyLayout(model.root!, 'mindmap', { spacing: 1, columns: false, align: 'free' });
	const time = performance.now() - start;
	assert.ok(time < 400, `takes ${time.toFixed(0)} ms`);
});

/** Adds links to a fake vault: each source with its targets. */
function linked(app: never, links: Record<string, string[]>): never {
	const resolvedLinks = Object.fromEntries(Object.entries(links).map(([from, to]) => [from, Object.fromEntries(to.map((path) => [path, 1]))]));
	Object.assign((app as { metadataCache: object }).metadataCache, { resolvedLinks });
	return app;
}

const LINKED_VAULT: Tree = {
	Work: { 'a.md': null, 'b.md': null, Deep: { 'c.md': null, 'loose.md': null } },
	Home: { 'd.md': null, 'photo.png': null, 'board.canvas': null },
	'index.md': null,
};
const LINKS = {
	'Work/a.md': ['Work/b.md', 'Home/d.md', 'Work/a.md', 'gone.md'],
	'Work/b.md': ['Work/a.md', 'Home/photo.png'],
	'Work/Deep/c.md': ['Home/d.md'],
	'index.md': ['Work/a.md'],
};
const lines = (links: MapLink[]) => links.map(({ from, to, count }) => `${[from.path, to.path].sort().join(' - ')} x${count}`).sort();

test('connections: each pair counts once, and loose notes are found', () => {
	const app = linked(vault(LINKED_VAULT), LINKS);
	const { index } = open(app, 'mindmap');
	const all = readLinks(app, index, '/');
	assert.equal(all.pairs.length, 4);
	assert.equal(all.degree.get('Work/a.md'), 3);
	assert.deepEqual([all.linked, all.unlinked], [5, 1]);
	assert.deepEqual(all.folders.get('Work'), { linked: 3, unlinked: 1 });
	assert.deepEqual(all.folders.get('Home'), { linked: 1, unlinked: 0 }, 'a canvas is not a loose note');
	// Focused on a folder, a link that leaves it is not drawn, but the note is not loose either.
	const work = readLinks(app, index, 'Work');
	assert.deepEqual([work.pairs.length, work.linked, work.unlinked], [1, 3, 1]);
});

test('connections: hidden notes take their links with them', () => {
	const settings = hydrateSettings({ exclude: [createRule({ field: 'name', op: 'is', value: 'index' })] });
	const app = linked(vault({ 'index.md': null, 'x.md': null, 'y.md': null }), { 'index.md': ['x.md', 'y.md'] });
	const { index } = open(app, 'mindmap', settings);
	assert.deepEqual([readLinks(app, index, '/').pairs.length, readLinks(app, index, '/').unlinked], [0, 2]);
});

test('connections: closed folders gather the lines of what they hide', () => {
	const app = linked(vault(LINKED_VAULT), LINKS);
	const { model, index, expanded, refresh } = open(app, 'mindmap');
	const reading = readLinks(app, index, '/');
	const opened = placeLinks(reading, model, index);
	assert.deepEqual(lines(opened), ['Home/d.md - Work/Deep/c.md x1', 'Home/d.md - Work/a.md x1', 'Work/a.md - Work/b.md x1', 'Work/a.md - index.md x1']);
	for (const link of opened) link.shown = 1;

	expanded.delete('Work');
	refresh();
	const closed = placeLinks(reading, model, index, opened);
	const [staying, leaving] = [closed.filter((link) => !link.leaving), closed.filter((link) => link.leaving)];
	assert.deepEqual(lines(staying), ['Home/d.md - Work x2', 'Work - index.md x1']);
	assert.equal(leaving.length, 4, 'old lines fade instead of vanishing');
	assert.ok(staying.every((link) => link.shown === 0));

	expanded.delete('Home');
	refresh();
	assert.deepEqual(lines(placeLinks(reading, model, index)), ['Home - Work x2', 'Work - index.md x1']);
	assert.deepEqual(placeLinks({ pairs: [] }, model, index), []);
});

test('connections: notes behind "more", and maps without notes, still show where links go', () => {
	const names = Array.from({ length: 50 }, (_, i) => `n${String(i).padStart(2, '0')}.md`);
	const tree = { A: Object.fromEntries(names.map((name) => [name, null])), 'z.md': null } as Tree;
	const app = linked(vault(tree), { 'z.md': ['A/n01.md', 'A/n45.md', 'A/n46.md'] });
	const { model, index } = open(app, 'mindmap');
	const found = placeLinks(readLinks(app, index, '/'), model, index);
	assert.deepEqual(found.map(({ from, to, count }) => [from, to].find((n) => n.name !== 'z')!.kind + count).sort(), ['more2', 'note1']);

	const bare = linked(vault(LINKED_VAULT), LINKS);
	const folders = open(bare, 'mindmap', hydrateSettings({ showNotes: false }));
	const between = placeLinks(readLinks(bare, folders.index, '/'), folders.model, folders.index);
	assert.deepEqual(lines(between), ['Home - Work x1', 'Home - Work/Deep x1']);
});

test('connections: lines leave from the free side of a note, and cross only to the other half', () => {
	const { model } = open(vault(big(4, 3, 1)), 'mindmap');
	for (const node of model.order) Object.assign(node, { x: restingPosition(node, 'mindmap').x, y: restingPosition(node, 'mindmap').y, scale: 1 });
	const notes = model.order.filter((node) => node.kind === 'note' && node.depth === 2);
	const reach = (node: MapNode) => node.w / 2;
	notes[2]!.w = 700;
	const outline = new Outline(model.order, reach);
	const curve = (a: MapNode, b: MapNode) => linkCurve(a, b, 'mindmap', model.root, reach, outline);
	for (const a of notes) for (const b of notes) {
		if (a === b) continue;
		const c = curve(a, b);
		assert.ok(Object.values(c).every(Number.isFinite));
		if (a.dir === b.dir) assert.ok(a.dir * c.ax > a.dir * a.x + a.w / 2 && a.dir * c.x1 > a.dir * a.x, 'arc goes outward');
		if (a.dir === b.dir) {
			const between = notes.filter((n) => n.dir === a.dir && n.y >= Math.min(a.y, b.y) && n.y <= Math.max(a.y, b.y));
			assert.ok(between.every((n) => a.dir * c.ax > a.dir * n.x + n.w / 2), 'arc goes around longer names in between');
		} else assert.ok(Math.abs(c.x1) < Math.abs(a.x) && Math.abs(c.x2) < Math.abs(b.x), 'bridge leaves inward');
	}
});

test('connections: a vault with tens of thousands of links is read quickly', () => {
	const tree = big(10, 40, 2);
	const app = vault(tree);
	const { model, index } = open(app, 'mindmap');
	const paths = [...index.linkable()];
	const links: Record<string, string[]> = {};
	let seed = 11;
	const pick = () => paths[(seed = (seed * 16807) % 2147483647) % paths.length]!;
	for (let i = 0; i < 40000; i++) (links[pick()] ??= []).push(pick());
	linked(app, links);
	const start = performance.now();
	const reading = readLinks(app, index, '/');
	const middle = performance.now();
	const placed = placeLinks(reading, model, index);
	const end = performance.now();
	assert.ok(reading.pairs.length > 20000 && placed.length > 5000, `${reading.pairs.length} pairs, ${placed.length} lines`);
	assert.ok(middle - start < 400 && end - middle < 400, `reading ${(middle - start).toFixed(0)} ms, placing ${(end - middle).toFixed(0)} ms`);
});

test('connections: the option travels with views and with maps inside notes', () => {
	assert.equal(hydrateSettings(null).connections, false);
	assert.ok(LOOK_KEYS.includes('connections'));
	assert.equal(parseEmbed('connections: on').connections, true);
	assert.equal(parseEmbed('connections: off').connections, false);
	assert.equal(parseEmbed('lens: status').connections, null);
});

/** Where the line of an aligned column passes through a node. */
function lineOf(node: MapNode, layout: LayoutMode, align: Align): number {
	return restingPosition(node, layout).x + node.w * { free: 0, left: -0.5, center: 0, right: 0.5 }[align];
}

for (const layout of ['mindmap', 'tree'] as const) for (const align of ['left', 'center', 'right'] as const) {
	test(`align ${align}, ${layout}: columns stay on one line whatever is dragged, and nothing is covered`, () => {
		let seed = 11;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		for (let round = 0; round < 12; round++) {
			const settings = hydrateSettings({ align, columns: round % 3 === 2 });
			const { model, expanded, refresh } = open(vault(big(4, 3 + (round % 4) * 6, 2)), layout, settings);
			// Names of different sizes, or every alignment would look the same.
			const resize = () => {
				for (const node of model.order) node.w = 60 + ((node.name.length * 37 + node.index * 53) % 190);
				applyLayout(model.root!, layout, { spacing: 1, columns: settings.columns, align });
			};
			resize();
			const everything = [...expanded];
			for (let step = 0; step < 10; step++) {
				const node = model.order[1 + Math.floor(random() * (model.order.length - 1))]!;
				if (random() < 0.4) {
					const path = everything[Math.floor(random() * everything.length)]!;
					if (!expanded.delete(path)) expanded.add(path);
				} else if (node.kind !== 'more') {
					settings.pins[layout][node.path] = [Math.round((random() - 0.5) * 1400), Math.round((random() - 0.5) * 500)];
				}
				refresh();
				resize();
				assert.deepEqual(overlapping(model), [], `round ${round}, step ${step}`);
				for (const parent of model.order) for (const dir of [1, -1]) {
					const column = parent.children.filter((child) => child.dir === dir);
					if (settings.columns && column.filter((child) => !child.isFolder).length > 15) continue;
					const lines = column.map((child) => lineOf(child, layout, align));
					assert.ok(Math.max(...lines) - Math.min(...lines) < 0.01 || column.length === 0, `${parent.id}: ${lines}`);
				}
			}
		}
	});
}

test('align: every column of a big folder gets its own line', () => {
	const settings = hydrateSettings({ align: 'right', columns: true });
	const { model } = open(vault({ A: big(0, 60, 0) }), 'tree', settings);
	for (const node of model.order) node.w = 60 + ((node.index * 53) % 90);
	applyLayout(model.root!, 'tree', { spacing: 1, columns: true, align: 'right' });
	const columns = new Map<number, Set<number>>();
	for (const child of model.nodes.get('A')!.children) {
		if (!columns.has(child.column)) columns.set(child.column, new Set());
		columns.get(child.column)!.add(Math.round(lineOf(child, 'tree', 'right')));
	}
	assert.ok(columns.size > 1);
	for (const lines of columns.values()) assert.equal(lines.size, 1);
	assert.deepEqual(overlapping(model), []);
});

test('align: turning it off gives back the places chosen by hand', () => {
	const settings = hydrateSettings(null);
	settings.pins.mindmap = { 'folder 0': [140, 30], 'folder 1': [-60, 0], 'folder 3': [900, 0] };
	const { model, refresh } = open(vault(big(4, 3, 1)), 'mindmap', settings);
	const places = () => model.order.map((node) => { const p = restingPosition(node, 'mindmap'); return [node.id, node.dir, Math.round(p.x), Math.round(p.y)]; });
	const before = places();
	for (const align of ALIGNMENTS) {
		settings.align = align;
		refresh();
		const sides = model.order.map((node) => node.dir);
		assert.deepEqual(sides, before.map(([, dir]) => dir), align);
	}
	settings.align = 'free';
	refresh();
	assert.deepEqual(places(), before);
});

test('align: lines to a node start bending where its column starts', () => {
	const settings = hydrateSettings({ align: 'right' });
	const { model } = open(vault({ 'a.md': null, 'a much longer name.md': null }), 'tree', settings);
	const [long, short] = [...model.root!.children].sort((a, b) => b.w - a.w) as [MapNode, MapNode];
	assert.equal(long.leadTarget, 0);
	assert.ok(Math.abs(short.leadTarget - (long.w - short.w)) < 0.01);
	settings.align = 'free';
	applyLayout(model.root!, 'tree', settings);
	assert.equal(short.leadTarget, 0);
	settings.align = 'right';
	applyLayout(model.root!, 'tree', settings);
	applyLayout(model.root!, 'radial', settings);
	assert.equal(short.leadTarget, 0);
});

test('align: free by default, and it travels with views', () => {
	assert.equal(hydrateSettings({ layout: 'tree' }).align, 'free');
	assert.ok(LOOK_KEYS.includes('align'));
});

/** Everybody already at the place the layout gave. */
function settle(model: MapModel): MapNode[] {
	for (const node of model.order) Object.assign(node, { x: node.tx, y: node.ty, vx: 0, vy: 0, scale: 1, delay: 0 });
	return model.order;
}

test('lines: every style starts at the folder and ends at the item, in every layout', () => {
	for (const layout of LAYOUT_MODES) {
		const { model } = open(vault(big(2, 4, 3)), layout);
		const lanes = lanesOf(model.root!);
		for (const node of settle(model)) {
			if (!node.parent) continue;
			for (const style of LINE_STYLES) {
				const route = branchRoute(node.parent, node, layout, style, model.root, lanes.get(node) ?? null);
				assert.equal((route.length - 2) % 6, 0);
				assert.ok(route.every(Number.isFinite), `${layout} ${style}`);
				const [startX = 0, startY = 0] = route;
				const [endX = 0, endY = 0] = route.slice(-2);
				assert.ok(Math.abs(startX - node.parent.x) <= node.parent.w / 2 + 0.01 && Math.abs(startY - node.parent.y) <= node.parent.h / 2);
				assert.ok(Math.abs(endX - node.x) <= node.w / 2 + 0.01 && Math.abs(endY - node.y) < 0.01, `${layout} ${style}`);
			}
		}
	}
});

test('lines: the subway style only goes straight or at 45 degrees', () => {
	for (const layout of LAYOUT_MODES) {
		const { model } = open(vault(big(2, 4, 3)), layout);
		const lanes = lanesOf(model.root!);
		for (const node of settle(model)) {
			if (!node.parent) continue;
			const route = branchRoute(node.parent, node, layout, 'metro', model.root, lanes.get(node) ?? null);
			let [x = 0, y = 0] = route;
			for (let i = 6; i < route.length; i += 6) {
				const dx = Math.abs(route[i]! - x), dy = Math.abs(route[i + 1]! - y);
				const isTiny = Math.min(dx, dy) < 0.6;
				assert.ok(isTiny || Math.abs(dx - dy) < 0.01, `${layout} ${node.id}: ${dx} ${dy}`);
				[x, y] = [route[i]!, route[i + 1]!];
			}
		}
	}
});

test('lines: main branches of a subway map never cross on their way out', () => {
	const { model } = open(vault(big(1, 14, 2)), 'mindmap');
	settle(model);
	const lanes = lanesOf(model.root!);
	const routes = model.root!.children.map((node) => pointsOf(branchRoute(model.root!, node, 'mindmap', 'metro', model.root, lanes.get(node)!), 4));
	const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
	let compared = 0;
	for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
		const a = routes[i]!, b = routes[j]!;
		compared++;
		for (let m = 2; m < a.length; m += 2) for (let n = 2; n < b.length; n += 2) {
			const [ax, ay, bx, by] = [a[m - 2]!, a[m - 1]!, a[m]!, a[m + 1]!];
			const [cx, cy, dx, dy] = [b[n - 2]!, b[n - 1]!, b[n]!, b[n + 1]!];
			const crosses = side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
			assert.ok(!crosses, `branches ${i} and ${j} cross`);
		}
	}
	assert.ok(compared > 50);
});

test('lines: a hand-drawn line shakes a little, and always in the same way', () => {
	const route = [0, 0, 30, 0, 60, 40, 90, 40];
	const drawn = roughen(route, 5, 7);
	assert.deepEqual(drawn, roughen(route, 5, 7));
	assert.notDeepEqual(drawn, roughen(route, 6, 7));
	assert.ok(drawn.every((value, i) => Math.abs(value - route[i]!) <= 3.5));
});

test('areas: one branch never invades the area of another', () => {
	for (const layout of ['mindmap', 'tree'] as const) {
		const { model } = open(vault(big(2, 5, 6)), layout);
		const regions = regionsOf(settle(model), true, () => 0);
		assert.ok(regions.length > 10);
		for (const a of regions) for (const b of regions) {
			if (a.branch === b.branch) continue;
			const apartX = Math.max(Math.min(a.near, a.far), Math.min(b.near, b.far)) >= Math.min(Math.max(a.near, a.far), Math.max(b.near, b.far));
			const apartY = Math.max(a.top, b.top) >= Math.min(a.bottom, b.bottom);
			assert.ok(apartX || apartY, `${layout}: ${a.parent.id} and ${b.parent.id}`);
		}
	}
});

test('sizes: folders grow with what they hold, and everything goes back when turned off', () => {
	const { model } = open(vault({ Small: big(0, 2, 0), Large: big(0, 60, 0), Empty: {}, 'note.md': null }), 'mindmap');
	growFolders(model.order, true);
	const growth = (id: string) => model.nodes.get(id)!.growth;
	assert.ok(growth('Large') > growth('Small') && growth('Small') > growth('Empty'));
	assert.ok(growth('Large') < 1.8 && growth('Empty') > 0.8);
	assert.equal(growth('/'), 1);
	assert.equal(growth('note.md'), 1);
	growFolders(model.order, false);
	assert.ok(model.order.every((node) => node.growth === 1));
});

test('covers: links, embeds, Markdown and lists are all understood', () => {
	assert.equal(addressOf('[[a b.png]]'), 'a b.png');
	assert.equal(addressOf('![[x/a.png|200]]'), 'x/a.png');
	assert.equal(addressOf([['a.png']]), 'a.png');
	assert.equal(addressOf('![alt](x/a%20b.png)'), 'x/a b.png');
	assert.equal(addressOf('![alt](https://site.com/a%20b.png "title")'), 'https://site.com/a%20b.png');
	assert.equal(addressOf(' x/a.png '), 'x/a.png');
	for (const empty of ['', '  ', null, undefined, 3, true, {}, []]) assert.equal(addressOf(empty), null);
});

test('covers: the web is only used when allowed, and only images count', () => {
	const make = (path: string) => Object.assign(new TFile(), { path, name: path, extension: path.split('.').pop()! });
	const picture = make('a.png'), text = make('b.md'), owner = make('note.md');
	const read = (frontmatter: Record<string, unknown> | undefined, allowsWeb = false, file = owner) => {
		const found = (path: string) => [picture, text].find((item) => item.path === path) ?? null;
		const app = { metadataCache: { getFileCache: () => ({ frontmatter }), getFirstLinkpathDest: found }, vault: { getFileByPath: found } };
		return coverOf(app as never, file, ['cover', 'image'], allowsWeb);
	};
	assert.equal(read({ Cover: '[[a.png]]' }), picture);
	assert.equal(read({ cover: '[[b.md]]', image: 'a.png' }), picture);
	assert.equal(read({ image: 'a.png', cover: 'https://site.com/x' }), picture);
	assert.equal(read({ image: 'a.png', cover: 'https://site.com/x' }, true), 'https://site.com/x');
	assert.equal(read({ cover: 'https://site.com/x' }), null);
	assert.equal(read({ cover: 'javascript:alert(1)' }, true), null);
	assert.equal(read({ other: 'a.png' }), null);
	assert.equal(read(undefined), null);
	assert.equal(read(undefined, false, picture), picture);
});

test('looks: each one brings its line and background, and a choice made by hand wins', () => {
	assert.equal(linesOf({ skin: 'blueprint', lines: 'auto' }), 'metro');
	assert.equal(linesOf({ skin: 'blueprint', lines: 'curve' }), 'curve');
	assert.equal(groundOf({ skin: 'stars', backdrop: 'auto', backdropSkin: 'stars' }), 'sky');
	assert.equal(groundOf({ skin: 'stars', backdrop: 'none', backdropSkin: 'stars' }), 'none');
	assert.equal(groundOf({ skin: 'classic', backdrop: 'auto', backdropSkin: 'classic' }), 'dots');
});

test('looks: any folder color can be seen on any background', () => {
	const theme = { dark: true, background: [30, 30, 30], text: [220, 220, 220], muted: [150, 150, 150], faint: [100, 100, 100], accent: [120, 80, 240], success: [0, 200, 0], warning: [200, 160, 0], font: 'a', mono: 'b', hasGround: false, paletteFromTheme: [] } as unknown as Theme;
	const samples = ['#000000', '#ffffff', '#0a0b14', '#133e76', '#faf6ec', '#ff0000', '#ffff00', '#7c6cf2'].map(toRgb);
	for (const skin of SKINS) {
		const dressed = dress(theme, skin);
		for (const color of samples) {
			const tone = toneFor(color, skin, dressed);
			assert.ok(tone.every((part) => part >= 0 && part <= 255));
			if (dressed.hasGround) assert.ok(contrastBetween(tone, dressed.background) >= 2.2, `${skin} ${toHex(color)}`);
			else assert.deepEqual(tone, color);
		}
		if (dressed.hasGround) assert.ok(contrastBetween(dressed.text, dressed.background) >= 7 && contrastBetween(dressed.muted, dressed.background) >= 4.5, skin);
	}
});

test('settings from 1.3 keep looking the same, and views remember the look', () => {
	const old = hydrateSettings({ backdrop: 'dots', palette: 'neon', layout: 'tree' });
	assert.deepEqual([old.skin, old.lines, old.backdrop, old.regions, old.covers, old.webCovers, old.sizeByCount], ['classic', 'auto', 'auto', false, false, false, false]);
	assert.equal(groundOf(old), 'dots');
	assert.equal(hydrateSettings({ backdrop: 'grid' }).backdrop, 'grid');
	assert.equal(hydrateSettings({ backdrop: 'none' }).backdrop, 'none');
	// A grid chosen before looks existed stays in Classic, and never hides the stars of another look.
	const grid = hydrateSettings({ backdrop: 'grid' });
	assert.deepEqual(SKINS.map((skin) => groundOf({ ...grid, skin })), ['grid', 'grid', 'dots', 'plan', 'haze', 'sky']);
	assert.equal(hydrateSettings({ backdrop: 'dots', skin: 'stars' }).backdrop, 'dots');
	for (const key of ['skin', 'lines', 'backdrop', 'backdropSkin', 'regions', 'covers', 'sizeByCount'] as const) assert.ok(LOOK_KEYS.includes(key), key);
	assert.ok(!(LOOK_KEYS as readonly string[]).includes('webCovers'));
});

test('a folder excluded in Obsidian leaves the map with everything inside', () => {
	const app = vault({ Keep: { 'a.md': note() }, Attachments: { 'b.md': note(), Old: { 'c.md': note() } } });
	// Obsidian compares the start of the path with what it stored, which ends in a slash.
	(app as { metadataCache: { isUserIgnored?: (path: string) => boolean } }).metadataCache.isUserIgnored = (path) => path.startsWith('Attachments/');
	const settings = hydrateSettings(null);
	const index = new VaultIndex(app, settings);
	index.rebuild();
	assert.deepEqual(index.get('/')?.folders.map((folder) => folder.path), ['Keep']);
	assert.equal(index.get('Attachments'), undefined);
	settings.respectExcluded = false;
	index.rebuild();
	assert.deepEqual(index.get('/')?.folders.map((folder) => folder.path).sort(), ['Attachments', 'Keep']);
});

const words = { yes: 'yes', no: 'no' };
/** Every letter 6 wide, so the tests know what fits. */
const letters = (text: string) => Array.from(text).length * 6;
const balloonOf = (rows: PropertyRow[], isAll = false) => layoutBalloon(rows, { textSize: 1, isAll, empty: 'empty', widthOf: letters });

test('balloons: values are written the way people read them', () => {
	assert.equal(readable('[[Areas/Health/Sleep.md|Sleep well]] and [[Areas/Food#Lunch]]', words), 'Sleep well and Food');
	assert.equal(readable('[the site](https://example.com/a)', words), 'the site');
	assert.equal(readable(['a', null, '[[b]]', ''], words), 'a, b');
	assert.equal(readable('one\n  two', words), 'one two');
	assert.equal(readable('24-09-2026', words), '24-09-2026');
	assert.deepEqual([true, false, 0, null, undefined].map((value) => readable(value, words)), ['yes', 'no', '0', '', '']);
	assert.equal(readable({ a: 1 }, words), '{"a":1}');
	assert.equal(readable('array[0][1] and 2 [x]', words), 'array[0][1] and 2 [x]');
});

test('balloons: the chosen properties, or all of them', () => {
	const frontmatter = { Resumo: 'A note about life', data: '24-09-2026', tags: null, position: { start: {}, end: {} } };
	const names = (balloonKeys: string, balloonAll = false) =>
		propertyRows(frontmatter, { balloonKeys, balloonAll }, words).map((row) => row.name);
	assert.deepEqual(propertyRows(frontmatter, { balloonKeys: 'resumo', balloonAll: false }, words), [{ name: 'Resumo', value: 'A note about life' }]);
	assert.deepEqual(names('data, resumo, data,'), ['data', 'Resumo']);
	assert.deepEqual(names('tags, missing'), []);
	assert.deepEqual(names('', true), ['Resumo', 'data', 'tags']);
	assert.deepEqual(names('data', true), ['Resumo', 'data', 'tags']);
	assert.deepEqual(propertyRows(null, { balloonKeys: '', balloonAll: true }, words), []);
	assert.deepEqual(names('constructor, toString'), []);
	assert.ok(!hasBalloons({ balloonKeys: ' , ', balloonAll: false }));
	assert.ok(hasBalloons({ balloonKeys: '', balloonAll: true }));
});

test('balloons: long texts wrap between words and say when something is missing', () => {
	assert.deepEqual(wrap('one two three', 48, 3, letters), { lines: ['one two', 'three'], isCut: false });
	assert.deepEqual(wrap('one two three four', 48, 2, letters), { lines: ['one two', 'three f…'], isCut: true });
	assert.deepEqual(wrap('abcdefghijkl', 30, 3, letters), { lines: ['abcde', 'fghij', 'kl'], isCut: false });
	assert.deepEqual(wrap('🙂🙂🙂', 12, 2, letters), { lines: ['🙂🙂', '🙂'], isCut: false });
	assert.deepEqual(wrap('', 30, 3, letters), { lines: [], isCut: false });
	assert.ok(wrap('x '.repeat(5000), 90, 3, letters).isCut);
	// Too narrow for anything still ends, one letter at a time.
	assert.equal(wrap('abc', 1, 9, letters).lines.join(''), 'abc');

	const short = balloonOf([{ name: 'data', value: '24-09-2026' }]);
	const long = balloonOf([{ name: 'resumo', value: 'word '.repeat(60).trim() }]);
	assert.ok(!short.isCut && short.lines.length === 1 && short.lines[0]?.y === 0);
	assert.ok(long.isCut && long.lines.length === 3 && long.h > short.h);
	const many = balloonOf(Array.from({ length: 20 }, (_, i) => ({ name: `key ${i}`, value: i ? 'x' : '' })), true);
	assert.ok(many.isCut);
	assert.equal(many.lines.at(-1)?.value, '+8');
	assert.deepEqual([many.lines[0]?.value, many.lines[0]?.isFaint], ['empty', true]);
	for (const { lines, h } of [short, long, many]) for (const { y } of lines) assert.ok(Math.abs(y) < h / 2);
});

for (const layout of ['mindmap', 'tree'] as const) {
	for (const align of ALIGNMENTS) {
		for (const columns of [false, true]) {
			test(`balloons, ${layout}, ${align}${columns ? ', columns' : ''}: always open, they cover nothing`, () => {
				const { model, settings } = open(vault(big(2, columns ? 40 : 6, 2)), layout);
				Object.assign(settings, { align, columns });
				const dress = (isOn: boolean) => {
					model.order.forEach((node, i) => {
						size(node, layout);
						node.halo = 0;
						node.balloon = isOn && node.kind === 'note' && i % 3 > 0 ? balloonOf([{ name: 'resumo', value: 'word '.repeat((i % 5) * 9 + 1).trim() }]) : null;
						if (node.balloon) node.halo = Math.max(0, (node.balloon.h - node.h) / 2);
					});
					applyLayout(model.root!, layout, { spacing: 0.6, columns, align });
				};
				const covered = () => {
					const boxes = model.order.map((node) => {
						const { x, y } = restingPosition(node, layout);
						return { from: x - node.w / 2 - (node.dir < 0 ? node.reach : 0), to: x + node.w / 2 + (node.dir > 0 ? node.reach : 0), top: y - node.h / 2 - node.halo, bottom: y + node.h / 2 + node.halo };
					});
					let count = 0;
					boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
						if (a.from < b.to - 0.5 && b.from < a.to - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) count++;
					}));
					return count;
				};
				dress(true);
				assert.equal(covered(), 0);
				// A branch taken by hand into the space of another one makes room for the balloons too.
				const moved = model.order.find((node) => node.isFolder && node.depth === 2)!;
				moved.pin = [40, 160];
				dress(true);
				assert.equal(covered(), 0);
				moved.pin = null;
				dress(false);
				const plain = model.order.map((node) => [node.tx, node.ty]);
				assert.deepEqual(model.order.map((node) => node.reach), model.order.map(() => 0));
				dress(true);
				dress(false);
				assert.deepEqual(model.order.map((node) => [node.tx, node.ty]), plain);
			});
		}
	}
}

test('balloons: the ones that float never cover their own note', () => {
	const { model } = open(vault({ A: { 'a long name for a note.md': null } }), 'radial');
	const node = model.order.at(-1)!;
	const balloon = balloonOf([{ name: 'resumo', value: 'word '.repeat(40).trim() }]);
	const touches = (place: { x: number; y: number; unit: number }, box: { x: number; y: number; w: number; h: number }) =>
		Math.abs(place.x - box.x) < (balloon.w * place.unit + box.w) / 2 - 0.01 && Math.abs(place.y - box.y) < (balloon.h * place.unit + box.h) / 2 - 0.01;
	for (const unit of [0.4, 1, 2]) {
		const name = { x: 0, y: 14 + 8, w: node.textWidth, h: 16 };
		for (const place of floatingPlaces(node, balloon, { unit, name: { top: 14, bottom: 30 }, ray: null })) {
			assert.ok(!touches(place, { x: 0, y: 0, w: node.w, h: node.h }) && !touches(place, name), JSON.stringify(place));
		}
		for (let angle = -3; angle < 3.2; angle += 0.1) {
			const end = node.badge / 2 + 6 + node.textWidth;
			const [first] = floatingPlaces(node, balloon, { unit, name: { top: 14, bottom: 30 }, ray: { angle, end } });
			assert.ok(first && !touches(first, { x: Math.cos(angle) * end, y: Math.sin(angle) * end, w: 1, h: 1 }), String(angle));
		}
	}
});

test('balloons: off by default, and they travel with views', () => {
	const old = hydrateSettings({ palette: 'neon' });
	assert.deepEqual([old.balloonKeys, old.balloonAll, old.balloonPinned], ['', false, false]);
	for (const key of ['balloonKeys', 'balloonAll', 'balloonPinned'] as const) assert.ok(LOOK_KEYS.includes(key), key);
});
