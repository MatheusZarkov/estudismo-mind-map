import type { Lens } from '../core/lens';
import { LAYOUT_MODES, type LayoutMode } from '../settings/settings';

export interface EmbedOptions {
	view: string | null;
	folder: string | null;
	layout: LayoutMode | null;
	lens: Lens | null;
	connections: boolean | null;
	depth: number | null;
	height: number;
}

const PERIOD_LENSES: Record<string, Lens> = {
	edited: { kind: 'edited', key: '' },
	created: { kind: 'created', key: '' },
	tags: { kind: 'tag', key: '' },
};

/** Reads `name: value` lines. Unknown names are ignored, so old notes keep working. */
export function parseEmbed(source: string): EmbedOptions {
	const values = new Map<string, string>();
	for (const line of source.split('\n')) {
		const match = /^\s*([a-z]+)\s*:\s*(.+?)\s*$/i.exec(line);
		if (match?.[1] && match[2]) values.set(match[1].toLowerCase(), match[2]);
	}
	const layout = values.get('layout')?.toLowerCase() as LayoutMode | undefined;
	const lens = values.get('lens');
	const connections = values.get('connections');
	const depth = Number.parseInt(values.get('depth') ?? '', 10);
	const height = Number.parseInt(values.get('height') ?? '', 10);
	return {
		view: values.get('view') ?? null,
		folder: values.get('folder')?.replace(/^\/+|\/+$/g, '') || null,
		layout: layout && LAYOUT_MODES.includes(layout) ? layout : null,
		lens: lens ? (PERIOD_LENSES[lens.toLowerCase()] ?? { kind: 'property', key: lens }) : null,
		connections: connections ? /^(on|yes|true|sim)$/i.test(connections) : null,
		depth: Number.isFinite(depth) ? Math.min(Math.max(depth, 1), 5) : null,
		height: Number.isFinite(height) ? Math.min(Math.max(height, 160), 2000) : 420,
	};
}
