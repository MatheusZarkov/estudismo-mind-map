import {
	type App,
	Component,
	type HoverParent,
	type HoverPopover,
	Keymap,
	Menu,
	moment,
	normalizePath,
	Notice,
	Platform,
	setIcon,
	setTooltip,
	type TAbstractFile,
	TFile,
	TFolder,
	type WorkspaceLeaf,
} from 'obsidian';
import { applyLayout, type Bounds, boundsOf, homePosition, restingPosition } from '../core/layout';
import { type Lens, lensColorKey, type LensReading, readLens } from '../core/lens';
import { type LinkReading, type MapLink, placeLinks, readLinks } from '../core/links';
import { type Draft, MapModel } from '../core/model';
import { draftId, type MapNode } from '../core/node';
import { Physics, type PhysicsInput } from '../core/physics';
import { hasBalloons, type PropertyRow } from '../core/properties';
import { createRule } from '../core/rules';
import { displayName } from '../core/vault-index';
import { t } from '../i18n';
import { closePopover, isPagePreviewEnabled } from '../integrations/internals';
import { THEME_COLOR_VARIABLES, toHex } from '../render/color';
import { CoverStore } from '../render/covers';
import { IconStore } from '../render/icons';
import { bulgeOf } from '../render/link-paths';
import { Minimap } from '../render/minimap';
import { Renderer, type Scene, usesOrbs } from '../render/renderer';
import { dress } from '../render/skins';
import { readTheme, type Theme } from '../render/theme';
import {
	type Align,
	hasColumns,
	LAYOUT_MODES,
	type LayoutMode,
	type OnixSettings,
	type SavedView,
	type SkinName,
	SKINS,
} from '../settings/settings';
import { rowsOf } from './balloon-rows';
import { Camera, type Point } from './camera';
import { ColorPopover } from './color-popover';
import type { OnixHost } from './host';
import { InlineEditor, type NextStep } from './inline-editor';
import { groupKey, Legend } from './legend';
import { type LinkSpotlight, LinksPanel } from './links-panel';
import { openLensMenu } from './lens-menu';
import { lookOf, Profile } from './profile';
import { openViewsMenu } from './saved-views';
import { SearchBox } from './search-box';
import { growFolders, styleNodes } from './styling';
import { Toolbar } from './toolbar';

/** Typed here because the types of Obsidian's moment depend on a package that may be missing. */
function timeAgo(at: number): string {
	return (moment as unknown as (at: number) => { fromNow(): string })(at).fromNow();
}

/** Still the first name of the plugin, so the choice made in the Page preview options stays. */
export const HOVER_SOURCE = 'onixgraph';

const DRAG_THRESHOLD = 5;
const DOUBLE_CLICK = 320;
/** How long the pointer rests on a node before its tip. A balloon was asked for, so it comes sooner. */
const TIP_DELAY = 550;
const BALLOON_DELAY = 200;
const LONG_PRESS = 420;
/** Fingers wobble more than a mouse, and need more room to hit something. */
const TOUCH_THRESHOLD = 9;
const TOUCH_SLACK = 13;
const MAX_OPEN_NODES = 1500;
/** Empty space around the exported picture. */
const PICTURE_MARGIN = 60;
/** A node dropped this close to its automatic place snaps back into it. */
const SNAP = 14;
/** How far a node gives in to the pointer before the line of its column holds it, in world units. */
const GIVE = 16;

interface Gesture {
	/** `held` is a long press, waiting to become a drag or to open the menu. */
	kind: 'pending' | 'held' | 'pan' | 'node' | 'pinch' | 'done';
	isTouch: boolean;
	node: MapNode | null;
	startX: number;
	startY: number;
	lastX: number;
	lastY: number;
	lastTime: number;
	velocity: Point;
	button: number;
	/** From the node center to the pointer, in world units. */
	grab: Point;
	pinchDistance: number;
	pinchCenter: Point;
	originalPin: MapNode['pin'];
}

/** A node being dragged while its column is aligned. */
interface Magnet {
	/** Where it was before the drag, from its parent. */
	startY: number;
	/** Places from before the drag, so neighbors that step aside still know who came first. */
	spots: Map<MapNode, number>;
	/** Off while the node is being aimed at a folder. */
	isOn: boolean;
}

export interface MapState {
	root?: string;
	layout?: LayoutMode;
	expanded?: string[];
	camera?: { x: number; y: number; zoom: number };
	/** Id of the saved view on screen. */
	view?: string;
}

/** Where the map lives: a tab of its own or a note. */
export interface SurfaceOwner {
	readonly leaf: WorkspaceLeaf | null;
	/** A map inside a note leaves the wheel and the keyboard to the page around it. */
	readonly isEmbedded: boolean;
	/** Something worth remembering changed. */
	changed(): void;
	titleChanged(): void;
	/** Opens this same map in a tab. */
	expand?(): void;
}

/** The map itself. It draws, moves and answers to the pointer in whatever element it is given. */
export class MapSurface extends Component implements HoverParent {
	readonly host: Profile;
	private popover: HoverPopover | null = null;

	private readonly model = new MapModel();
	private readonly camera = new Camera();
	private readonly physics = new Physics();
	private readonly icons: IconStore;
	private readonly covers: CoverStore;

	private stage!: HTMLElement;
	private canvas!: HTMLCanvasElement;
	private renderer!: Renderer;
	private minimap!: Minimap;
	private toolbar!: Toolbar;
	private search!: SearchBox;
	private colors!: ColorPopover;
	private legend!: Legend;
	private linksPanel!: LinksPanel;
	private editor!: InlineEditor;
	private breadcrumb!: HTMLElement;
	private tip!: HTMLElement;
	private emptyState!: HTMLElement;
	/** Colors of the app, and the same ones as the skin shows them. */
	private appTheme!: Theme;
	private theme!: Theme;
	private skin: SkinName = 'classic';
	/** Seconds since the pointer got to the current node. */
	private hoverAge = 0;
	private ready = false;

	private rootPath = '/';
	private layout: LayoutMode;
	private expanded = new Set<string>();
	private limits = new Map<string, number>();
	private restoredCamera: MapState['camera'] | null = null;
	private hasSavedBranches = false;
	private isThemeStale = false;
	private hasOpened = false;
	private hasFramed = false;
	/** True until the person moves the map, so resizing can keep it framed. */
	private isAutoFramed = false;

	private frameId = 0;
	private frameWindow: Window | null = null;
	private lastFrame = 0;
	private lastMinimap = 0;

	private pointers = new Map<number, Point>();
	private gesture: Gesture | null = null;
	private magnet: Magnet | null = null;
	private pointer: Point = { x: 0, y: 0 };
	/** The mouse is over the map, so the node under it can change when the map moves. */
	private isPointerOver = false;
	/** A preview opened from the keyboard stays until the mouse really moves. */
	private isKeyboardHover = false;
	private hovered: MapNode | null = null;
	private selected: MapNode | null = null;
	private dropTarget: MapNode | null = null;
	private trail = new Set<MapNode>();
	private crossLinks: { from: MapNode; to: MapNode }[] = [];
	private matches: ReadonlySet<string> | null = null;
	private lens: LensReading | null = null;
	private lensStamp = '';
	/** Group picked in the legend. Everything else fades. */
	private spotlight: string | null = null;
	/** Links between notes, read only while the map shows them. */
	private linkReading: LinkReading | null = null;
	private linkStamp = '';
	private links: MapLink[] = [];
	/** Lines that touch the node under the pointer, or anything inside it. */
	private litLinks: ReadonlySet<MapLink> = new Set();
	private linkSpotlight: LinkSpotlight | null = null;
	/** What was on screen before a saved view was opened. */
	private beforeView: MapState | null = null;
	private draft: Draft | null = null;
	/** Node whose name is being typed. */
	private editing: string | null = null;
	/** The mouse moved after the last choice made with the keyboard. */
	private isMouseLatest = false;
	private anchor: HTMLElement | null = null;
	/** Whether the current anchor already asked for its preview with the key held. */
	private askedPreview = false;
	private lastClick = { id: '', time: 0, x: 0, y: 0 };
	private tracking: { node: MapNode; until: number; zoom: number } | null = null;
	private focusTimer = 0;
	private tipTimer = 0;
	private pressTimer = 0;
	private activePath: string | null = null;
	private splitLeaf: WorkspaceLeaf | null = null;

	constructor(
		private readonly app: App,
		private readonly contentEl: HTMLElement,
		private readonly owner: SurfaceOwner,
		host: OnixHost,
	) {
		super();
		this.host = new Profile(app, host, () => this.refresh());
		this.layout = host.settings.layout;
		this.icons = new IconStore(host.iconize, () => this.wake());
		this.covers = new CoverStore(app, () => this.wake());
	}

	/** Obsidian puts the preview here when it opens, and then the tip would only be in the way. */
	get hoverPopover(): HoverPopover | null {
		return this.popover;
	}

	set hoverPopover(popover: HoverPopover | null) {
		this.popover = popover;
		if (popover) this.hideTip();
	}

	get title(): string {
		const name = this.host.saved?.name ?? (this.rootPath === '/' ? '' : (this.rootPath.split('/').pop() ?? ''));
		return name ? `Mind Map: ${name}` : 'Estudismo Mind Map';
	}

	get hasFocus(): boolean {
		return this.ready && this.contentEl.doc.activeElement === this.stage;
	}

	// Lifecycle

	override onload(): void {
		this.contentEl.empty();
		this.contentEl.addClass('onix-view');
		this.contentEl.toggleClass('is-embedded', this.owner.isEmbedded);
		this.stage = this.contentEl.createDiv({
			cls: 'onix-stage',
			attr: {
				tabindex: '0',
				role: 'application',
				// Not aria-label: Obsidian would show it as a tooltip over the whole map.
				'aria-roledescription': t('view.title'),
				// Otherwise moving the map on a phone would also pull the sidebars.
				'data-ignore-swipe': 'true',
			},
		});
		this.canvas = this.stage.createEl('canvas', { cls: 'onix-canvas' });
		const ctx = this.canvas.getContext('2d');
		if (!ctx) return;
		this.renderer = new Renderer(ctx, this.icons, this.covers);
		this.breadcrumb = this.contentEl.createEl('nav', { cls: 'onix-breadcrumb' });
		this.tip = this.contentEl.createDiv({ cls: 'onix-tip' });
		this.tip.hide();
		this.emptyState = this.contentEl.createDiv({ cls: 'onix-empty' });
		this.emptyState.hide();
		this.minimap = new Minimap(this.contentEl, (x, y) => {
			this.camera.flyTo(x, y);
			this.wake();
		});
		this.toolbar = new Toolbar(this.contentEl, this.host, {
			getLayout: () => this.layout,
			setLayout: (layout) => this.setLayout(layout),
			search: () => this.openSearch(),
			lens: (event) => this.openLenses(event),
			views: (event) => this.openViews(event),
			connections: () => this.toggleConnections(),
			setAlign: (align) => this.setAlign(align),
			resized: () => {
				if (this.isAutoFramed) this.fit();
			},
			expandLevel: () => this.expandLevel(),
			collapseAll: () => this.collapseAll(),
			fit: () => this.fit(),
			tidy: () => this.tidy(),
			openInTab: this.owner.expand ? () => this.owner.expand?.() : null,
		});
		const corner = this.contentEl.createDiv({ cls: 'onix-corner' });
		this.linksPanel = new LinksPanel(corner, {
			close: () => this.toggleConnections(),
			spotlight: (kind) => {
				this.linkSpotlight = kind;
				this.spotlight = null;
				this.updateFocus();
				this.updateLegends();
			},
		});
		this.legend = new Legend(corner, this.contentEl, {
			change: (event) => this.openLenses(event),
			close: () => this.setLens(null),
			spotlight: (id) => {
				this.spotlight = id;
				this.linkSpotlight = null;
				this.updateFocus();
				this.updateLegends();
			},
			recolor: (id, color, point) => this.recolorGroup(id, color, point),
		});
		this.search = new SearchBox(this.contentEl, {
			items: () => this.host.index.all(),
			highlight: (paths) => {
				this.matches = paths;
				this.updateFocus();
			},
			pick: (path) => this.reveal(path),
			closed: () => this.stage.focus(),
		});
		this.colors = new ColorPopover(this.contentEl);
		this.editor = new InlineEditor(this.contentEl);
		this.registerEvents();
		// Resizing inside the observer itself would make the browser report an unfinished loop.
		const observer = new ResizeObserver(() => {
			this.contentEl.win.requestAnimationFrame(() => this.resize());
		});
		observer.observe(this.stage);
		this.register(() => observer.disconnect());
		this.activePath = this.app.workspace.getActiveFile()?.path ?? null;
		this.loadTheme();
		this.host.surfaces.add(this);
		this.ready = true;
		this.resize();
		// The state, when there is one, arrives right after this method returns.
		this.contentEl.win.setTimeout(() => {
			if (!this.hasOpened) this.start();
		}, 0);
	}

	override onunload(): void {
		this.host.surfaces.delete(this);
		if (!this.ready) return;
		this.ready = false;
		this.stopLoop();
		this.clearTimers();
		closePopover(this.hoverPopover);
		this.contentEl.empty();
	}

	getState(): MapState {
		const { saved } = this.host;
		return {
			root: this.rootPath,
			layout: this.layout,
			expanded: [...this.expanded],
			camera: {
				x: Math.round(this.camera.x),
				y: Math.round(this.camera.y),
				zoom: Number(this.camera.zoom.toFixed(3)),
			},
			...(saved ? { view: saved.id } : {}),
		};
	}

	setState(data: MapState): void {
		const saved = this.host.settings.views.find((view) => view.id === data.view);
		if (saved) this.host.layer(saved.look, saved);
		else if (this.host.saved) this.host.share();
		if (typeof data.root === 'string') this.rootPath = data.root;
		if (data.layout && LAYOUT_MODES.includes(data.layout)) this.layout = data.layout;
		this.hasSavedBranches = Array.isArray(data.expanded);
		if (Array.isArray(data.expanded)) this.expanded = new Set(data.expanded);
		this.restoredCamera = data.camera ?? null;
		if (this.ready) this.start();
	}

	/** Options that hold only here, for maps described inside a note. */
	layer(options: Partial<OnixSettings>): void {
		this.host.layer(options);
	}

	private start(): void {
		// While Obsidian loads there is nothing to draw yet. The plugin calls refresh() when there is.
		if (!this.host.index.isReady) return;
		if (!this.app.vault.getFolderByPath(this.rootPath)) this.rootPath = '/';
		if (!this.hasSavedBranches) this.openInitialLevels();
		this.hasSavedBranches = true;
		this.hasOpened = true;
		this.toolbar.update();
		this.update();
		if (this.layout === 'organic') this.physics.settle(this.physicsInput());
		this.hasFramed = false;
		this.frameInitially();
	}

	private frameInitially(): void {
		if (this.hasFramed || this.camera.width < 2 || !this.model.root) return;
		this.hasFramed = true;
		if (this.restoredCamera) {
			const { x, y, zoom } = this.restoredCamera;
			this.camera.jumpTo(x, y, zoom);
			this.restoredCamera = null;
		} else {
			const bounds = this.bounds();
			if (!bounds) return;
			const frame = this.camera.frameFor(bounds);
			// Starts a little closer and settles back while the branches grow.
			this.camera.jumpTo(frame.x, frame.y, frame.zoom * (this.reducedMotion ? 1 : 1.18));
			this.camera.flyTo(frame.x, frame.y, frame.zoom);
			this.isAutoFramed = true;
		}
		this.wake();
	}

	private openInitialLevels(): void {
		this.expanded.clear();
		const open = (path: string, depth: number) => {
			if (depth >= this.host.settings.initialDepth) return;
			for (const folder of this.host.index.get(path)?.folders ?? []) {
				this.expanded.add(folder.path);
				open(folder.path, depth + 1);
			}
		};
		// The center is always open, so one level means just the main branches.
		open(this.rootPath, 1);
	}

	private get reducedMotion(): boolean {
		return this.contentEl.win.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	// Events from Obsidian

	private registerEvents(): void {
		const { stage } = this;
		this.registerDomEvent(stage, 'pointerdown', (event) => this.onPointerDown(event));
		this.registerDomEvent(stage, 'pointermove', (event) => this.onPointerMove(event));
		this.registerDomEvent(stage, 'pointerup', (event) => this.onPointerUp(event));
		this.registerDomEvent(stage, 'pointercancel', (event) => this.onPointerUp(event, true));
		this.registerDomEvent(stage, 'pointerleave', () => {
			this.isPointerOver = false;
			if (!this.gesture && !this.isKeyboardHover) this.setHovered(null);
		});
		this.registerDomEvent(stage, 'contextmenu', (event) => this.onContextMenu(event));
		this.registerDomEvent(stage, 'keydown', (event) => this.onKeyDown(event));
		this.registerDomEvent(stage, 'wheel', (event) => this.onWheel(event), { passive: false });
		this.registerEvent(
			this.app.workspace.on('css-change', () => {
				if (!this.ready) return;
				this.loadTheme();
				this.renderer.resetMetrics();
				this.update();
			}),
		);
		this.registerEvent(
			this.app.workspace.on('file-open', (file) => {
				if (!file || file.path === this.activePath) return;
				this.activePath = file.path;
				const isHere = this.app.workspace.getMostRecentLeaf() === this.owner.leaf;
				if (this.host.settings.followActive && !this.owner.isEmbedded && !isHere) {
					this.reveal(file.path, false);
				}
				this.wake();
			}),
		);
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				// Icons may have changed in Iconize while the map was in the background.
				if (leaf && leaf === this.owner.leaf && this.hasOpened) this.update();
			}),
		);
		this.registerEvent(this.app.workspace.on('layout-change', () => this.wake()));
		// A map moved to another window has to animate with that window's clock.
		this.register(
			this.contentEl.onWindowMigrated(() => {
				this.stopLoop();
				this.resize();
			}),
		);
	}

	/** On phones the bar of Obsidian floats over the map, and ours sits on top of it. */
	private measureInsets(): void {
		const bar = Platform.isMobile && !this.owner.isEmbedded ? this.contentEl.doc.querySelector('.mobile-navbar') : null;
		const box = bar?.getBoundingClientRect();
		// Tablets keep the bar in the page, hidden and without a size.
		const top = box && box.height > 0 ? box.top : Infinity;
		const covered = Math.max(0, Math.round(this.stage.getBoundingClientRect().bottom - top));
		this.contentEl.setCssProps({ '--onix-bottom': `${covered}px` });
		const isRow = Platform.isPhone || this.owner.isEmbedded;
		this.camera.insets = { right: isRow ? 0 : 48, bottom: covered + (isRow ? 48 : 0) };
	}

	/** Notes build their blocks, and put away the ones out of sight, outside the page, where there are no colors to read. */
	private loadTheme(): void {
		this.isThemeStale = !this.contentEl.isConnected;
		this.appTheme = readTheme(this.contentEl, THEME_COLOR_VARIABLES);
		this.wearSkin();
	}

	private wearSkin(): void {
		this.skin = this.host.settings.skin;
		this.theme = dress(this.appTheme, this.skin);
		// Text that floats right over the map has to be read on the background of the skin.
		this.contentEl.setCssProps({ '--onix-ink': toHex(this.theme.text), '--onix-ink-muted': toHex(this.theme.muted) });
	}

	/** Leaves a picture of the old skin fading over the new one. */
	private changeSkin(): void {
		if (this.hasOpened && !this.reducedMotion && this.contentEl.isShown() && this.canvas.width > 0) {
			const ghost = this.stage.createEl('canvas', { cls: 'onix-ghost' });
			ghost.width = this.canvas.width;
			ghost.height = this.canvas.height;
			ghost.getContext('2d')?.drawImage(this.canvas, 0, 0);
			this.contentEl.win.setTimeout(() => ghost.remove(), 420);
		}
		this.wearSkin();
	}

	resize(): void {
		if (!this.ready) return;
		const width = this.stage.clientWidth;
		const height = this.stage.clientHeight;
		if (width === 0 || height === 0) return;
		if (this.isThemeStale) {
			this.loadTheme();
			if (this.hasOpened) this.refresh();
		}
		this.measureInsets();
		const ratio = this.pixelRatio;
		const pixelWidth = Math.round(width * ratio);
		const pixelHeight = Math.round(height * ratio);
		if (this.canvas.width === pixelWidth && this.canvas.height === pixelHeight) {
			this.wake();
			return;
		}
		this.camera.width = width;
		this.camera.height = height;
		this.canvas.width = pixelWidth;
		this.canvas.height = pixelHeight;
		if (!this.hasOpened) return;
		this.frameInitially();
		const bounds = this.isAutoFramed ? this.bounds() : null;
		if (bounds) {
			const frame = this.camera.frameFor(bounds);
			this.camera.jumpTo(frame.x, frame.y, frame.zoom);
		}
		// The keyboard of a phone takes half of the screen, maybe over the field.
		if (this.editor.isOpen) this.showEdited();
		// Resizing clears the canvas, so draw now to avoid a blank frame.
		if (this.contentEl.isShown()) this.renderer.draw(this.scene(), ratio);
		this.wake();
	}

	private get pixelRatio(): number {
		// Phones pack three pixels into one. Two look the same on a map and spare the battery.
		return Math.min(this.contentEl.win.devicePixelRatio || 1, Platform.isMobile ? 2 : 3);
	}

	/** Called by the plugin when the vault or the options change. */
	refresh(isReread = false): void {
		if (isReread) this.host.follow();
		if (!this.ready) return;
		if (!this.hasOpened) {
			this.start();
			return;
		}
		if (!this.app.vault.getFolderByPath(this.rootPath)) this.rootPath = '/';
		this.toolbar.update();
		this.update();
	}

	/** Called by the plugin when an item is renamed or moved, before the refresh. */
	onRename(from: string, to: string): void {
		this.model.rename(from, to);
		const follow = (path: string) =>
			path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path;
		this.expanded = new Set([...this.expanded].map(follow));
		this.limits = new Map([...this.limits].map(([path, limit]) => [follow(path), limit]));
		this.rootPath = follow(this.rootPath);
		if (this.activePath) this.activePath = follow(this.activePath);
		if (this.draft) {
			this.draft.parent = follow(this.draft.parent);
			if (this.draft.after) this.draft.after = follow(this.draft.after);
		}
		if (this.editing) this.editing = follow(this.editing);
	}

	reloadIcons(): void {
		this.icons.clear();
		this.refresh();
	}

	// Updating the map

	/**
	 * Recomputes nodes, styles and layout. The pivot stays still on screen while
	 * everything else moves around it.
	 */
	private update(pivotId?: string): void {
		if (!this.ready) return;
		const { settings, index } = this.host;
		const pivot = pivotId ? this.model.nodes.get(pivotId) : undefined;
		const before = pivot ? { x: pivot.x, y: pivot.y } : null;
		const known = this.model.order.length;
		if (settings.skin !== this.skin) this.changeSkin();

		this.model.sync({
			index,
			settings,
			layout: this.layout,
			rootPath: this.rootPath,
			vaultName: this.app.vault.getName(),
			expanded: this.expanded,
			limits: this.limits,
			draft: this.draft,
			spawn: before ?? { x: 0, y: 0 },
		});
		this.readLens();
		this.readConnections();
		this.updateLegends();
		styleNodes(this.app, this.model, this.host, this.theme, this.lens);
		const { root, order } = this.model;
		growFolders(order, settings.sizeByCount);
		for (const node of order) this.renderer.measure(node, this.scene());
		if (root) applyLayout(root, this.layout, settings);

		const after = pivotId ? this.model.nodes.get(pivotId) : undefined;
		if (before && after && this.layout !== 'organic') {
			const rest = restingPosition(after, this.layout);
			this.shiftWorld(rest.x - before.x, rest.y - before.y);
		}
		if (this.layout === 'organic') this.physics.reheat(known === 0 ? 1 : 0.55);
		if (this.reducedMotion) this.physics.settle(this.physicsInput());

		// References may point to nodes that are gone.
		if (this.hovered && this.model.nodes.get(this.hovered.id) !== this.hovered) this.setHovered(null);
		if (this.selected && this.model.nodes.get(this.selected.id) !== this.selected) this.selected = null;
		this.updateTrail();
		this.updateFocus();
		this.renderBreadcrumb();
		this.minimap.canvas.toggle(this.hasMinimap);
		this.updateEmptyState();
		this.wake();
	}

	private get hasMinimap(): boolean {
		return this.host.settings.showMinimap && !Platform.isPhone && !this.owner.isEmbedded;
	}

	private readLens(): void {
		const { settings, index } = this.host;
		const { lens, lensColors } = settings;
		if (!lens) {
			this.lens = null;
			this.lensStamp = '';
			this.spotlight = null;
		} else {
			// Opening a folder changes nothing here, so the vault is not read again for it.
			const stamp = JSON.stringify([index.version, this.rootPath, lens, lensColors[lensColorKey(lens)] ?? null]);
			if (stamp !== this.lensStamp) this.lens = readLens(this.app, index, lens, this.rootPath, lensColors);
			this.lensStamp = stamp;
		}
	}

	private readConnections(): void {
		const { settings, index } = this.host;
		if (settings.connections) {
			const stamp = `${index.version}|${this.rootPath}`;
			if (!this.linkReading || stamp !== this.linkStamp) this.linkReading = readLinks(this.app, index, this.rootPath);
			this.linkStamp = stamp;
		} else {
			this.linkReading = null;
			this.linkSpotlight = null;
		}
		const reading = this.linkReading;
		this.links = placeLinks(reading ?? { pairs: [] }, this.model, index, this.links);
		if (this.reducedMotion) {
			this.links = this.links.filter((link) => !link.leaving);
			for (const link of this.links) link.shown = 1;
		}
		for (const node of this.model.order) {
			const isNote = node.file instanceof TFile && node.file.extension === 'md';
			node.unlinked = reading !== null && isNote && !reading.degree.has(node.path);
		}
	}

	private updateLegends(): void {
		this.linksPanel.update(this.linkReading, this.linkSpotlight);
		this.legend.update(this.lens, this.spotlight);
	}

	/** Moves every coordinate at once. The camera follows, so nothing changes on screen. */
	private shiftWorld(dx: number, dy: number): void {
		for (const node of this.model.order) {
			node.x += dx;
			node.y += dy;
		}
		for (const node of this.model.dying) {
			node.x += dx;
			node.y += dy;
		}
		this.camera.rebase(dx, dy);
	}

	private updateEmptyState(): void {
		const isEmpty = !this.model.root || !this.model.root.expandable;
		this.contentEl.toggleClass('is-empty', isEmpty);
		this.emptyState.toggle(isEmpty);
		if (!isEmpty) return;
		this.emptyState.empty();
		this.emptyState.createDiv({ cls: 'onix-empty-title', text: t('empty.title') });
		this.emptyState.createDiv({ text: t('empty.text') });
		if (this.rootPath !== '/') {
			this.emptyState
				.createEl('button', { text: t('empty.back') })
				.addEventListener('click', () => this.focusOn('/'));
		}
	}

	private renderBreadcrumb(): void {
		const { saved } = this.host;
		const parts = this.rootPath === '/' ? [] : this.rootPath.split('/');
		this.breadcrumb.empty();
		this.breadcrumb.toggle(parts.length > 0 || saved !== null);
		if (saved) {
			const hasChanges = this.host.hasChanges(this.layout, this.rootPath);
			const chip = this.breadcrumb.createEl('button', {
				cls: 'onix-crumb onix-crumb-view',
				attr: { type: 'button' },
			});
			setIcon(chip.createSpan(), 'bookmark');
			chip.createSpan({ text: saved.name });
			if (hasChanges) chip.createSpan({ cls: 'onix-crumb-changed', text: '•' });
			setTooltip(chip, t(hasChanges ? 'views.changed' : 'toolbar.views'));
			chip.addEventListener('click', (event) => this.openViews(event));
			if (parts.length > 0) this.breadcrumb.createSpan({ cls: 'onix-crumb-separator', text: '|' });
		}
		if (parts.length === 0) return;
		const crumb = (label: string, path: string, current: boolean) => {
			const item = this.breadcrumb.createEl('button', {
				cls: 'onix-crumb',
				text: label,
				attr: { type: 'button' },
			});
			if (current) item.setAttr('aria-current', 'page');
			else item.addEventListener('click', () => this.focusOn(path));
		};
		crumb(this.app.vault.getName(), '/', false);
		parts.forEach((part, index) => {
			this.breadcrumb.createSpan({ cls: 'onix-crumb-separator', text: '›' });
			crumb(part, parts.slice(0, index + 1).join('/'), index === parts.length - 1);
		});
	}

	// Animation

	private wake(): void {
		if (this.frameId || !this.ready || !this.hasOpened || !this.contentEl.isShown()) return;
		this.frameWindow = this.contentEl.win;
		this.lastFrame = 0;
		this.frameId = this.frameWindow.requestAnimationFrame((time) => this.tick(time));
	}

	private stopLoop(): void {
		if (this.frameId) this.frameWindow?.cancelAnimationFrame(this.frameId);
		this.frameId = 0;
	}

	private physicsInput(time = 0): PhysicsInput {
		const gesture = this.gesture;
		const dragged = gesture?.kind === 'node' ? gesture.node : null;
		const world = this.camera.toWorld(this.pointer.x, this.pointer.y);
		let dragX = world.x - (gesture?.grab.x ?? 0);
		if (dragged && this.magnet?.isOn) {
			const line = restingPosition(dragged, this.layout).x;
			dragX = line + GIVE * Math.tanh((dragX - line) / 140);
		}
		return {
			order: this.model.order,
			dying: this.model.dying,
			mode: this.layout,
			bounce: this.host.settings.bounce,
			idleMotion: this.host.settings.idleMotion && !this.reducedMotion,
			dragged,
			dragX,
			dragY: world.y - (gesture?.grab.y ?? 0),
			time,
		};
	}

	private tick(time: number): void {
		this.frameId = 0;
		if (!this.ready || !this.contentEl.isShown()) return;
		const dt = this.lastFrame ? Math.min((time - this.lastFrame) / 1000, 0.05) : 1 / 60;

		if (this.tracking) this.followTracked(time);
		const cameraMoving = this.camera.step(dt);
		const nodesMoving = this.physics.step(dt, this.physicsInput(time / 1000));

		this.hoverAge += dt;
		const scene = this.scene();
		this.renderer.draw(scene, this.pixelRatio);
		const isEasing = this.renderer.isEasing(scene) || this.renderer.isSparking;
		if (this.links.some((link) => link.leaving && link.shown === 0)) {
			this.links = this.links.filter((link) => !link.leaving || link.shown > 0);
		}
		if (this.hasMinimap && time - this.lastMinimap > 66) {
			this.minimap.draw(this.model, this.camera, this.theme, this.pixelRatio);
			this.lastMinimap = time;
		}
		this.placeAnchor();
		this.placeEditor();

		if (cameraMoving || nodesMoving || isEasing || this.tracking || this.gesture?.kind === 'node') {
			this.lastFrame = time;
			this.frameId = this.contentEl.win.requestAnimationFrame((next) => this.tick(next));
			this.frameWindow = this.contentEl.win;
			return;
		}
		if (this.hasMinimap) {
			this.minimap.draw(this.model, this.camera, this.theme, this.pixelRatio);
		}
		// The map stopped, maybe with another node under a mouse that did not move.
		if (this.isPointerOver && !this.gesture && !this.isKeyboardHover) this.setHovered(this.hitTest(this.pointer));
	}

	private scene(): Scene {
		return {
			model: this.model,
			camera: this.camera,
			theme: this.theme,
			settings: this.host.settings,
			layout: this.layout,
			hovered: this.hovered,
			trail: this.trail,
			selected: this.selected,
			dropTarget: this.dropTarget,
			activePath: this.activePath,
			crossLinks: this.crossLinks,
			links: this.links,
			litLinks: this.litLinks,
			spark:
				this.hovered?.parent && this.host.settings.sparks && !this.gesture && !this.reducedMotion
					? { to: this.hovered, age: this.hoverAge }
					: null,
			guide: this.guide(),
			isStill: false,
			moreLabel: (count) => t('node.more', { count }),
			emptyLabel: t('balloon.empty'),
		};
	}

	/** The line of the column a node is being dragged along. */
	private guide(): Scene['guide'] {
		const node = this.gesture?.kind === 'node' ? this.gesture.node : null;
		if (!node?.parent || !this.magnet?.isOn) return null;
		const { align } = this.host.settings;
		const edge = align === 'left' ? -0.5 : align === 'right' ? 0.5 : 0;
		const lineOf = (item: MapNode) => restingPosition(item, this.layout).x + item.w * edge;
		const x = lineOf(node);
		let from = node.y - node.h / 2;
		let to = node.y + node.h / 2;
		let count = 0;
		for (const item of node.parent.children) {
			if (item.dir !== node.dir || Math.abs(lineOf(item) - x) > 1) continue;
			from = Math.min(from, item.y - item.h / 2);
			to = Math.max(to, item.y + item.h / 2);
			count++;
		}
		return count > 1 ? { x, from: from - 14, to: to + 14 } : null;
	}

	private followTracked(time: number): void {
		const { tracking } = this;
		if (!tracking) return;
		if (tracking.until === 0) tracking.until = time + 1100;
		if (time > tracking.until || this.model.nodes.get(tracking.node.id) !== tracking.node) {
			this.tracking = null;
			return;
		}
		const { x, y } = restingPosition(tracking.node, this.layout);
		this.camera.flyTo(x, y, tracking.zoom);
	}

	/** Bounds of some nodes, with the counts and balloons beside them. */
	private boundsWithSides(nodes: MapNode[]): Bounds | null {
		const { layout } = this;
		const bounds = boundsOf(nodes, layout);
		if (!bounds || !hasColumns(layout)) return bounds;
		for (const node of nodes) {
			const side = this.renderer.sideWidth(node, this.host.settings);
			if (side === 0) continue;
			const { x, y } = restingPosition(node, layout);
			const edge = x + node.dir * (node.w / 2 + side);
			bounds.minX = Math.min(bounds.minX, edge);
			bounds.maxX = Math.max(bounds.maxX, edge);
			bounds.minY = Math.min(bounds.minY, y - node.h / 2 - node.halo);
			bounds.maxY = Math.max(bounds.maxY, y + node.h / 2 + node.halo);
		}
		return bounds;
	}

	private bounds(): Bounds | null {
		const { layout, links } = this;
		const bounds = this.boundsWithSides(this.model.order);
		if (!bounds || !hasColumns(layout)) return bounds;
		// Arcs go past the boxes, so they need room too.
		let left = 0;
		let right = 0;
		for (const { from, to, leaving } of links) {
			if (leaving || from.dir !== to.dir) continue;
			const room = bulgeOf(restingPosition(to, layout).y - restingPosition(from, layout).y) * 0.75;
			if (from.dir > 0) right = Math.max(right, room);
			else left = Math.max(left, room);
		}
		bounds.minX -= left;
		bounds.maxX += right;
		return bounds;
	}

	// Commands

	fit(): void {
		const bounds = this.bounds();
		if (!bounds) return;
		this.tracking = null;
		this.isAutoFramed = true;
		const frame = this.camera.frameFor(bounds);
		this.camera.flyTo(frame.x, frame.y, frame.zoom);
		this.wake();
	}

	setLayout(layout: LayoutMode): void {
		if (layout === this.layout) return;
		this.layout = layout;
		this.host.settings.layout = layout;
		this.host.saveSoon();
		this.toolbar.update();
		this.update();
		this.changed();
		if (layout === 'organic') {
			this.physics.reheat(1);
			// The final size is only known once the simulation calms down.
			this.contentEl.win.setTimeout(() => this.fit(), 700);
			return;
		}
		this.fit();
	}

	nextLayout(): void {
		const index = LAYOUT_MODES.indexOf(this.layout);
		this.setLayout(LAYOUT_MODES[(index + 1) % LAYOUT_MODES.length] ?? 'mindmap');
	}

	tidy(): void {
		this.host.settings.pins[this.layout] = {};
		this.host.saveSoon();
		this.update();
		this.fit();
	}

	expandLevel(): void {
		const closed = this.model.order.filter((node) => node.isFolder && node.expandable && !node.expanded);
		if (closed.length === 0) return;
		let total = this.model.order.length;
		for (const node of closed) {
			total += this.childrenToShow(node.path);
			if (total > MAX_OPEN_NODES) {
				new Notice(t('notice.too-many', { count: MAX_OPEN_NODES }));
				break;
			}
			this.expanded.add(node.path);
		}
		this.changed();
		this.update();
		this.fit();
	}

	collapseAll(): void {
		this.expanded.clear();
		this.limits.clear();
		this.changed();
		this.update();
		this.fit();
	}

	setLens(lens: Lens | null): void {
		this.spotlight = null;
		this.host.settings.lens = lens;
		this.host.applySettings('look');
	}

	toggleConnections(): void {
		this.host.settings.connections = !this.host.settings.connections;
		this.host.applySettings('look');
		if (this.isAutoFramed) this.fit();
	}

	setAlign(align: Align): void {
		this.host.settings.align = align;
		this.host.applySettings('look');
		if (align !== 'free' && !hasColumns(this.layout)) new Notice(t('align.no-columns'));
		else if (this.isAutoFramed) this.fit();
	}

	nextSkin(): void {
		const { settings } = this.host;
		settings.skin = SKINS[(SKINS.indexOf(settings.skin) + 1) % SKINS.length] ?? 'classic';
		this.host.applySettings('look');
	}

	openLenses(event: MouseEvent): void {
		const toggle = Platform.isPhone || this.owner.isEmbedded ? () => this.toggleConnections() : null;
		openLensMenu(this.app, event, this.host, (lens) => this.setLens(lens), toggle);
	}

	private recolorGroup(id: string, color: string, { x, y }: Point): void {
		const { settings } = this.host;
		if (!settings.lens) return;
		const key = lensColorKey(settings.lens);
		this.colors.open({
			x,
			y,
			current: color,
			onPick: (picked) => {
				const chosen = { ...(settings.lensColors[key] ?? {}) };
				if (picked) chosen[id] = picked;
				else delete chosen[id];
				settings.lensColors[key] = chosen;
				this.host.applySettings('look');
			},
		});
	}

	openViews(event: MouseEvent): void {
		openViewsMenu(this.app, event, this);
	}

	/** Everything about this map that a saved view remembers. */
	captureView(name: string): SavedView {
		return {
			id: Math.random().toString(36).slice(2, 10),
			name,
			root: this.rootPath,
			layout: this.layout,
			expanded: [...this.expanded],
			look: lookOf(this.host.settings),
		};
	}

	openSaved(view: SavedView): void {
		// Kept once, so going from view to view still leads back to the map of before.
		if (!this.host.saved) this.beforeView = this.getState();
		this.host.layer(view.look, view);
		this.show(view);
	}

	leaveSaved(): void {
		if (!this.host.saved) return;
		this.host.share();
		const before = this.beforeView;
		this.beforeView = null;
		this.show({
			root: before?.root ?? '/',
			layout: before?.layout ?? this.host.settings.layout,
			expanded: before?.expanded ?? null,
		});
	}

	private show({ root, layout, expanded }: { root: string; layout: LayoutMode; expanded: string[] | null }): void {
		this.toolbar.closePanel();
		this.setHovered(null);
		this.spotlight = this.linkSpotlight = null;
		this.rootPath = this.app.vault.getFolderByPath(root) ? root : '/';
		this.layout = layout;
		if (expanded) this.expanded = new Set(expanded);
		else this.openInitialLevels();
		this.limits.clear();
		this.changed();
		this.owner.titleChanged();
		if (!this.hasOpened) return;
		this.toolbar.update();
		this.update();
		if (layout === 'organic') {
			this.physics.reheat(1);
			this.contentEl.win.setTimeout(() => this.fit(), 700);
		}
		this.fit();
	}

	openSearch(): void {
		this.toolbar.closePanel();
		this.search.open();
	}

	/** Makes a folder the center of the map. */
	focusOn(path: string): void {
		if (path === this.rootPath) {
			this.fit();
			return;
		}
		// Both the new and the old center can serve as the fixed point of the transition.
		const goingIn = this.model.nodes.has(path);
		const pivot = goingIn ? path : this.rootPath;
		if (!goingIn) {
			// Keeps the way back open, so the previous center is visible in the wider map.
			const parts = this.rootPath.split('/');
			for (let i = 1; i <= parts.length; i++) this.expanded.add(parts.slice(0, i).join('/'));
		}
		this.rootPath = path;
		this.setHovered(null);
		this.changed();
		this.update(pivot);
		this.owner.titleChanged();
		if (this.layout === 'organic') this.contentEl.win.setTimeout(() => this.fit(), 500);
		this.fit();
	}

	/** Travels to an item, opening whatever is needed to show it. */
	reveal(path: string, select = true): boolean {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!file) return false;
		const { index } = this.host;
		const parent = file.parent;
		const siblings = parent ? index.get(parent.path) : undefined;
		const position = siblings ? [...siblings.folders, ...siblings.files].findIndex((item) => item === file) : -1;
		if (!parent || position < 0) {
			if (select) new Notice(t('notice.not-visible'));
			return false;
		}
		if (this.rootPath !== '/' && !path.startsWith(this.rootPath + '/')) this.rootPath = '/';
		for (let folder: TFolder | null = parent; folder && !folder.isRoot(); folder = folder.parent) {
			this.expanded.add(folder.path);
		}
		const limit = this.limits.get(parent.path) ?? this.host.settings.chunk;
		if (position >= limit) this.limits.set(parent.path, position + 5);
		this.changed();
		this.update();
		const node = this.model.nodes.get(path);
		if (!node) return false;
		if (select) this.select(node);
		this.isAutoFramed = false;
		node.pulse = 1;
		this.tracking = { node, until: 0, zoom: Math.max(this.camera.zoom, 0.95) };
		this.wake();
		return true;
	}

	async copyImage(): Promise<void> {
		try {
			// The clipboard gets a promise, because phones only accept a copy that starts with the tap.
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': this.renderImage() })]);
			new Notice(t('notice.copied'));
		} catch {
			new Notice(t('notice.copy-failed'));
		}
	}

	private async renderImage(): Promise<Blob> {
		const bounds = this.bounds();
		if (!bounds) throw new Error('Nothing to draw');
		// The image shows the whole map, not the branch that happens to be under the mouse.
		this.setHovered(null);
		// Balloons that float may go past the last node, as far as their size and the name they stand on.
		const floating = this.model.order.filter((node) => node.balloon && node.balloonFloats);
		const reach = Math.max(0, ...floating.map((node) => node.textWidth + Math.max(node.balloon?.w ?? 0, node.balloon?.h ?? 0)));
		const margin = PICTURE_MARGIN + reach;
		const width = bounds.maxX - bounds.minX + margin * 2;
		const height = bounds.maxY - bounds.minY + margin * 2;
		// iOS refuses canvases above 16 million pixels.
		const side = Platform.isMobile ? 4000 : 8000;
		const zoom = Math.min(2, side / width, side / height);
		const layer = createEl('canvas');
		const output = createEl('canvas');
		layer.width = Math.round(width * zoom);
		layer.height = Math.round(height * zoom);
		const layerContext = layer.getContext('2d');
		const outputContext = output.getContext('2d');
		if (!layerContext || !outputContext) throw new Error('No canvas');

		const camera = new Camera();
		camera.width = layer.width;
		camera.height = layer.height;
		camera.jumpTo((bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, zoom);
		const renderer = new Renderer(layerContext, this.icons, this.covers);
		const scene: Scene = {
			...this.scene(),
			camera,
			hovered: null,
			selected: null,
			spark: null,
			crossLinks: [],
			litLinks: new Set(),
			isStill: true,
		};
		// The first pass asks for sharper icons, the second one uses them.
		renderer.draw(scene, 1);
		// Covers may take a little longer, but not forever.
		for (let wait = 0; wait === 0 || (this.covers.isBusy && wait < 20); wait++) {
			await new Promise((resolve) => this.contentEl.win.setTimeout(resolve, 350));
		}
		renderer.draw(scene, 1);
		// Only now it is known where the balloons ended up, so the empty space around them goes away.
		const frame = { ...bounds };
		for (const node of floating) {
			const box = renderer.balloonBox(scene, node);
			if (!box) continue;
			frame.minX = Math.min(frame.minX, box.x);
			frame.minY = Math.min(frame.minY, box.y);
			frame.maxX = Math.max(frame.maxX, box.x + box.w);
			frame.maxY = Math.max(frame.maxY, box.y + box.h);
		}
		const start = camera.toScreen(frame.minX - PICTURE_MARGIN, frame.minY - PICTURE_MARGIN);
		const end = camera.toScreen(frame.maxX + PICTURE_MARGIN, frame.maxY + PICTURE_MARGIN);
		const left = Math.max(0, Math.floor(start.x));
		const top = Math.max(0, Math.floor(start.y));
		output.width = Math.min(layer.width, Math.ceil(end.x)) - left;
		output.height = Math.min(layer.height, Math.ceil(end.y)) - top;
		outputContext.fillStyle = toHex(this.theme.background);
		outputContext.fillRect(0, 0, output.width, output.height);
		outputContext.drawImage(layer, -left, -top);
		// Balloons moved to suit the picture, and now go back to suit the screen.
		if (floating.length > 0) this.wake();
		return new Promise((resolve, reject) => {
			output.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Empty image'))), 'image/png');
		});
	}

	// Branches

	private changed(): void {
		this.owner.changed();
	}

	private childrenToShow(path: string): number {
		const entry = this.host.index.get(path);
		if (!entry) return 0;
		return Math.min(entry.folders.length + entry.files.length, (this.limits.get(path) ?? this.host.settings.chunk) + 1);
	}

	private toggle(node: MapNode): void {
		if (!node.expandable || node === this.model.root) return;
		if (node.expanded) this.expanded.delete(node.path);
		else this.expanded.add(node.path);
		this.changed();
		this.update(node.id);
		if (!node.expanded) return;
		this.bringIntoView(node);
	}

	private bringIntoView(node: MapNode): void {
		if (!this.host.settings.keepInView || this.layout === 'organic') return;
		const bounds = this.boundsWithSides([node, ...node.children]);
		if (bounds) this.camera.reveal(bounds);
	}

	private expandBranch(node: MapNode): void {
		let total = this.model.order.length;
		const queue = [node.path];
		for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
			total += this.childrenToShow(path);
			if (total > MAX_OPEN_NODES) {
				new Notice(t('notice.too-many', { count: MAX_OPEN_NODES }));
				break;
			}
			this.expanded.add(path);
			for (const folder of this.host.index.get(path)?.folders ?? []) queue.push(folder.path);
		}
		this.changed();
		this.update(node.id);
		this.fit();
	}

	private showMore(node: MapNode): void {
		const current = this.limits.get(node.path) ?? this.host.settings.chunk;
		this.limits.set(node.path, current + this.host.settings.chunk);
		this.update(node.path);
	}

	// Pointer

	private localPoint(event: MouseEvent): Point {
		const box = this.stage.getBoundingClientRect();
		return { x: event.clientX - box.left, y: event.clientY - box.top };
	}

	private hitTest(point: Point, skip?: MapNode, isTouch = false): MapNode | null {
		const world = this.camera.toWorld(point.x, point.y);
		const slack = isTouch ? TOUCH_SLACK / this.camera.zoom : Math.max(3, 7 / this.camera.zoom - 3);
		const { order } = this.model;
		const scene = this.scene();
		let closest: MapNode | null = null;
		let closestGap = Infinity;
		for (let i = order.length - 1; i >= 0; i--) {
			const node = order[i];
			// Nodes still popping in would steal clicks meant for the folder they come from.
			if (!node || node.kind === 'draft' || node.delay > 0 || node.scale < 0.6 || (skip && skip.contains(node))) continue;
			const dx = world.x - node.x;
			const dy = world.y - node.y;
			let gap: number;
			if (node.labelBelow) {
				gap = Math.hypot(dx, dy) - node.badge / 2;
			} else {
				const outside = this.renderer.sideWidth(node, this.host.settings);
				const along = dx * node.dir;
				gap = Math.max(-node.w / 2 - along, along - node.w / 2 - outside, (Math.abs(dy) - node.h / 2) * 2);
			}
			// The balloon is part of its note.
			const balloon = node.balloon && this.renderer.balloonBox(scene, node);
			if (balloon) {
				const { x, y, w, h } = balloon;
				gap = Math.min(gap, Math.max(x - world.x, world.x - x - w, y - world.y, world.y - y - h));
			}
			if (gap <= 0) return node;
			// Near misses go to the closest node, not to whichever happens to be drawn last.
			if (gap <= slack && gap < closestGap) {
				closest = node;
				closestGap = gap;
			}
		}
		return closest;
	}

	private onPointerDown(event: PointerEvent): void {
		const point = this.localPoint(event);
		this.pointer = point;
		this.pointers.set(event.pointerId, point);
		this.colors.close();
		this.stage.focus({ preventScroll: true });
		this.hideTip();
		this.tracking = null;
		this.isAutoFramed = false;

		if (this.pointers.size === 2) {
			this.startPinch();
			return;
		}
		if (event.button === 2) return;
		const isTouch = event.pointerType === 'touch';
		const node = event.button === 1 ? null : this.hitTest(point, undefined, isTouch);
		const world = this.camera.toWorld(point.x, point.y);
		this.camera.halt();
		this.gesture = {
			kind: 'pending',
			isTouch,
			node,
			startX: point.x,
			startY: point.y,
			lastX: point.x,
			lastY: point.y,
			lastTime: event.timeStamp,
			velocity: { x: 0, y: 0 },
			button: event.button,
			grab: node ? { x: world.x - node.x, y: world.y - node.y } : { x: 0, y: 0 },
			pinchDistance: 0,
			pinchCenter: point,
			originalPin: node?.pin ?? null,
		};
		if (isTouch && node && node.kind !== 'more') {
			this.pressTimer = this.contentEl.win.setTimeout(() => {
				if (this.gesture?.kind !== 'pending') return;
				// The node lifts: moving now drags it, letting go opens the menu.
				this.gesture.kind = 'held';
				node.hoverTarget = 1;
				node.pulse = 1;
				navigator.vibrate?.(12);
				this.wake();
			}, LONG_PRESS);
		}
	}

	private startPinch(): void {
		const [a, b] = [...this.pointers.values()];
		if (!a || !b) return;
		this.contentEl.win.clearTimeout(this.pressTimer);
		if (this.gesture?.kind === 'node') this.cancelDrag();
		this.dropHold();
		this.gesture = {
			kind: 'pinch',
			isTouch: true,
			node: null,
			startX: 0,
			startY: 0,
			lastX: 0,
			lastY: 0,
			lastTime: 0,
			velocity: { x: 0, y: 0 },
			button: 0,
			grab: { x: 0, y: 0 },
			pinchDistance: Math.hypot(a.x - b.x, a.y - b.y),
			pinchCenter: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
			originalPin: null,
		};
	}

	/** A node lifted by a long press goes back to rest. */
	private dropHold(): void {
		const { gesture } = this;
		if (gesture?.kind === 'held' && gesture.node && gesture.node !== this.hovered) gesture.node.hoverTarget = 0;
	}

	private onPointerMove(event: PointerEvent): void {
		const point = this.localPoint(event);
		if (this.pointers.has(event.pointerId)) this.pointers.set(event.pointerId, point);
		const { gesture } = this;
		if (gesture?.kind === 'pinch') {
			this.pinch(gesture);
			return;
		}
		// The browser repeats the last move when the page changes under a still mouse.
		const isStill = point.x === this.pointer.x && point.y === this.pointer.y;
		this.pointer = point;
		if (!gesture) {
			if (event.pointerType === 'touch') return;
			this.isPointerOver = true;
			if (!isStill) this.isMouseLatest = true;
			if (isStill && this.isKeyboardHover) return;
			this.isKeyboardHover = false;
			this.setHovered(this.hitTest(point));
			// Arriving with the key already held: the event the anchor gets may not carry the key.
			if (Keymap.isModifier(event, 'Mod') && !this.askedPreview) this.askPreview(event);
			return;
		}
		if (gesture.kind === 'pending' || gesture.kind === 'held') {
			const threshold = gesture.isTouch ? TOUCH_THRESHOLD : DRAG_THRESHOLD;
			if (Math.hypot(point.x - gesture.startX, point.y - gesture.startY) < threshold) return;
			this.contentEl.win.clearTimeout(this.pressTimer);
			this.stage.setPointerCapture(event.pointerId);
			// Nodes fill the screen of a phone, so a finger moves the map unless it held the node first.
			const canDrag = gesture.node !== null && gesture.node.kind !== 'more';
			gesture.kind = canDrag && (!gesture.isTouch || gesture.kind === 'held') ? 'node' : 'pan';
			this.stage.toggleClass('is-grabbing', true);
			this.isKeyboardHover = false;
			if (gesture.kind === 'node') {
				this.setHovered(gesture.node);
				this.startMagnet(gesture.node);
			}
			this.updateFocus();
			this.removeAnchor();
			closePopover(this.hoverPopover);
		}
		const elapsed = Math.max(event.timeStamp - gesture.lastTime, 1) / 1000;
		const dx = point.x - gesture.lastX;
		const dy = point.y - gesture.lastY;
		if (gesture.kind === 'pan') {
			gesture.velocity.x += (dx / elapsed - gesture.velocity.x) * 0.35;
			gesture.velocity.y += (dy / elapsed - gesture.velocity.y) * 0.35;
			this.camera.panBy(dx, dy);
		} else if (gesture.kind === 'node' && gesture.node) {
			this.dragNode(gesture.node, event.shiftKey, gesture.isTouch);
		}
		gesture.lastX = point.x;
		gesture.lastY = point.y;
		gesture.lastTime = event.timeStamp;
		this.wake();
	}

	private pinch(gesture: Gesture): void {
		const [a, b] = [...this.pointers.values()];
		if (!a || !b) return;
		const distance = Math.hypot(a.x - b.x, a.y - b.y);
		const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		this.camera.panBy(center.x - gesture.pinchCenter.x, center.y - gesture.pinchCenter.y);
		if (gesture.pinchDistance > 0) {
			this.camera.zoomAt(center.x, center.y, distance / gesture.pinchDistance, true);
		}
		gesture.pinchDistance = distance;
		gesture.pinchCenter = center;
		this.wake();
	}

	private startMagnet(node: MapNode | null): void {
		const isAligned = this.host.settings.align !== 'free' && hasColumns(this.layout);
		this.magnet = null;
		if (!node?.parent || !isAligned) return;
		const startY = restingPosition(node, this.layout).y - restingPosition(node.parent, this.layout).y;
		const spots = new Map(this.model.order.map((item) => [item, item.placeY]));
		this.magnet = { startY, spots, isOn: true };
	}

	/** Moves a node along its column, while the neighbors step aside for it. */
	private dragAlongLine(node: MapNode, magnet: Magnet, isAiming: boolean): void {
		// A folder that steps aside could never be hit, so everyone goes back while one is being aimed at.
		magnet.isOn = !isAiming;
		node.pin = isAiming ? (this.gesture?.originalPin ?? null) : this.pinOnLine(node);
		this.relayoutFrom(node, magnet);
	}

	private relayoutFrom(node: MapNode, magnet: Magnet | null): void {
		for (const [item, y] of magnet?.spots ?? []) item.placeY = y;
		// The folder the node belongs to stays still on screen, or the node would chase it.
		const anchor = magnet ? node.parent : null;
		const before = anchor && restingPosition(anchor, this.layout);
		this.keepBranchShape(node, () => {
			if (this.model.root) applyLayout(this.model.root, this.layout, this.host.settings);
		});
		if (!anchor || !before) return;
		const after = restingPosition(anchor, this.layout);
		this.shiftWorld(after.x - before.x, after.y - before.y);
	}

	/** Only the height comes from the pointer. The distance kept for the free mode stays as it was. */
	private pinOnLine(node: MapNode): [number, number] {
		const kept = this.gesture?.originalPin?.[0] ?? 0;
		const y = this.physicsInput().dragY - homePosition(node, this.layout).y;
		if (this.layout !== 'mindmap' || node.depth !== 1) return [kept, y];
		// Main branches still change sides when the pointer crosses the center.
		const side = Math.sign(this.camera.toWorld(this.pointer.x, this.pointer.y).x - (this.model.root?.x ?? 0));
		const isKept = side === 0 || side === (Math.sign(node.homeX + kept) || Math.sign(node.homeX));
		if (isKept) return [kept, y];
		return [side === Math.sign(node.homeX) ? 0 : -2 * node.homeX, y];
	}

	private dragNode(node: MapNode, shift: boolean, isTouch: boolean): void {
		if (this.magnet) {
			this.dragAlongLine(node, this.magnet, shift && this.host.settings.shiftDragMoves);
		} else if (node.parent) {
			node.pin = this.pinAtPointer(node);
			// Crossing the center turns the branch around, so its children grow outward.
			if (this.layout === 'mindmap' && node.depth === 1 && this.model.root) {
				const side = Math.sign(this.camera.toWorld(this.pointer.x, this.pointer.y).x - this.model.root.x);
				if (side !== 0 && side !== node.dir) this.relayoutFrom(node, null);
			}
		}
		const target = this.host.settings.shiftDragMoves ? this.hitTest(this.pointer, node) : null;
		const accepts = target?.isFolder === true && target !== node.parent && node.parent !== null;
		this.dropTarget = accepts && shift ? target : null;
		// Changing places with a sibling is not a wish to go inside it.
		const isPassing = this.magnet?.isOn === true && target?.parent === node.parent;
		if (accepts && target && !isTouch && !isPassing) {
			this.showTip(t(shift ? 'tip.move' : 'tip.hold-shift', { name: target.name }), this.pointer);
		} else {
			this.hideTip();
		}
	}

	private pinAtPointer(node: MapNode): [number, number] {
		const { dragX, dragY } = this.physicsInput();
		if (this.layout === 'organic' || !node.parent) return [dragX, dragY];
		const home = homePosition(node, this.layout);
		return [dragX - home.x, dragY - home.y];
	}

	/** When a branch changes sides, positions saved inside it are mirrored with it. */
	private keepBranchShape(branch: MapNode, relayout: () => void): void {
		const side = branch.dir;
		relayout();
		if (branch.dir === side) return;
		const pins = this.host.settings.pins.mindmap;
		const prefix = `${branch.path}/`;
		for (const [path, pin] of Object.entries(pins)) {
			if (!path.startsWith(prefix)) continue;
			const mirrored: [number, number] = [-pin[0], pin[1]];
			pins[path] = mirrored;
			const node = this.model.nodes.get(path);
			if (node) node.pin = mirrored;
		}
	}

	private cancelDrag(): void {
		const { gesture } = this;
		if (gesture?.kind !== 'node' || !gesture.node) return;
		const { node } = gesture;
		gesture.node.pin = gesture.originalPin;
		gesture.kind = 'done';
		if (this.magnet) this.relayoutFrom(node, this.magnet);
		this.magnet = null;
		this.dropTarget = null;
		this.hideTip();
		this.stage.removeClass('is-grabbing');
		this.keepBranchShape(node, () => this.update());
		this.updateFocus();
	}

	private onPointerUp(event: PointerEvent, cancelled = false): void {
		this.pointers.delete(event.pointerId);
		this.contentEl.win.clearTimeout(this.pressTimer);
		const { gesture } = this;
		if (!gesture) return;
		if (gesture.kind === 'pinch') {
			this.continuePinch(event);
			return;
		}
		this.stage.removeClass('is-grabbing');
		if (this.stage.hasPointerCapture(event.pointerId)) this.stage.releasePointerCapture(event.pointerId);

		if (cancelled) {
			this.dropHold();
			this.cancelDrag();
		} else if (gesture.kind === 'held' && gesture.node) {
			const { node } = gesture;
			this.dropHold();
			this.gesture = null;
			// After the browser is done with this touch, or its own click would close the menu.
			this.contentEl.win.setTimeout(() => this.openMenu(node, event), 0);
		} else if (gesture.kind === 'pan') {
			// A pause before letting go means the person wanted to stop there.
			const idle = event.timeStamp - gesture.lastTime > 70;
			if (!idle && !this.reducedMotion) this.camera.fling(gesture.velocity.x, gesture.velocity.y);
		} else if (gesture.kind === 'node' && gesture.node) {
			this.finishDrag(gesture.node, gesture.originalPin);
		} else if (gesture.kind === 'pending') {
			this.gesture = null;
			this.onClick(this.hitTest(this.localPoint(event), undefined, gesture.isTouch), event);
		}
		this.gesture = null;
		this.updateFocus();
	}

	/** One finger left after a pinch keeps moving the map. */
	private continuePinch(event: PointerEvent): void {
		const [rest] = [...this.pointers.values()];
		if (!rest || !this.gesture) {
			this.gesture = null;
			return;
		}
		if (this.pointers.size > 1) {
			this.startPinch();
			return;
		}
		this.gesture = {
			...this.gesture,
			kind: 'pan',
			lastX: rest.x,
			lastY: rest.y,
			lastTime: event.timeStamp,
			velocity: { x: 0, y: 0 },
		};
	}

	private finishDrag(node: MapNode, originalPin: MapNode['pin']): void {
		this.hideTip();
		const { dropTarget, magnet } = this;
		this.dropTarget = null;
		if (!node.parent) {
			// The center has no automatic place to return to: the whole map settles where it was dropped.
			const { dragX, dragY } = this.physicsInput();
			this.gesture = null;
			this.shiftWorld(-dragX, -dragY);
			return;
		}
		if (dropTarget?.file instanceof TFolder && node.file) {
			node.pin = originalPin;
			this.gesture = null;
			this.magnet = null;
			void this.moveFile(node.file, dropTarget.file);
			return;
		}
		const pin = magnet ? this.pinOnLine(node) : this.pinAtPointer(node);
		const pins = this.host.settings.pins[this.layout];
		const { dragX, dragY } = this.physicsInput();
		// Let go where it already was, or back at its own place, a node stays automatic.
		node.pin = null;
		const automatic = restingPosition(node, this.layout);
		if (magnet && node.parent) {
			automatic.x = dragX - pin[0];
			automatic.y = restingPosition(node.parent, this.layout).y + magnet.startY;
		}
		const isUnmoved = !originalPin && Math.hypot(dragX - automatic.x, dragY - automatic.y) < SNAP;
		const isBack = (!magnet || originalPin !== null) && Math.hypot(pin[0], pin[1]) < SNAP;
		if (this.layout !== 'organic' && (isUnmoved || isBack)) {
			delete pins[node.path];
		} else {
			node.pin = [Math.round(pin[0]), Math.round(pin[1])];
			pins[node.path] = node.pin;
		}
		this.host.saveSoon();
		this.relayoutFrom(node, magnet);
		this.gesture = null;
		this.magnet = null;
	}

	private onClick(target: MapNode | null, event: PointerEvent): void {
		const now = event.timeStamp;
		const { x, y } = this.localPoint(event);
		const last = this.lastClick;
		const isSameSpot = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, y - last.y) < 8;
		// The first click opens the folder and its children appear right there, or the map slides
		// a little, so the second click counts for the node that received the first one.
		const node = isSameSpot && last.id ? (this.model.nodes.get(last.id) ?? target) : target;
		const id = node?.id ?? '';
		const isDouble = isSameSpot && last.id === id;
		this.lastClick = { id, time: isDouble ? 0 : now, x, y };
		closePopover(this.hoverPopover);
		this.toolbar.closePanel();

		if (!node) {
			this.selected = null;
			if (event.button === 0 && isDouble) this.fit();
			this.wake();
			return;
		}
		this.selected = null;
		if (node.kind === 'more') {
			this.showMore(node);
		} else if (node.isFolder) {
			if (node === this.model.root) this.fit();
			else if (isDouble || Keymap.isModifier(event, 'Mod')) this.focusOn(node.path);
			else this.toggle(node);
		} else if (node.file instanceof TFile) {
			void this.openFile(node.file, Keymap.isModEvent(event));
		}
	}

	private onWheel(event: WheelEvent): void {
		// Inside a note the wheel scrolls the page, until the map is clicked.
		if (this.owner.isEmbedded && !this.hasFocus && !event.ctrlKey && !event.metaKey) return;
		event.preventDefault();
		const point = this.localPoint(event);
		this.tracking = null;
		this.isAutoFramed = false;
		closePopover(this.hoverPopover);
		const unit = event.deltaMode === 1 ? 32 : 1;
		const wantsZoom = event.ctrlKey || event.metaKey || this.host.settings.wheel === 'zoom';
		if (wantsZoom && !event.shiftKey) {
			const isPinch = event.ctrlKey && Math.abs(event.deltaY) < 40;
			const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
			this.camera.zoomAt(point.x, point.y, Math.exp(-delta * (isPinch ? 0.012 : 0.0021)));
		} else {
			const horizontal = event.shiftKey && event.deltaX === 0;
			this.camera.panBy(
				-(horizontal ? event.deltaY : event.deltaX) * unit,
				-(horizontal ? 0 : event.deltaY) * unit,
			);
		}
		this.hideTip();
		this.wake();
	}

	// Hover and preview

	private setHovered(node: MapNode | null): void {
		if (node === this.hovered) return;
		if (this.hovered) this.hovered.hoverTarget = 0;
		this.hovered = node;
		this.hoverAge = 0;
		if (node) node.hoverTarget = 1;
		this.stage.toggleClass('is-over-node', node !== null);
		this.updateTrail();
		this.crossLinks = this.findCrossLinks(node);

		const { win } = this.contentEl;
		win.clearTimeout(this.focusTimer);
		if (node) this.focusTimer = win.setTimeout(() => this.updateFocus(), 110);
		else this.updateFocus();

		this.hideTip();
		if (node && node.kind !== 'more' && !this.gesture) {
			const hasBalloon = node.kind === 'note' && hasBalloons(this.host.settings);
			this.tipTimer = win.setTimeout(() => this.showNodeTip(node), hasBalloon ? BALLOON_DELAY : TIP_DELAY);
		}
		this.createAnchor(node);
		this.wake();
	}

	private updateTrail(): void {
		this.trail.clear();
		this.litLinks = new Set();
		if (!this.hovered) return;
		const { hovered } = this;
		if (hovered.parent) {
			this.litLinks = new Set(
				this.links.filter(({ from, to, leaving }) => !leaving && (hovered.contains(from) || hovered.contains(to))),
			);
		}
		for (let node: MapNode | null = this.hovered; node; node = node.parent) this.trail.add(node);
		const add = (node: MapNode) => {
			for (const child of node.children) {
				this.trail.add(child);
				add(child);
			}
		};
		add(this.hovered);
	}

	private updateFocus(): void {
		const { matches } = this;
		const { order } = this.model;
		if (matches) {
			const lit = new Set<MapNode>();
			for (const node of order) {
				if (node.kind === 'more' || !matches.has(node.path)) continue;
				for (let item: MapNode | null = node; item; item = item.parent) lit.add(item);
			}
			// Closed folders with a match inside stay lit as a clue.
			const folders = new Set<string>();
			for (const path of matches) {
				for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) folders.add(path.slice(0, i));
			}
			for (const node of order) {
				node.focusTarget = lit.has(node) || (node.isFolder && folders.has(node.path)) ? 1 : 0.16;
			}
		} else if (this.linkReading && this.linkSpotlight) {
			const { linkSpotlight: kind } = this;
			const { degree, folders } = this.linkReading;
			for (const node of order) {
				const holds = node.isFolder
					? (folders.get(node.path)?.[kind] ?? 0) > 0
					: node.kind !== 'more' && (kind === 'linked' ? degree.has(node.path) : node.unlinked);
				node.focusTarget = holds || node === this.model.root ? 1 : 0.12;
			}
		} else if (this.lens && this.spotlight) {
			const { groups, files, folders } = this.lens;
			const picked = groups.findIndex((group) => groupKey(group) === this.spotlight);
			for (const node of order) {
				const holds = node.isFolder ? (folders.get(node.path)?.[picked] ?? 0) > 0 : files.get(node.path) === picked;
				node.focusTarget = holds || node === this.model.root ? 1 : 0.12;
			}
		} else {
			const isDragging = this.gesture?.kind === 'node';
			const dim = this.host.settings.hoverFocus && this.hovered !== null && !isDragging;
			const linked = new Set(this.crossLinks.map((link) => link.to));
			for (const { from, to } of this.litLinks) linked.add(from).add(to);
			for (const node of order) {
				const isClose = this.trail.has(node) || linked.has(node);
				node.focusTarget = isClose ? 1 : (dim ? 0.3 : 1) * node.dim;
			}
		}
		this.wake();
	}

	private findCrossLinks(node: MapNode | null): { from: MapNode; to: MapNode }[] {
		const { showLinksOnHover, connections } = this.host.settings;
		// With every connection on the map there is nothing to add.
		if (!node || node.kind !== 'note' || !showLinksOnHover || connections) return [];
		const { resolvedLinks } = this.app.metadataCache;
		const links: { from: MapNode; to: MapNode }[] = [];
		for (const other of this.model.order) {
			if (other === node || other.kind === 'more' || other.isFolder) continue;
			if (resolvedLinks[node.path]?.[other.path] || resolvedLinks[other.path]?.[node.path]) {
				links.push({ from: node, to: other });
			}
		}
		return links;
	}

	private folderNote(folder: TFolder): TFile | null {
		return this.app.vault.getFileByPath(normalizePath(`${folder.path}/${folder.name}.md`));
	}

	private previewPath(node: MapNode): string | null {
		if (node.file instanceof TFile) return node.file.path;
		if (node.file instanceof TFolder && node.kind === 'folder' && !node.file.isRoot()) {
			return this.folderNote(node.file)?.path ?? null;
		}
		return null;
	}

	/**
	 * An invisible element over the node. Page preview needs a real element to know
	 * where the pointer is, when to wait for Ctrl and when to close.
	 */
	private createAnchor(node: MapNode | null): void {
		this.removeAnchor();
		if (!node || this.gesture) return;
		const linktext = this.previewPath(node);
		if (!linktext) return;
		const anchor = this.stage.createDiv({ cls: 'onix-anchor' });
		this.anchor = anchor;
		this.placeAnchor();
		anchor.dataset['path'] = linktext;
		anchor.addEventListener('mouseover', (event) => {
			if (!this.askedPreview) this.askPreview(event);
		});
	}

	private askPreview(event: MouseEvent): void {
		const { anchor } = this;
		if (!anchor) return;
		this.askedPreview = Keymap.isModifier(event, 'Mod');
		if (this.askedPreview) this.hideTip();
		this.app.workspace.trigger('hover-link', {
			event,
			source: HOVER_SOURCE,
			hoverParent: this,
			targetEl: anchor,
			linktext: anchor.dataset['path'] ?? '',
			sourcePath: '',
		});
	}

	private removeAnchor(): void {
		this.anchor?.remove();
		this.anchor = null;
		this.askedPreview = false;
	}

	private placeAnchor(): void {
		if (!this.anchor || !this.hovered) return;
		const node = this.hovered;
		const { zoom } = this.camera;
		const { x, y } = this.camera.toScreen(node.x, node.y);
		const halfW = Math.max(node.w * zoom, 14) / 2 + 3;
		const halfH = Math.max(node.h * zoom, 14) / 2 + 2;
		let [left, top, right, bottom] = [x - halfW, y - halfH, x + halfW, y + halfH];
		// The preview closes when the pointer leaves this element, and the balloon is part of the note.
		const balloon = node.balloon && this.renderer.balloonBox(this.scene(), node);
		if (balloon) {
			const from = this.camera.toScreen(balloon.x, balloon.y);
			left = Math.min(left, from.x);
			top = Math.min(top, from.y);
			right = Math.max(right, from.x + balloon.w * zoom);
			bottom = Math.max(bottom, from.y + balloon.h * zoom);
		}
		this.anchor.setCssStyles({
			left: `${left}px`,
			top: `${top}px`,
			width: `${right - left}px`,
			height: `${bottom - top}px`,
		});
	}

	private preview(node: MapNode): void {
		if (!isPagePreviewEnabled(this.app)) {
			new Notice(t('notice.no-preview'));
			return;
		}
		this.isKeyboardHover = true;
		this.setHovered(node);
		this.hideTip();
		this.createAnchor(node);
		const box = this.anchor?.getBoundingClientRect();
		if (!box) return;
		// Page preview treats this like hovering with Ctrl held.
		this.anchor?.dispatchEvent(
			new MouseEvent('mouseover', {
				bubbles: true,
				ctrlKey: !Platform.isMacOS,
				metaKey: Platform.isMacOS,
				clientX: box.left + box.width / 2,
				clientY: box.top + box.height / 2,
			}),
		);
	}

	private closeKeyboardPreview(): boolean {
		if (!this.isKeyboardHover) return false;
		this.isKeyboardHover = false;
		const wasOpen = this.hoverPopover !== null;
		closePopover(this.hoverPopover);
		this.setHovered(null);
		return wasOpen;
	}

	private showNodeTip(node: MapNode): void {
		const isShortened = node.label !== node.name;
		const saysLinks = node.unlinked || this.linkReading?.degree.has(node.path) === true;
		const isPlain = !node.isFolder && !isShortened && node.progress === null && !saysLinks;
		if (node !== this.hovered || this.popover) return;
		const rows = this.rowsToShow(node);
		const isNamed = isPlain && !usesOrbs(this.host.settings, this.layout);
		if (isNamed && !rows) return;
		const lines = isNamed ? [] : [node.name];
		const entry = node.isFolder ? this.host.index.get(node.path) : undefined;
		if (entry) {
			const details = [t('tip.notes', { count: entry.count })];
			if (entry.folderCount > 0) details.push(t('tip.folders', { count: entry.folderCount }));
			if (entry.modified > 0) details.push(t('tip.edited', { when: timeAgo(entry.modified) }));
			lines.push(details.join(' · '));
		}
		const tally = this.host.index.tally(node.path);
		if (tally) {
			const percent = Math.floor((tally.done / tally.total) * 100);
			const key = this.host.settings.progress === 'tasks' ? 'tip.tasks' : 'tip.ready';
			lines.push(t(key, { done: tally.done, total: tally.total, percent }));
		}
		if (this.linkReading) {
			const { degree, folders } = this.linkReading;
			const loose = node.isFolder ? (folders.get(node.path)?.unlinked ?? 0) : 0;
			if (loose > 0) lines.push(t('tip.unlinked', { count: loose }));
			else if (node.unlinked) lines.push(t('tip.no-links'));
			else if (degree.has(node.path)) lines.push(t('tip.links', { count: degree.get(node.path) ?? 0 }));
		}
		this.fillTip(lines, rows);
		this.placeNodeTip(node, rows !== null);
	}

	/** Properties for the balloon under the pointer, unless they can already be read on the map. */
	private rowsToShow(node: MapNode): PropertyRow[] | null {
		const { settings } = this.host;
		if (!(node.file instanceof TFile) || !hasBalloons(settings)) return null;
		return this.renderer.saysItAll(this.scene(), node) ? null : rowsOf(this.app, node.file, settings);
	}

	private fillTip(lines: string[], rows: PropertyRow[] | null = null): void {
		this.tip.empty();
		this.tip.removeClasses(['is-balloon', 'is-above']);
		lines.forEach((line, index) => this.tip.createDiv({ text: line, cls: index === 0 ? 'onix-tip-title' : '' }));
		if (rows) {
			this.tip.addClass('is-balloon');
			const list = this.tip.createDiv({ cls: 'onix-tip-rows' });
			list.toggleClass('is-long', rows.length > 3);
			for (const { name, value } of rows) {
				list.createDiv({ cls: 'onix-tip-name', text: name });
				list.createDiv({ cls: value ? 'onix-tip-value' : 'onix-tip-empty', text: value || t('balloon.empty') });
			}
			this.tip.show();
			// The tip cannot be scrolled, so a very long one says how much was left out.
			let hidden = 0;
			while (this.tip.offsetHeight > this.camera.height - 24 && list.childElementCount > 2) {
				if (hidden > 0) this.tip.lastElementChild?.remove();
				list.lastElementChild?.remove();
				list.lastElementChild?.remove();
				hidden++;
				this.tip.createDiv({ cls: 'onix-tip-empty', text: `+${hidden}` });
			}
		}
		this.tip.show();
	}

	/** Below the node, or above it when there is no room. A balloon cut short on the map is what gets completed. */
	private placeNodeTip(node: MapNode, isBalloon: boolean): void {
		const { offsetWidth, offsetHeight } = this.tip;
		const { width, height, insets } = this.camera;
		const cut = isBalloon && node.balloon ? this.renderer.balloonBox(this.scene(), node) : null;
		const box = cut ?? { x: node.x - node.w / 2, y: node.y - node.h / 2, w: node.w, h: node.h };
		const { x, y: above } = this.camera.toScreen(box.x + box.w / 2, box.y);
		const { y: below } = this.camera.toScreen(box.x, box.y + box.h);
		const gap = isBalloon ? 13 : 10;
		const floor = height - insets.bottom - offsetHeight - 8;
		const isAbove = below + gap > floor && above - gap - offsetHeight >= 8;
		const left = Math.max(8, Math.min(x - offsetWidth / 2, width - offsetWidth - 8));
		const top = isAbove ? above - gap - offsetHeight : Math.max(8, Math.min(below + gap, floor));
		this.tip.toggleClass('is-above', isAbove);
		this.tip.setCssProps({ '--onix-tail': `${Math.max(12, Math.min(x - left, offsetWidth - 12))}px` });
		this.tip.setCssStyles({ left: `${left}px`, top: `${top}px` });
	}

	private showTip(text: string, point: Point): void {
		this.fillTip([text]);
		const left = Math.max(8, Math.min(point.x + 14, this.camera.width - this.tip.offsetWidth - 8));
		const top = Math.min(point.y + 18, this.camera.height - this.tip.offsetHeight - 8);
		this.tip.setCssStyles({ left: `${left}px`, top: `${top}px` });
	}

	private hideTip(): void {
		this.contentEl.win.clearTimeout(this.tipTimer);
		this.tip.hide();
	}

	private clearTimers(): void {
		const { win } = this.contentEl;
		win.clearTimeout(this.tipTimer);
		win.clearTimeout(this.focusTimer);
		win.clearTimeout(this.pressTimer);
	}

	// Files

	private async openFile(file: TFile, modifier: ReturnType<typeof Keymap.isModEvent>): Promise<void> {
		const { workspace } = this.app;
		if (modifier) {
			await workspace.getLeaf(modifier).openFile(file);
			return;
		}
		const mode = this.host.settings.openMode;
		if (mode === 'same') {
			await (this.owner.leaf ?? workspace.getLeaf(false)).openFile(file);
			return;
		}
		let open: WorkspaceLeaf | null = null;
		workspace.iterateRootLeaves((leaf) => {
			if (leaf.getViewState().state?.['file'] === file.path) open ??= leaf;
		});
		if (open) {
			await workspace.revealLeaf(open);
			workspace.setActiveLeaf(open, { focus: true });
			return;
		}
		if (mode === 'tab') {
			await workspace.getLeaf('tab').openFile(file);
			return;
		}
		// Reuses the same side pane instead of splitting the screen again and again.
		let isAttached = false;
		workspace.iterateRootLeaves((leaf) => {
			if (leaf === this.splitLeaf) isAttached = true;
		});
		if (!this.splitLeaf || !isAttached) {
			this.splitLeaf = workspace.getLeaf('split', 'vertical');
		}
		await this.splitLeaf.openFile(file, { active: false });
	}

	private async moveFile(file: TAbstractFile, folder: TFolder, undoable = true): Promise<void> {
		const origin = file.parent;
		const target = normalizePath(folder.isRoot() ? file.name : `${folder.path}/${file.name}`);
		const name = displayName(file);
		if (this.app.vault.getAbstractFileByPath(target)) {
			new Notice(t('notice.move-failed', { name }));
			this.update();
			return;
		}
		try {
			await this.app.fileManager.renameFile(file, target);
		} catch {
			new Notice(t('notice.move-failed', { name }));
			this.update();
			return;
		}
		if (!undoable || !origin) return;
		const message = createFragment((fragment) => {
			fragment.createDiv({
				text: t('notice.moved', { name, folder: folder.isRoot() ? this.app.vault.getName() : folder.name }),
			});
			fragment
				.createEl('button', { cls: 'onix-undo', text: t('notice.undo') })
				.addEventListener('click', () => void this.moveFile(file, origin, false));
		});
		new Notice(message, 8000);
	}

	// Creating and renaming

	/** The node the keyboard acts on: whatever was pointed at last, with the mouse or with the arrows. */
	private get current(): MapNode | null {
		return this.isMouseLatest ? (this.hovered ?? this.selected) : (this.selected ?? this.hovered);
	}

	private select(node: MapNode | null): void {
		this.selected = node;
		this.isMouseLatest = false;
	}

	createChild(): void {
		const from = this.current ?? this.model.root;
		if (from) this.beginCreate(from, false);
	}

	createSibling(): void {
		const from = this.current ?? this.model.root;
		if (from) this.beginCreate(from, true);
	}

	renameCurrent(): void {
		if (this.current) this.beginRename(this.current);
	}

	/** Opens a place on the map for something new. Nothing is created until it gets a name. */
	private beginCreate(from: MapNode, isSibling: boolean, isFolder?: boolean): void {
		const canHold = from.isFolder || (from.file instanceof TFile && from.file.extension === 'md');
		const holder = (isSibling || !canHold ? from.parent : from) ?? from;
		const showsNotes = this.host.settings.showNotes;
		if (holder.isFolder) this.expanded.add(holder.path);
		this.draft = {
			parent: holder.path,
			after: holder === from ? null : from.path,
			isFolder: isFolder ?? (!showsNotes || (holder !== from && from.isFolder)),
			text: '',
		};
		this.setHovered(null);
		this.select(null);
		this.changed();
		this.update(holder.parent ? holder.id : undefined);

		const hint = holder.isFolder ? t('edit.hint') : t('edit.promote', { name: holder.name });
		this.editor.open({
			value: '',
			isFolder: this.draft.isFolder,
			hint: holder.isFolder && Platform.isMobile ? '' : hint,
			onInput: (value, asFolder) => {
				if (!this.draft) return;
				this.draft.isFolder = asFolder;
				this.draft.text = value;
				this.update();
			},
			submit: (name, asFolder) => this.commitDraft(name, asFolder),
			done: (next) => this.afterEdit(next),
			cancel: () => {
				this.draft = null;
				this.update();
				this.select(this.model.nodes.get(from.id) ?? null);
				this.stage.focus({ preventScroll: true });
			},
		});
		this.showEdited();
	}

	private beginRename(node: MapNode): void {
		const { file } = node;
		if (!file || node.kind === 'more' || (file instanceof TFolder && file.isRoot())) return;
		this.setHovered(null);
		this.select(node);
		this.editing = node.id;
		this.editor.open({
			value: file instanceof TFile ? file.basename : file.name,
			isFolder: null,
			hint: '',
			onInput: () => undefined,
			submit: (name) => this.commitRename(file, name),
			done: (next) => this.afterEdit(next),
			cancel: () => {
				this.editing = null;
				this.wake();
				this.stage.focus({ preventScroll: true });
			},
		});
		this.showEdited();
	}

	/** Brings the node being named to where it can be read. */
	private showEdited(): void {
		const node = this.model.nodes.get(this.editing ?? draftId(this.draft?.parent ?? ''));
		if (!node) return;
		this.isAutoFramed = false;
		if (this.camera.zoom < 0.7 || this.layout === 'organic') {
			this.tracking = { node, until: 0, zoom: Math.max(this.camera.zoom, 0.9) };
		} else {
			const bounds = boundsOf([node], this.layout);
			if (bounds) this.camera.reveal(bounds, 110);
		}
		this.placeEditor();
		this.wake();
	}

	private placeEditor(): void {
		if (!this.editor.isOpen) return;
		const node = this.model.nodes.get(this.editing ?? draftId(this.draft?.parent ?? ''));
		if (!node) {
			// Its folder closed or disappeared in the meantime.
			this.editor.cancel();
			return;
		}
		const { zoom } = this.camera;
		const dir = node.labelBelow ? 0 : node.dir;
		const { x, y } = this.camera.toScreen(
			node.x - (dir * node.w) / 2,
			node.labelBelow ? node.y + node.badge / 2 + 14 : node.y,
		);
		this.editor.place({ x, y, dir, minWidth: Math.max(node.w * zoom, 150), fontSize: Math.min(node.fontSize * zoom, 22) });
	}

	private async commitDraft(name: string, isFolder: boolean): Promise<string | null> {
		const { draft } = this;
		if (!draft) return null;
		const problem = nameProblem(name);
		if (problem) return problem;
		const { vault } = this.app;
		const holder = vault.getAbstractFileByPath(draft.parent);
		if (!holder) return t('edit.failed');
		// A note that receives something becomes a folder with the note inside.
		const folderPath = holder instanceof TFile ? holder.path.slice(0, -holder.extension.length - 1) : holder.path;
		const base = folderPath === '/' ? '' : `${folderPath}/`;
		const clean = isFolder ? name : name.replace(/\.md$/i, '');
		const path = normalizePath(`${base}${clean}${isFolder ? '' : '.md'}`);
		if (vault.getAbstractFileByPath(path)) return t('edit.exists');
		if (holder instanceof TFile && path === `${folderPath}/${holder.name}`) return t('edit.exists');
		try {
			if (holder instanceof TFile) await this.promote(holder, folderPath);
			if (isFolder) await vault.createFolder(path);
			else await vault.create(path, '');
		} catch {
			return t('edit.failed');
		}
		this.model.adoptDraft(draft.parent, path);
		this.draft = null;
		if (folderPath !== '/') this.expanded.add(folderPath);
		this.changed();
		this.host.reindex();
		this.select(this.model.nodes.get(path) ?? null);
		if (!this.selected) new Notice(t('notice.not-visible'));
		return null;
	}

	/** Turns "Plans.md" into the folder "Plans" with "Plans.md" inside. */
	private async promote(note: TFile, folderPath: string): Promise<void> {
		const { vault, fileManager } = this.app;
		const { pins } = this.host.settings;
		const target = `${folderPath}/${note.name}`;
		if (!vault.getFolderByPath(folderPath)) await vault.createFolder(folderPath);
		// The folder takes the place that was given to the note by hand.
		for (const mode of LAYOUT_MODES) {
			const pin = pins[mode][note.path];
			if (!pin) continue;
			delete pins[mode][note.path];
			pins[mode][folderPath] ??= pin;
		}
		if (vault.getAbstractFileByPath(target)) return;
		await fileManager.renameFile(note, target);
		new Notice(t('notice.promoted', { name: note.basename }));
	}

	private async commitRename(file: TAbstractFile, name: string): Promise<string | null> {
		const problem = nameProblem(name);
		if (problem) return problem;
		const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
		const path = normalizePath(`${folder}${name}${file instanceof TFile ? `.${file.extension}` : ''}`);
		const taken = this.app.vault.getAbstractFileByPath(path);
		if (taken && taken !== file) return t('edit.exists');
		try {
			await this.app.fileManager.renameFile(file, path);
		} catch {
			return t('edit.failed');
		}
		this.editing = null;
		this.host.reindex();
		this.select(this.model.nodes.get(path) ?? null);
		return null;
	}

	private afterEdit(next: NextStep): void {
		this.editing = null;
		this.wake();
		if (next === 'leave') return;
		this.stage.focus({ preventScroll: true });
		const node = this.selected;
		if (!node) return;
		if (next === 'child') {
			this.beginCreate(node, false);
			return;
		}
		if (next === 'open' && node.file instanceof TFile) {
			void this.openFile(node.file, false);
			return;
		}
		const bounds = boundsOf([node], this.layout);
		if (bounds && this.layout !== 'organic') this.camera.reveal(bounds, 90);
	}

	// Menu

	private onContextMenu(event: MouseEvent): void {
		event.preventDefault();
		// Android sends this in the middle of a long press, which opens the menu on its own.
		if ((event as PointerEvent).pointerType === 'touch') return;
		const node = this.hitTest(this.localPoint(event));
		if (node && node.kind !== 'more') this.openMenu(node, event);
	}

	private openMenu(node: MapNode, event: MouseEvent): void {
		const { file } = node;
		if (!file) return;
		const menu = new Menu();
		this.hideTip();

		if (file instanceof TFolder) {
			if (node !== this.model.root) {
				menu.addItem((item) =>
					item
						.setSection('open')
						.setTitle(t(node.expanded ? 'node.collapse' : 'node.expand'))
						.setIcon(node.expanded ? 'fold-vertical' : 'unfold-vertical')
						.setDisabled(!node.expandable)
						.onClick(() => this.toggle(node)),
				);
				menu.addItem((item) =>
					item
						.setSection('open')
						.setTitle(t('node.focus'))
						.setIcon('focus')
						.onClick(() => this.focusOn(node.path)),
				);
			}
			menu.addItem((item) =>
				item
					.setSection('open')
					.setTitle(t('node.expand-all'))
					.setIcon('network')
					.onClick(() => this.expandBranch(node)),
			);
			const note = file.isRoot() ? null : this.folderNote(file);
			if (note) {
				menu.addItem((item) =>
					item
						.setSection('open')
						.setTitle(t('node.folder-note'))
						.setIcon('file-text')
						.onClick(() => void this.openFile(note, false)),
				);
			}
			menu.addItem((item) =>
				item
					.setSection('action')
					.setTitle(t('node.new-note'))
					.setIcon('square-pen')
					.onClick(() => this.beginCreate(node, false, false)),
			);
			menu.addItem((item) =>
				item
					.setSection('action')
					.setTitle(t('node.new-folder'))
					.setIcon('folder-plus')
					.onClick(() => this.beginCreate(node, false, true)),
			);
		} else if (file instanceof TFile) {
			menu.addItem((item) =>
				item
					.setSection('open')
					.setTitle(t('node.open'))
					.setIcon('file-text')
					.onClick(() => void this.openFile(file, false)),
			);
			menu.addItem((item) =>
				item
					.setSection('open')
					.setTitle(t('node.open-split'))
					.setIcon('separator-vertical')
					.onClick(() => void this.openFile(file, 'split')),
			);
		}

		if (!(file instanceof TFolder && file.isRoot())) {
			menu.addItem((item) =>
				item
					.setSection('action')
					.setTitle(t('node.rename'))
					.setIcon('pencil')
					.onClick(() => this.beginRename(node)),
			);
		}
		menu.addItem((item) =>
			item
				.setSection('mind-map')
				.setTitle(t('node.color'))
				.setIcon('palette')
				.onClick(() => this.pickColor(node)),
		);
		if (node.pin) {
			menu.addItem((item) =>
				item
					.setSection('mind-map')
					.setTitle(t('node.reset-position'))
					.setIcon('undo-2')
					.onClick(() => {
						delete this.host.settings.pins[this.layout][node.path];
						this.host.saveSoon();
						this.update();
					}),
			);
		}
		if (node !== this.model.root) {
			menu.addItem((item) =>
				item
					.setSection('mind-map')
					.setTitle(t('node.hide'))
					.setIcon('eye-off')
					.onClick(() => this.hideNode(node)),
			);
			// Lets Obsidian and other plugins add their own actions, such as rename or change icon.
			this.app.workspace.trigger('file-menu', menu, file, 'mind-map-context-menu', this.owner.leaf ?? undefined);
		}
		menu.showAtMouseEvent(event);
	}

	private hideNode(node: MapNode): void {
		this.host.settings.exclude.push(createRule({ field: 'path', op: 'is', value: node.path }));
		this.host.applySettings('filters');
		new Notice(t('notice.hidden', { name: node.name }));
	}

	private pickColor(node: MapNode): void {
		const { settings } = this.host;
		const { x, y } = this.camera.toScreen(node.x - node.w / 2, node.y + node.h / 2);
		this.colors.open({
			x,
			y: y + 10,
			current: settings.nodeColors[node.path] ?? node.color,
			onPick: (color) => {
				if (color) settings.nodeColors[node.path] = color;
				else delete settings.nodeColors[node.path];
				this.host.applySettings('look');
			},
		});
	}

	// Keyboard

	/** Keys that Obsidian would take first. Returns whether the map used the key. */
	onShortcut(event: KeyboardEvent): boolean {
		if (!this.hasFocus || event.isComposing) return false;
		const isMod = Keymap.isModifier(event, 'Mod');
		const { current } = this;
		const canEdit = this.host.settings.editing && !this.owner.isEmbedded;
		if (event.key === 'Enter' && (isMod || !canEdit)) {
			if (current) this.activate(current);
			return current !== null;
		}
		if (isMod || !canEdit) return false;
		if (event.key === 'F2') this.renameCurrent();
		else if (event.key === 'Enter') this.createSibling();
		else if (event.key === 'Tab') this.createChild();
		else return false;
		this.closeKeyboardPreview();
		return true;
	}

	private activate(node: MapNode): void {
		if (node.kind === 'more') this.showMore(node);
		else if (node.isFolder) this.toggle(node);
		else if (node.file instanceof TFile) void this.openFile(node.file, false);
	}

	private onKeyDown(event: KeyboardEvent): void {
		if (event.target !== this.stage || event.defaultPrevented) return;
		if (Keymap.isModifier(event, 'Mod') || event.altKey) return;
		const { current } = this;
		const center = { x: this.camera.width / 2, y: this.camera.height / 2 };
		const closedPreview = this.closeKeyboardPreview();

		switch (event.key) {
			case 'ArrowUp':
			case 'ArrowDown':
			case 'ArrowLeft':
			case 'ArrowRight':
				this.moveSelection(event.key);
				break;
			case 'Enter':
			case 'Tab':
			case 'F2':
				if (!this.onShortcut(event)) return;
				break;
			case ' ':
				if (!closedPreview && current && current.kind !== 'more') this.preview(current);
				break;
			case 'f':
			case 'F':
				if (current?.isFolder) this.focusOn(current.path);
				break;
			case 'Backspace':
				if (this.rootPath !== '/') this.focusOn(this.app.vault.getFolderByPath(this.rootPath)?.parent?.path ?? '/');
				break;
			case '0':
			case 'Home':
				this.fit();
				break;
			case '+':
			case '=':
				this.camera.zoomAt(center.x, center.y, 1.25);
				break;
			case '-':
				this.camera.zoomAt(center.x, center.y, 0.8);
				break;
			case '/':
				this.openSearch();
				break;
			case 'Escape':
				if (this.gesture?.kind === 'node') this.cancelDrag();
				else if (!closedPreview && !this.colors.close() && !this.toolbar.closePanel()) this.selected = null;
				break;
			default:
				return;
		}
		event.preventDefault();
		event.stopPropagation();
		this.wake();
	}

	/** Picks the nearest node in the direction of the arrow, whatever the layout. */
	private moveSelection(key: string): void {
		const from = this.current ?? this.model.root;
		if (!from) return;
		const dirX = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
		const dirY = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
		// Going outward from a closed folder opens it, and the next press steps inside.
		const isBranching = this.layout === 'mindmap' || this.layout === 'tree';
		if (isBranching && dirX === from.dir && from.expandable && !from.expanded) {
			this.select(from);
			this.toggle(from);
			return;
		}
		let best: MapNode | null = null;
		let bestScore = Infinity;
		const start = restingPosition(from, this.layout);
		for (const node of this.model.order) {
			if (node === from) continue;
			const spot = restingPosition(node, this.layout);
			const dx = spot.x - start.x;
			const dy = spot.y - start.y;
			const forward = dx * dirX + dy * dirY;
			if (forward <= 2) continue;
			const sideways = Math.abs(dx * dirY) + Math.abs(dy * dirX);
			// Family first: arrows should follow the branch when they can.
			const isFamily = node.parent === from || from.parent === node || node.parent === from.parent;
			const score = (forward + sideways * 2.2) * (isFamily ? 0.45 : 1);
			if (score < bestScore) {
				bestScore = score;
				best = node;
			}
		}
		if (!best) return;
		this.select(best);
		const bounds = boundsOf([best], this.layout);
		if (bounds) this.camera.reveal(bounds, 90);
	}
}

/** Characters that some system refuses in file names, or that break links to the note. */
function nameProblem(name: string): string | null {
	if (/[\\/:*?"<>|#^[\]]/.test(name)) return t('edit.bad-characters');
	return name.startsWith('.') ? t('edit.dot') : null;
}
