import { type App, TFile } from 'obsidian';
import { leadingGroup, type LensReading } from '../core/lens';
import type { MapModel } from '../core/model';
import type { MapNode } from '../core/node';
import { hasBalloons, splitKeys } from '../core/properties';
import { matchesRule } from '../core/rules';
import { factsFor } from '../core/vault-index';
import { isEmoji } from '../integrations/iconize';
import { mix, PALETTES, THEME_PALETTE, toHex, toRgb } from '../render/color';
import { coverOf } from '../render/covers';
import type { Theme } from '../render/theme';
import { rowsOf } from './balloon-rows';
import type { OnixHost } from './host';

const EXTENSION_ICONS: Record<string, string> = {
	canvas: 'layout-dashboard',
	base: 'table',
	pdf: 'book-text',
	png: 'image',
	jpg: 'image',
	jpeg: 'image',
	gif: 'image',
	svg: 'image',
	webp: 'image',
	avif: 'image',
	bmp: 'image',
	mp3: 'music',
	wav: 'music',
	m4a: 'music',
	ogg: 'music',
	flac: 'music',
	mp4: 'film',
	mov: 'film',
	mkv: 'film',
	webm: 'film',
};

/** Decides the icon and color of every node. Parents come first, so colors can flow down. */
export function styleNodes(
	app: App,
	model: MapModel,
	host: OnixHost,
	theme: Theme,
	lens: LensReading | null,
): void {
	const { settings, iconize } = host;
	const palette =
		settings.palette === THEME_PALETTE
			? theme.paletteFromTheme
			: (PALETTES[settings.palette] ?? PALETTES['aurora'] ?? []);
	const branches = new Map<MapNode, string>();
	const colorRules = settings.colorRules.filter((rule) => rule.enabled);
	const wantsIconize = iconize.available && (settings.useIconize || settings.useIconizeColors);
	if (wantsIconize) iconize.refresh();
	const coverKeys = settings.covers ? splitKeys(settings.coverKeys) : [];
	const pinsBalloons = settings.balloonPinned && hasBalloons(settings);

	for (const node of model.order) {
		const isItem = node.kind !== 'more' && node.file !== null;
		const frontmatter =
			isItem && wantsIconize && node.file instanceof TFile
				? (app.metadataCache.getFileCache(node.file)?.frontmatter ?? null)
				: null;
		const custom =
			isItem && wantsIconize
				? iconize.lookup(node.path, node.isFolder, frontmatter)
				: { name: null, color: null };

		node.dim = 1;
		node.mix = null;
		const tally = isItem ? host.index.tally(node.path) : null;
		node.progress = tally ? tally.done / tally.total : null;

		node.cover =
			settings.covers && node.file instanceof TFile ? coverOf(app, node.file, coverKeys, settings.webCovers) : null;
		node.rows = pinsBalloons && node.file instanceof TFile ? rowsOf(app, node.file, settings) : null;
		node.icon = null;
		if (settings.useIconize && custom.name) {
			node.icon = { id: isEmoji(custom.name) ? `emoji:${custom.name}` : custom.name };
		} else if (settings.defaultIcons && isItem) {
			const standard = defaultIcon(node);
			if (standard) node.icon = { id: `lucide:${standard}` };
		}

		if (lens) {
			paintByLens(node, lens, theme);
			continue;
		}

		let chosen: string | null = null;
		if (isItem) {
			chosen = settings.nodeColors[node.path] ?? null;
			if (!chosen && colorRules.length > 0 && node.file) {
				const facts = factsFor(app, node.file);
				chosen = colorRules.find((rule) => matchesRule(rule, facts))?.color ?? null;
			}
		}
		node.ownColor = chosen !== null;
		const own = chosen ?? (settings.useIconizeColors ? custom.color : null);

		const automatic =
			node.depth === 0
				? toHex(theme.accent)
				: node.depth === 1
					? node.isFolder
						? (palette[node.index % palette.length] ?? '#888888')
						: toHex(theme.muted)
					: ((node.parent && branches.get(node.parent)) ?? '#888888');
		branches.set(node, settings.inheritColor && own ? own : automatic);

		if (own) {
			node.color = toHex(toRgb(own));
		} else if (node.depth < 2) {
			node.color = automatic;
		} else {
			// Deeper levels drift toward the text color, which keeps long branches readable.
			node.color = toHex(mix(toRgb(automatic), theme.text, Math.min((node.depth - 1) * 0.07, 0.24)));
		}
	}
}

/**
 * Folders with more inside get bigger. Compared by their square roots, because what the eye
 * compares is the area.
 */
export function growFolders(nodes: MapNode[], isOn: boolean): void {
	let heaviest = 1;
	for (const node of nodes) if (node.isFolder && node.depth > 0) heaviest = Math.max(heaviest, node.count);
	for (const node of nodes) {
		const isMeasured = isOn && node.isFolder && node.depth > 0;
		node.growth = isMeasured ? 0.86 + 0.84 * Math.sqrt(node.count / heaviest) : 1;
	}
}

/** With a lens on, color means one thing only: the group each note belongs to. */
function paintByLens(node: MapNode, { groups, files, folders }: LensReading, theme: Theme): void {
	const neutral = toHex(mix(theme.background, theme.muted, 0.75));
	node.ownColor = false;
	node.color = neutral;
	if (node.kind === 'more' || node.kind === 'draft') {
		node.color = node.parent?.color ?? neutral;
		return;
	}
	if (!node.isFolder) {
		const group = groups[files.get(node.path) ?? -1];
		if (!group) return;
		node.color = group.color;
		node.dim = group.dim;
		node.ownColor = group.role === 'value' || (group.role === 'period' && group.dim === 1);
		return;
	}
	const counts = folders.get(node.path);
	const total = counts?.reduce((sum, count) => sum + count, 0) ?? 0;
	if (!counts || total === 0) {
		node.dim = 0.45;
		return;
	}
	node.mix = counts.flatMap((count, position) => {
		const group = groups[position];
		if (!group || count === 0) return [];
		// Notes without a value show as empty track.
		const color = toRgb(group.color);
		return [{ color: group.role === 'none' ? mix(theme.background, color, 0.35) : color, share: count / total }];
	});
	const lead = groups[leadingGroup({ groups }, counts)];
	node.dim = lead?.dim ?? 0.45;
	if (node.depth > 0 && lead) node.color = lead.color;
}

function defaultIcon(node: MapNode): string | null {
	if (node.isFolder) return node.expanded && node.depth > 0 ? 'folder-open' : node.depth === 0 ? 'gem' : 'folder';
	if (!(node.file instanceof TFile) || node.file.extension === 'md') return null;
	return EXTENSION_ICONS[node.file.extension.toLowerCase()] ?? 'file';
}
