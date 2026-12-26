import type { App } from 'obsidian';
import type { MapModel } from './model';
import { type MapNode, moreId } from './node';
import type { VaultIndex } from './vault-index';

/** How the notes that passed the filters are linked to each other. */
export interface LinkReading {
	/** Linked items inside the current center. Each pair shows up once, whatever the direction. */
	pairs: [string, string][];
	/** How many items each file is linked to, anywhere in the vault. */
	degree: Map<string, number>;
	/** Notes inside the current center, by whether they are linked to anything. */
	linked: number;
	unlinked: number;
	/** The same two numbers for each folder, by path. */
	folders: Map<string, { linked: number; unlinked: number }>;
}

/** A line on the map. Links of closed folders are gathered in a single one. */
export interface MapLink {
	from: MapNode;
	to: MapNode;
	/** Links between notes it stands for. */
	count: number;
	/** Lines that arrive at the busier of its two ends. */
	crowd: number;
	/** Entrance and exit, 0 to 1. */
	shown: number;
	/** Fading away, because its ends changed. */
	leaving: boolean;
}

export function readLinks(app: App, index: VaultIndex, rootPath: string): LinkReading {
	const { resolvedLinks } = app.metadataCache;
	// Whatever a filter hides does not count, so an index that links to everything can be left out.
	const known = new Set(index.linkable());
	const isInside = (path: string) => rootPath === '/' || path.startsWith(`${rootPath}/`);
	const reading: LinkReading = { pairs: [], degree: new Map(), linked: 0, unlinked: 0, folders: new Map() };
	const { pairs, degree, folders } = reading;
	for (const [source, targets] of Object.entries(resolvedLinks)) {
		if (!known.has(source)) continue;
		for (const target of Object.keys(targets)) {
			if (target === source || !known.has(target)) continue;
			// Notes that link to each other are one pair, counted from the first of them.
			if (target < source && resolvedLinks[target]?.[source]) continue;
			degree.set(source, (degree.get(source) ?? 0) + 1);
			degree.set(target, (degree.get(target) ?? 0) + 1);
			if (isInside(source) && isInside(target)) pairs.push([source, target]);
		}
	}

	const visit = (path: string) => {
		const counts = { linked: 0, unlinked: 0 };
		const entry = index.get(path);
		for (const note of entry?.notes ?? []) {
			if (degree.has(note.path)) counts.linked++;
			// A canvas or a base with no links is not a note someone forgot.
			else if (note.extension === 'md') counts.unlinked++;
		}
		for (const folder of entry?.folders ?? []) {
			const nested = visit(folder.path);
			counts.linked += nested.linked;
			counts.unlinked += nested.unlinked;
		}
		folders.set(path, counts);
		return counts;
	};
	return Object.assign(reading, visit(rootPath));
}

function parentOf(path: string): string {
	const slash = path.lastIndexOf('/');
	return slash < 0 ? '/' : path.slice(0, slash);
}

/**
 * Turns links between files into lines between what is on screen. A file out of sight is
 * represented by the closed folder, or by the "more" node, that hides it.
 */
export function placeLinks(
	{ pairs }: Pick<LinkReading, 'pairs'>,
	model: MapModel,
	index: VaultIndex,
	previous: MapLink[] = [],
): MapLink[] {
	const { nodes } = model;
	const stands = new Map<string, MapNode | null>();
	const find = (path: string): MapNode | null => {
		const node = nodes.get(path);
		if (node) return node;
		const home = parentOf(path);
		let found = stands.get(home);
		if (found !== undefined) return found;
		let folder = home;
		while (!nodes.has(folder) && folder !== '/') folder = parentOf(folder);
		found = nodes.get(folder) ?? null;
		// On a map without notes, the ones in an open folder are not waiting behind "more".
		const isWaiting = folder !== home || (index.get(home)?.files.length ?? 0) > 0;
		if (found?.expanded && isWaiting) found = nodes.get(moreId(folder)) ?? found;
		stands.set(home, found);
		return found;
	};

	const table = new Map<MapNode, Map<MapNode, MapLink>>();
	const linkOf = (a: MapNode, b: MapNode, create: boolean): MapLink | undefined => {
		const [from, to] = a.id < b.id ? [a, b] : [b, a];
		let row = table.get(from);
		if (!row) table.set(from, (row = new Map<MapNode, MapLink>()));
		let link = row.get(to);
		if (!link && create) row.set(to, (link = { from, to, count: 0, crowd: 1, shown: 0, leaving: false }));
		return link;
	};
	for (const [source, target] of pairs) {
		const a = find(source);
		const b = find(target);
		if (!a || !b || a === b || a.contains(b) || b.contains(a)) continue;
		const link = linkOf(a, b, true);
		if (link) link.count++;
	}

	const leaving: MapLink[] = [];
	for (const old of previous) {
		const link = linkOf(old.from, old.to, false);
		if (link) link.shown = old.shown;
		else if (old.shown > 0.02) leaving.push(Object.assign(old, { leaving: true }));
	}
	const links = [...table.values()].flatMap((row) => [...row.values()]);
	const lines = new Map<MapNode, number>();
	for (const { from, to } of links) for (const end of [from, to]) lines.set(end, (lines.get(end) ?? 0) + 1);
	for (const link of links) link.crowd = Math.max(lines.get(link.from) ?? 1, lines.get(link.to) ?? 1);
	return [...leaving, ...links];
}
