import type { Lens } from '../core/lens';
import type { ProgressMode } from '../core/progress';
import type { ColorRule, Rule } from '../core/rules';

export type LayoutMode = 'mindmap' | 'tree' | 'radial' | 'organic';
export type NodeStyle = 'auto' | 'pill' | 'orb';
export type OpenMode = 'tab' | 'split' | 'same';
export type Backdrop = 'auto' | 'none' | 'dots' | 'grid';
/** A full set of shapes, lines and background. Colors still come from the folders. */
export type SkinName = 'classic' | 'neon' | 'paper' | 'blueprint' | 'glass' | 'stars';
export type LineStyle = 'curve' | 'straight' | 'metro' | 'branch';
export type SortMode = 'name' | 'modified' | 'created' | 'count';
export type WheelMode = 'zoom' | 'pan';
/** `free` leaves every node where it was dropped. The others keep each column on one line. */
export type Align = 'free' | 'left' | 'center' | 'right';

export const LAYOUT_MODES: LayoutMode[] = ['mindmap', 'tree', 'radial', 'organic'];
export const ALIGNMENTS: Align[] = ['free', 'left', 'center', 'right'];
export const SKINS: SkinName[] = ['classic', 'neon', 'paper', 'blueprint', 'glass', 'stars'];
export const LINE_STYLES: LineStyle[] = ['curve', 'straight', 'metro', 'branch'];

/** Layouts that place the children of a folder in a column. */
export function hasColumns(layout: LayoutMode): boolean {
	return layout === 'mindmap' || layout === 'tree';
}

/** Manual displacement of a node, relative to where the layout would put it. */
export type Offset = [number, number];

/** Options that belong to a saved view. Everything else is shared by every map. */
export const LOOK_KEYS = [
	'lens',
	'progress',
	'progressKey',
	'progressDone',
	'connections',
	'align',
	'exclude',
	'colorRules',
	'palette',
	'nodeStyle',
	'skin',
	'lines',
	'backdrop',
	'backdropSkin',
	'regions',
	'covers',
	'balloonKeys',
	'balloonAll',
	'balloonPinned',
	'sizeByCount',
	'showNotes',
	'showAttachments',
	'showEmptyFolders',
	'sort',
] as const;

export type Look = Pick<OnixSettings, (typeof LOOK_KEYS)[number]>;

/** A map stored under a name. */
export interface SavedView {
	id: string;
	name: string;
	root: string;
	layout: LayoutMode;
	expanded: string[];
	look: Look;
}

export interface OnixSettings {
	layout: LayoutMode;
	nodeStyle: NodeStyle;
	palette: string;
	skin: SkinName;
	/** `auto` follows the skin, as in `backdrop`. */
	lines: LineStyle | 'auto';
	backdrop: Backdrop;
	/** The skin that was on when the backdrop was chosen. The others keep their own. */
	backdropSkin: SkinName;
	/** A soft area of color behind each main branch. */
	regions: boolean;
	/** Bigger folders for bigger contents. */
	sizeByCount: boolean;
	covers: boolean;
	/** Properties that may hold a cover, separated by commas. */
	coverKeys: string;
	/** Covers that live on the web are only downloaded when asked for. */
	webCovers: boolean;
	/** Properties shown in the balloon of a note, separated by commas. */
	balloonKeys: string;
	/** The balloon shows every property, whatever is listed above. */
	balloonAll: boolean;
	/** Balloons stay on the map, instead of waiting for the pointer. */
	balloonPinned: boolean;
	spacing: number;
	nodeSize: number;
	textSize: number;
	linkWidth: number;
	maxLabel: number;
	labelFade: number;

	bounce: number;
	idleMotion: boolean;
	/** A light that runs from the center to the node under the pointer. */
	sparks: boolean;
	hoverFocus: boolean;
	keepInView: boolean;
	wheel: WheelMode;

	sort: SortMode;
	initialDepth: number;
	chunk: number;
	showNotes: boolean;
	showAttachments: boolean;
	showEmptyFolders: boolean;
	respectExcluded: boolean;
	showCounts: boolean;
	showMinimap: boolean;
	showLinksOnHover: boolean;

	useIconize: boolean;
	useIconizeColors: boolean;
	defaultIcons: boolean;
	inheritColor: boolean;

	/** Repaints the whole map by one criterion. */
	lens: Lens | null;
	/** Colors chosen for the values of a property, by property and value. */
	lensColors: Record<string, Record<string, string>>;
	progress: ProgressMode;
	progressKey: string;
	/** Values that count as ready, separated by commas. */
	progressDone: string;
	/** Draws every link between notes over the folders. */
	connections: boolean;

	align: Align;
	columns: boolean;
	editing: boolean;

	openMode: OpenMode;
	followActive: boolean;
	shiftDragMoves: boolean;

	exclude: Rule[];
	colorRules: ColorRule[];
	nodeColors: Record<string, string>;
	pins: Record<LayoutMode, Record<string, Offset>>;
	views: SavedView[];
}

export const DEFAULT_SETTINGS: OnixSettings = {
	layout: 'mindmap',
	nodeStyle: 'auto',
	palette: 'aurora',
	skin: 'classic',
	lines: 'auto',
	backdrop: 'auto',
	backdropSkin: 'classic',
	regions: false,
	sizeByCount: false,
	covers: false,
	coverKeys: 'cover, capa, image, imagem, poster, banner',
	webCovers: false,
	balloonKeys: '',
	balloonAll: false,
	balloonPinned: false,
	spacing: 1,
	nodeSize: 1,
	textSize: 1,
	linkWidth: 1,
	maxLabel: 260,
	labelFade: 5,

	bounce: 0.4,
	idleMotion: false,
	sparks: true,
	hoverFocus: true,
	keepInView: true,
	wheel: 'zoom',

	sort: 'name',
	initialDepth: 1,
	chunk: 30,
	showNotes: true,
	showAttachments: false,
	showEmptyFolders: true,
	respectExcluded: true,
	showCounts: true,
	showMinimap: true,
	showLinksOnHover: false,

	useIconize: true,
	useIconizeColors: true,
	defaultIcons: true,
	inheritColor: true,

	lens: null,
	lensColors: {},
	progress: 'off',
	progressKey: 'status',
	progressDone: '',
	connections: false,

	align: 'free',
	columns: false,
	editing: true,

	openMode: 'tab',
	followActive: false,
	shiftDragMoves: true,

	exclude: [],
	colorRules: [],
	nodeColors: {},
	pins: { mindmap: {}, tree: {}, radial: {}, organic: {} },
	views: [],
};

/** Merges stored data over the defaults without sharing nested objects. */
export function hydrateSettings(stored: Partial<OnixSettings> | null): OnixSettings {
	const data = stored ?? {};
	return {
		...DEFAULT_SETTINGS,
		...data,
		// Before skins, dots were simply what everyone had, not a choice.
		backdrop: data.skin === undefined && data.backdrop === 'dots' ? 'auto' : (data.backdrop ?? DEFAULT_SETTINGS.backdrop),
		exclude: [...(data.exclude ?? [])],
		colorRules: [...(data.colorRules ?? [])],
		nodeColors: { ...(data.nodeColors ?? {}) },
		lensColors: { ...(data.lensColors ?? {}) },
		views: [...(data.views ?? [])],
		pins: {
			mindmap: { ...(data.pins?.mindmap ?? {}) },
			tree: { ...(data.pins?.tree ?? {}) },
			radial: { ...(data.pins?.radial ?? {}) },
			organic: { ...(data.pins?.organic ?? {}) },
		},
	};
}

/** The backdrop chosen for the current skin. */
export function backdropOf(settings: Pick<OnixSettings, 'backdrop' | 'backdropSkin' | 'skin'>): Backdrop {
	return settings.backdropSkin === settings.skin ? settings.backdrop : 'auto';
}

/** Rewrites every key equal to, or nested under, `from`. Returns whether anything changed. */
export function renameKeys<T>(record: Record<string, T>, from: string, to: string): boolean {
	let changed = false;
	for (const key of Object.keys(record)) {
		if (key !== from && !key.startsWith(from + '/')) continue;
		const value = record[key];
		delete record[key];
		if (value !== undefined) record[to + key.slice(from.length)] = value;
		changed = true;
	}
	return changed;
}
