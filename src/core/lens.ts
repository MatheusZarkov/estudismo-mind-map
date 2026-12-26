import { type App, getAllTags, type TFile } from 'obsidian';
import { normalizeValue, readProperty, stringify } from './rules';
import type { VaultIndex } from './vault-index';

/** What the map is painted by. */
export type LensKind = 'property' | 'tag' | 'edited' | 'created';

export interface Lens {
	kind: LensKind;
	/** Property name. Empty for the other kinds. */
	key: string;
}

/** One line of the legend. */
export interface LensGroup {
	/** Normalized value, or the name of a period. */
	id: string;
	/** Text as written in the vault. Empty for the groups the map names itself. */
	label: string;
	role: 'value' | 'other' | 'none' | 'period';
	color: string;
	/** Strength on the map, 0 to 1. */
	dim: number;
	count: number;
}

export interface LensReading {
	lens: Lens;
	groups: LensGroup[];
	/** Group of each file, by path. */
	files: Map<string, number>;
	/** Notes of each group inside each folder, by path. */
	folders: Map<string, number[]>;
}

/**
 * Tuned to stay apart in light and dark themes, also for color-blind people.
 * A ninth value joins the others in gray instead of getting a color too close to one of these.
 */
export const LENS_COLORS = [
	'#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767',
];
export const LENS_NEUTRAL = '#84879a';

const DAY = 86_400_000;
/** From lit to faded: one hue that loses strength. */
const PERIODS = [
	{ id: 'day', limit: DAY, color: '#ffa726', dim: 1 },
	{ id: 'week', limit: 7 * DAY, color: '#ee9430', dim: 1 },
	{ id: 'month', limit: 30 * DAY, color: '#c98343', dim: 0.9 },
	{ id: 'half', limit: 182 * DAY, color: '#a07c5e', dim: 0.66 },
	{ id: 'older', limit: Infinity, color: '#7f7d80', dim: 0.42 },
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** First value of a note, both as written and ready to compare. */
function valueOf(app: App, file: TFile, lens: Lens): { id: string; label: string } | null {
	const cache = app.metadataCache.getFileCache(file);
	if (!cache) return null;
	let raw: unknown;
	if (lens.kind === 'tag') {
		// Nested tags count for their first level, which is how they are usually grouped.
		raw = getAllTags(cache)?.[0]?.replace(/^#/, '').split('/')[0];
	} else {
		const value = readProperty(cache.frontmatter ?? null, lens.key);
		raw = Array.isArray(value) ? (value as unknown[])[0] : value;
	}
	const id = normalizeValue(raw);
	if (!id) return null;
	const link = /^\[\[(?:[^\]|]*\|)?([^\]]+)\]\]$/.exec(stringify(raw).trim());
	return { id, label: link?.[1] ?? stringify(raw).trim() };
}

function valueGroups(app: App, lens: Lens, chosen: Record<string, string>): LensGroup[] {
	// Colors come from the whole vault, so a filter or a focused folder never repaints what is left.
	const known = new Map<string, { label: string; count: number }>();
	for (const file of app.vault.getMarkdownFiles()) {
		const value = valueOf(app, file, lens);
		if (!value) continue;
		const entry = known.get(value.id);
		if (entry) entry.count++;
		else known.set(value.id, { label: value.label, count: 1 });
	}
	const byCount = [...known].sort((a, b) => b[1].count - a[1].count || collator.compare(a[1].label, b[1].label));
	const colored = byCount.slice(0, LENS_COLORS.length).sort((a, b) => collator.compare(a[1].label, b[1].label));
	const groups: LensGroup[] = colored.map(([id, { label }], index) => ({
		id,
		label,
		role: 'value',
		color: chosen[id] ?? LENS_COLORS[index] ?? LENS_NEUTRAL,
		dim: 1,
		count: 0,
	}));
	groups.push({ id: '', label: '', role: 'other', color: LENS_NEUTRAL, dim: 0.85, count: 0 });
	groups.push({ id: '', label: '', role: 'none', color: LENS_NEUTRAL, dim: 0.45, count: 0 });
	return groups;
}

export function readLens(
	app: App,
	index: VaultIndex,
	lens: Lens,
	rootPath: string,
	lensColors: Record<string, Record<string, string>>,
	now = Date.now(),
): LensReading {
	const isPeriod = lens.kind === 'edited' || lens.kind === 'created';
	const groups: LensGroup[] = isPeriod
		? PERIODS.map(({ id, color, dim }) => ({ id, label: '', role: 'period', color, dim, count: 0 }))
		: valueGroups(app, lens, lensColors[lensColorKey(lens)] ?? {});
	const byValue = new Map(groups.flatMap((group, position) => (group.role === 'value' ? [[group.id, position]] : [])));
	const other = groups.length - 2;
	const none = groups.length - 1;

	const groupOf = (file: TFile): number => {
		if (isPeriod) {
			const age = now - (lens.kind === 'edited' ? file.stat.mtime : file.stat.ctime);
			return PERIODS.findIndex((period) => age < period.limit);
		}
		const value = valueOf(app, file, lens);
		return value ? (byValue.get(value.id) ?? other) : none;
	};

	const reading: LensReading = { lens, groups, files: new Map(), folders: new Map() };
	const visit = (path: string): number[] => {
		const counts = groups.map(() => 0);
		const entry = index.get(path);
		if (!entry) return counts;
		for (const file of entry.notes) {
			const group = groupOf(file);
			reading.files.set(file.path, group);
			counts[group] = (counts[group] ?? 0) + 1;
		}
		// Attachments are painted too, but a picture without a status says nothing about its folder.
		for (const file of entry.files) {
			if (!reading.files.has(file.path)) reading.files.set(file.path, isPeriod ? groupOf(file) : none);
		}
		for (const folder of entry.folders) {
			visit(folder.path).forEach((count, group) => (counts[group] = (counts[group] ?? 0) + count));
		}
		reading.folders.set(path, counts);
		return counts;
	};
	visit(rootPath).forEach((count, position) => {
		const group = groups[position];
		if (group) group.count = count;
	});
	return reading;
}

/** Where colors chosen for a lens are kept. */
export function lensColorKey(lens: Lens): string {
	return lens.kind === 'property' ? lens.key.toLowerCase() : `#${lens.kind}`;
}

/** The group that names a folder: the most common value, or the latest period with notes. */
export function leadingGroup(reading: Pick<LensReading, 'groups'>, counts: number[]): number {
	const isPeriod = reading.groups[0]?.role === 'period';
	let best = -1;
	counts.forEach((count, position) => {
		if (count === 0 || reading.groups[position]?.role === 'none') return;
		if (best < 0 || (!isPeriod && count > (counts[best] ?? 0))) best = position;
	});
	return best;
}

export function isSameLens(a: Lens | null, b: Lens | null): boolean {
	return a === b || (a !== null && b !== null && a.kind === b.kind && a.key.toLowerCase() === b.key.toLowerCase());
}

/** Names that usually hold a stage or a kind, which make the best lenses. */
const TELLING = /^(status|estado|etapa|fase|stage|state|tipo|type|kind|categoria|category|prioridade|priority|área|area)$/i;
const IGNORED = new Set(['tags', 'tag', 'aliases', 'alias', 'cssclasses', 'cssclass', 'position']);

/** Properties worth a lens: used by many notes, with a handful of different values. */
export function suggestLensKeys(app: App, limit = 6): string[] {
	const found = new Map<string, { name: string; notes: number; values: Set<string> }>();
	for (const file of app.vault.getMarkdownFiles()) {
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!frontmatter) continue;
		for (const [name, value] of Object.entries(frontmatter) as [string, unknown][]) {
			const key = name.toLowerCase();
			if (IGNORED.has(key) || value === null || value === '') continue;
			let entry = found.get(key);
			if (!entry) found.set(key, (entry = { name, notes: 0, values: new Set() }));
			entry.notes++;
			if (entry.values.size <= 24) entry.values.add(normalizeValue(Array.isArray(value) ? (value as unknown[])[0] : value));
		}
	}
	const score = ({ name, notes, values }: { name: string; notes: number; values: Set<string> }) =>
		notes * (values.size <= 12 ? 1 : 0.4) * (TELLING.test(name) ? 3 : 1);
	return [...found.values()]
		.filter((entry) => entry.notes > 1 && entry.values.size > 1 && entry.values.size <= 24)
		.sort((a, b) => score(b) - score(a))
		.slice(0, limit)
		.map((entry) => entry.name);
}
