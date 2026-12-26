import type { MapLink } from '../core/links';
import type { MapModel } from '../core/model';
import type { MapNode } from '../core/node';
import type { PropertyRow } from '../core/properties';
import { hasColumns, type LayoutMode, type OnixSettings } from '../settings/settings';
import type { Camera } from '../view/camera';
import { type Balloon, balloonFont, besidePlace, drawBalloon, floatingPlaces, layoutBalloon, type Place } from './balloons';
import { mix, type RGB, rgba, toHex, toRgb } from './color';
import { COVER_RATIO, type CoverStore } from './covers';
import type { IconStore } from './icons';
import { linkCurve, Outline } from './link-paths';
import { type Brush, paintFolder, paintMain, paintNote, paintOrb, paintStar, radiusFor, Sprites } from './paint';
import { RegionLayer } from './regions';
import {
	branchRoute,
	type Lane,
	lanesOf,
	noise,
	pointsOf,
	railOf,
	railRoute,
	railTop,
	roughen,
	type Route,
	trace,
	traceTapered,
} from './routes';
import { groundOf, linesOf, toneFor } from './skins';
import type { Theme } from './theme';

export interface Scene {
	model: MapModel;
	camera: Camera;
	theme: Theme;
	settings: OnixSettings;
	layout: LayoutMode;
	hovered: MapNode | null;
	/** Hovered node, its ancestors and its descendants. */
	trail: ReadonlySet<MapNode>;
	selected: MapNode | null;
	dropTarget: MapNode | null;
	activePath: string | null;
	/** Curves drawn while hovering, for notes linked to each other. */
	crossLinks: { from: MapNode; to: MapNode }[];
	/** Every link between notes, while the map shows them. */
	links: MapLink[];
	/** The ones that touch the node under the pointer. */
	litLinks: ReadonlySet<MapLink>;
	/** The node a light is running to, and for how many seconds. */
	spark: { to: MapNode; age: number } | null;
	/** Line the dragged node sticks to, in world units. */
	guide: { x: number; from: number; to: number } | null;
	/** A picture to keep: whatever would ease or wait its turn on screen is already in place. */
	isStill: boolean;
	/** Label of the "more" node. */
	moreLabel: (count: number) => string;
	/** Label of a property without a value. */
	emptyLabel: string;
}

const PAD_X = 11;
const BADGE_GAP = 7;
const CHIP_GAP = 5;
/** Main branches never get smaller than this on screen, so the map stays readable from afar. */
const LANDMARK_SIZE = 11.5;
const LANDMARK_HEIGHT = 18;
/** Ring of progress and strip of lens colors, both drawn outside the box. */
const RING_GAP = 3.4;
const RING_WIDTH = 2.6;
const STRIP = 3;
/** Curves drawn in one go. Longer runs are slower than the same curves split up. */
const LINK_RUN = 120;
/** From this many lines on, a note is an index of others, and its lines step back. */
const HUB = 14;
/** From this many lines on, the ones that only cross the screen are left out. */
const PACKED = 2000;
/** Share of the way that the tail of the light stays behind, how many times it runs, and pieces of its tail. */
const SPARK_TAIL = 0.3;
const SPARK_RUNS = 3;
const SPARK_STEPS = 22;
/** Lines a floating name may move to dodge a more important one, by preference. */
const NUDGES = [0, -0.6, 0.6, -1.1, 1.1];

/** Size of the text of a balloon that floats, against its usual size, and the least it can be read at, in pixels. */
const FLOAT_SCALE = [0.8, 1] as const;
const READABLE = 8;
/** Pixels between two looks at a note after which it counts as moving, and its balloon waits. */
const RUSH = 8;

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export function usesOrbs(settings: OnixSettings, layout: LayoutMode): boolean {
	if (settings.nodeStyle !== 'auto') return settings.nodeStyle === 'orb';
	return layout === 'radial' || layout === 'organic';
}

export class Renderer {
	private widths = new Map<string, number>();
	private frame = 0;
	private readonly sprites = new Sprites();
	private readonly regions = new RegionLayer();
	/** Colors of the folders as seen through the skin, and the theme they belong to. */
	private readonly tones = new Map<string, RGB>();
	private tonesOf: Theme | null = null;
	private balloons = new WeakMap<PropertyRow[], Balloon>();
	private balloonStamp = '';
	/** Where each note with a floating balloon was the last time spots were chosen. */
	private lastSeen = new WeakMap<MapNode, { x: number; y: number }>();
	/** Spots are chosen every few frames, so the last movement still has to be looked at. */
	private isPlacing = false;
	/** Whether the light on the lines is still running. */
	isSparking = false;

	constructor(
		private readonly ctx: CanvasRenderingContext2D,
		private readonly icons: IconStore,
		private readonly covers: CoverStore,
	) {}

	/** Text metrics depend on the font, so they are dropped when the theme changes. */
	resetMetrics(): void {
		this.widths.clear();
		this.balloonStamp = '';
	}

	measure(node: MapNode, scene: Pick<Scene, 'settings' | 'layout' | 'theme' | 'moreLabel' | 'emptyLabel'>): void {
		const { settings, layout, theme } = scene;
		const { growth } = node;
		const nodeSize = settings.nodeSize * growth;
		const textSize = settings.textSize * (1 + (growth - 1) * 0.75);
		const byDepth = node.depth === 0 ? 19 : node.depth === 1 ? 15 : node.isFolder ? 13.5 : 13;
		node.fontSize = byDepth * textSize;
		node.labelBelow = usesOrbs(settings, layout);

		node.halo = node.kind === 'draft' ? 2 : (node.progress === null ? 0 : 5) + (node.mix ? STRIP + 2 : 0);

		const name = node.kind === 'more' ? scene.moreLabel(node.count) : node.name;
		const limit = settings.maxLabel * (node.depth < 2 ? 1.2 : 1);
		node.label = this.fit(name, this.fontOf(node, theme), limit);
		node.textWidth = this.widthOf(node.label, this.fontOf(node, theme));
		// Whoever holds something, such as a new note being named, needs that side free.
		node.balloon = node.rows && node.children.length === 0 ? this.balloonOf(node.rows, scene) : null;
		node.balloonFloats = node.labelBelow || !hasColumns(layout);

		if (node.labelBelow) {
			const bulk = node.isFolder ? Math.min(Math.sqrt(node.count) * 1.5, 26) : 0;
			const small = node.cover ? 42 : node.icon ? 18 : 11;
			const base = node.depth === 0 ? 46 : node.depth === 1 && node.isFolder ? 32 : node.isFolder ? 24 : small;
			node.badge = (base + bulk) * nodeSize;
			node.w = node.h = node.badge;
			return;
		}
		const iconSize = node.cover ? 34 : node.depth === 0 ? 24 : node.depth === 1 ? 19 : 16;
		node.badge = (node.icon || node.cover ? iconSize : node.kind === 'more' ? 0 : 7) * nodeSize;
		const gap = node.badge > 0 ? BADGE_GAP : 0;
		const padX = (node.depth === 0 ? 20 : node.depth === 1 ? 14 : node.isFolder ? PAD_X : 7) * nodeSize;
		const padY = (node.depth === 0 ? 13 : node.depth === 1 ? 8.5 : node.isFolder ? 5.5 : 3) * nodeSize;
		node.w = padX * 2 + node.badge + gap + node.textWidth;
		if (node.kind === 'draft') node.w = Math.max(node.w + 60, 190);
		node.h = Math.max(node.cover ? node.badge * COVER_RATIO : node.badge, node.fontSize * 1.35) + padY * 2;
		if (node.balloon && !node.balloonFloats) node.halo = Math.max(node.halo, (node.balloon.h - node.h) / 2);
	}

	private balloonOf(
		rows: PropertyRow[],
		{ settings, theme, emptyLabel }: Pick<Scene, 'settings' | 'theme' | 'emptyLabel'>,
	): Balloon {
		const stamp = `${theme.font}|${settings.textSize}|${settings.balloonAll}`;
		if (stamp !== this.balloonStamp) this.balloons = new WeakMap();
		this.balloonStamp = stamp;
		let balloon = this.balloons.get(rows);
		if (!balloon) {
			// Pieces of sentences are measured once, so they stay out of the list of known widths.
			this.ctx.font = balloonFont(settings.textSize, theme.font);
			balloon = layoutBalloon(rows, {
				textSize: settings.textSize,
				isAll: settings.balloonAll,
				empty: emptyLabel,
				widthOf: (text) => this.ctx.measureText(text).width,
			});
			this.balloons.set(rows, balloon);
		}
		return balloon;
	}

	/** Room taken beside a node: the count of a closed folder, or the balloon of a note. */
	sideWidth(node: MapNode, settings: OnixSettings): number {
		return node.reach || this.chipWidth(node, settings);
	}

	/** Width of the count shown next to a closed folder, including its gap. */
	private chipWidth(node: MapNode, settings: OnixSettings): number {
		if (!settings.showCounts || !node.isFolder || node.expanded || !node.expandable || node.labelBelow) return 0;
		if (node.count === 0) return 0;
		return CHIP_GAP + String(node.count).length * 6.4 + 13;
	}

	draw(scene: Scene, ratio: number): void {
		const { ctx } = this;
		const { camera, model, settings } = scene;
		const { zoom, width, height } = camera;
		this.frame++;

		// Cleared in device pixels: with fractional scaling the last row would never be fully erased.
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		const all = [...model.dying, ...model.order];
		for (const node of all) this.easeColor(node, scene);
		this.drawBackdrop(scene);
		if (settings.regions) {
			this.regions.draw(ctx, {
				nodes: all,
				theme: scene.theme,
				isStacked: hasColumns(scene.layout),
				isFree: settings.align === 'free',
				spacing: settings.spacing,
				strength: settings.skin === 'paper' ? 0.24 : scene.theme.dark ? 0.15 : 0.17,
				camera,
				outside: (node) => this.sideWidth(node, settings),
			});
		}

		ctx.setTransform(
			zoom * ratio,
			0,
			0,
			zoom * ratio,
			(width / 2 - camera.x * zoom) * ratio,
			(height / 2 - camera.y * zoom) * ratio,
		);

		const from = camera.toWorld(0, 0);
		const to = camera.toWorld(width, height);
		const margin = 220;
		const isVisible = (node: MapNode) =>
			node.x + node.w / 2 + node.reach > from.x - margin &&
			node.x - node.w / 2 - node.reach < to.x + margin &&
			node.y + node.h / 2 + node.halo > from.y - margin &&
			node.y - node.h / 2 - node.halo < to.y + margin;

		const lanes = model.root && hasColumns(scene.layout) && linesOf(settings) === 'metro' ? lanesOf(model.root) : null;
		const lit: [MapNode, MapNode][] = [];
		ctx.lineCap = 'round';
		for (const node of all) {
			const parent = node.dying ? node.exitTo : node.parent;
			if (!parent || node.delay > 0) continue;
			if (node.column > 0 && !node.pin && !node.dying) continue;
			if (!this.linkVisible(node, parent, from, to)) continue;
			if (scene.hovered && scene.trail.has(node) && scene.trail.has(parent)) lit.push([node, parent]);
			else this.drawLink(scene, node, parent, lanes?.get(node) ?? null, false);
		}
		// On top, because siblings may share part of the way.
		for (const [node, parent] of lit) this.drawLink(scene, node, parent, lanes?.get(node) ?? null, true);
		for (const node of model.order) if (node.grids.length > 0) this.drawRails(scene, node, from.y, to.y);
		if (scene.links.length > 0) this.drawLinks(scene, from, to);
		for (const link of scene.crossLinks) this.drawCrossLink(scene, link.from, link.to);
		if (scene.guide) this.drawGuide(scene, scene.guide);
		this.isSparking = false;
		if (scene.spark) this.drawSpark(scene, scene.spark, lanes);

		const visible = all.filter((node) => node.delay <= 0 && isVisible(node));
		this.placeBalloons(scene, visible);
		const top = scene.hovered;
		for (const node of visible) if (node !== top) this.drawNode(scene, node);
		if (top && visible.includes(top)) this.drawNode(scene, top);

		const isOrbs = usesOrbs(settings, scene.layout);
		const landmarks = isOrbs ? [] : visible.filter((node) => this.isLandmark(node, camera));
		const floating = new Set(landmarks);
		for (const node of all) {
			if (floating.has(node)) continue;
			node.labelShift = node.labelShiftTarget = 0;
			if (!isOrbs) node.labelVisible = true;
		}
		if (isOrbs) {
			if (this.frame % 5 === 0) this.declutter(scene, visible);
			for (const node of visible) this.drawOrbLabel(scene, node);
			return;
		}
		this.placeLandmarks(scene, landmarks);
		this.drawLandmarks(scene, landmarks);
	}

	private drawBackdrop(scene: Scene): void {
		const { settings, camera, theme } = scene;
		const { ctx } = this;
		const { width, height } = camera;
		const ground = groundOf(settings);
		if (theme.hasGround) {
			ctx.fillStyle = toHex(theme.background);
			ctx.fillRect(0, 0, width, height);
		}
		if (ground === 'none') return;
		if (ground === 'haze') {
			this.drawHaze(scene);
			return;
		}
		if (ground === 'sky') {
			this.drawSky(scene);
			return;
		}
		// The pattern doubles its step when zooming out, so it never turns into noise.
		let step = 32 * camera.zoom;
		while (step < 22) step *= 2;
		while (step > 60) step /= 2;
		const start = (center: number, size: number, every: number) =>
			(((size / 2 - center * camera.zoom) % every) + every) % every;
		if (ground === 'dots') {
			const startY = start(camera.y, height, step);
			ctx.fillStyle = rgba(theme.text, theme.dark ? 0.1 : 0.13);
			for (let x = start(camera.x, width, step); x < width; x += step) {
				for (let y = startY; y < height; y += step) ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
			}
			return;
		}
		const strength = theme.dark ? 0.045 : 0.06;
		this.drawGrid(scene, step, start, rgba(theme.text, strength));
		// The paper of technical drawings has a stronger line every few squares.
		if (ground === 'plan') this.drawGrid(scene, step * 4, start, rgba(theme.text, strength * 2.2));
	}

	private drawGrid(
		{ camera }: Scene,
		step: number,
		start: (center: number, size: number, every: number) => number,
		color: string,
	): void {
		const { ctx } = this;
		const { width, height } = camera;
		ctx.strokeStyle = color;
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let x = start(camera.x, width, step); x < width; x += step) {
			ctx.moveTo(x, 0);
			ctx.lineTo(x, height);
		}
		for (let y = start(camera.y, height, step); y < height; y += step) {
			ctx.moveTo(0, y);
			ctx.lineTo(width, y);
		}
		ctx.stroke();
	}

	/** Blurred spots of color, so there is something to see through the glass. */
	private drawHaze({ camera, theme }: Scene): void {
		const { ctx } = this;
		const { width, height } = camera;
		const reach = Math.max(width, height) * 0.6;
		const spots: [number, number, RGB][] = [
			[0.12, 0.1, theme.accent],
			[0.92, 0.28, [38, 166, 190]],
			[0.45, 1.05, [222, 92, 158]],
		];
		for (const [x, y, color] of spots) {
			const light = ctx.createRadialGradient(width * x, height * y, 0, width * x, height * y, reach);
			light.addColorStop(0, rgba(color, theme.dark ? 0.2 : 0.17));
			light.addColorStop(1, rgba(color, 0));
			ctx.fillStyle = light;
			ctx.fillRect(0, 0, width, height);
		}
	}

	/** Stars too far away to move with the map. */
	private drawSky({ camera, theme }: Scene): void {
		const { ctx } = this;
		const cell = 74;
		ctx.fillStyle = toHex(theme.text);
		for (let column = 0; column * cell < camera.width; column++) {
			for (let row = 0; row * cell < camera.height; row++) {
				const seed = column * 57.3 + row * 131.9;
				const size = 0.5 + noise(seed + 2) * 1.1;
				ctx.globalAlpha = 0.12 + noise(seed + 3) * 0.4;
				ctx.beginPath();
				ctx.arc((column + noise(seed)) * cell, (row + noise(seed + 1)) * cell, size, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		ctx.globalAlpha = 1;
	}

	/** Color of a node, adjusted to be seen over the background of the skin. */
	private toneOf(color: string, { settings, theme }: Pick<Scene, 'settings' | 'theme'>): RGB {
		if (this.tonesOf !== theme) {
			this.tones.clear();
			this.tonesOf = theme;
		}
		let tone = this.tones.get(color);
		if (!tone) {
			tone = toneFor(toRgb(color), settings.skin, theme);
			this.tones.set(color, tone);
		}
		return tone;
	}

	private easeColor(node: MapNode, scene: Scene): void {
		const ready = node.progress ?? 0;
		node.ring = Math.abs(ready - node.ring) < 0.004 ? ready : node.ring + (ready - node.ring) * 0.12;
		const target = this.toneOf(node.color, scene);
		if (!node.rgb) {
			node.rgb = target;
			return;
		}
		if (node.rgb === target) return;
		const next = mix(node.rgb, target, 0.16);
		const close = Math.abs(next[0] - target[0]) + Math.abs(next[1] - target[1]) + Math.abs(next[2] - target[2]);
		node.rgb = close < 2 ? target : next;
	}

	/** Whether a color, a ring or a name is still easing, so the view keeps drawing. */
	isEasing(scene: Scene): boolean {
		const { model, links } = scene;
		if (this.isPlacing || links.some((link) => link.shown !== (link.leaving ? 0 : 1))) return true;
		return model.order.some(
			(node) =>
				(node.rgb !== null && node.rgb !== this.toneOf(node.color, scene)) ||
				node.ring !== (node.progress ?? 0) ||
				node.labelShift !== node.labelShiftTarget ||
				node.labelAlpha !== (node.labelVisible ? 1 : 0) ||
				node.balloonAlpha !== node.balloonTarget,
		);
	}

	private linkVisible(
		node: MapNode,
		parent: MapNode,
		from: { x: number; y: number },
		to: { x: number; y: number },
	): boolean {
		return (
			Math.max(node.x + node.w, parent.x + parent.w) > from.x &&
			Math.min(node.x - node.w, parent.x - parent.w) < to.x &&
			Math.max(node.y, parent.y) > from.y - 40 &&
			Math.min(node.y, parent.y) < to.y + 40
		);
	}

	private drawLink(scene: Scene, node: MapNode, parent: MapNode, lane: Lane | null, isLit: boolean): void {
		const { ctx } = this;
		const { settings, camera, theme, layout, model } = scene;
		const { skin } = settings;
		const base = node.depth === 1 ? 3.6 : node.depth === 2 ? 2.4 : node.isFolder ? 1.8 : 1.3;
		const isThin = skin === 'blueprint' || skin === 'stars';
		const wanted = base * settings.linkWidth * (isLit ? 1.35 : 1) * (isThin ? 0.62 : 1);
		const width = Math.max(wanted, 0.7 / camera.zoom);
		const alpha = (isLit ? 0.95 : theme.dark ? 0.5 : 0.58) * Math.min(node.focus, 1) * Math.min(node.scale, 1);
		if (alpha < 0.01) return;

		const style = linesOf(settings);
		const route = branchRoute(parent, node, layout, style, model.root, lane);
		const color = this.inkOf(scene, node.rgb ?? theme.muted);
		// Lines that share a trunk are opaque, or they would add up where they overlap.
		const isShared = style === 'metro' && node.scale > 0.95;
		const paint = isShared ? toHex(mix(theme.background, color, alpha)) : rgba(color, alpha);
		ctx.lineJoin = 'round';
		if (style === 'branch' && node.kind !== 'more' && wanted * camera.zoom > 0.6) {
			const root = parent.depth === 0 ? 11 : parent.depth === 1 ? 6 : 3.6;
			ctx.fillStyle = paint;
			ctx.beginPath();
			traceTapered(ctx, route, Math.min(root * settings.linkWidth, parent.h * 0.6), width * 0.62);
			ctx.fill();
			return;
		}
		if (skin === 'neon' && camera.zoom > 0.25) {
			ctx.strokeStyle = rgba(color, alpha * 0.2);
			ctx.lineWidth = width * 3.4;
			ctx.beginPath();
			trace(ctx, route);
			ctx.stroke();
		}
		ctx.strokeStyle = paint;
		ctx.lineWidth = width;
		ctx.setLineDash(node.kind === 'more' ? [4, 5] : skin === 'blueprint' && !node.isFolder && !isLit ? [6, 4] : []);
		ctx.beginPath();
		if (skin === 'paper' && camera.zoom > 0.35) {
			// Two strokes that never quite meet, as when drawing by hand.
			ctx.lineWidth = width * 0.75;
			trace(ctx, roughen(route, node.phase, 7));
			trace(ctx, roughen(route, node.phase + 3, 5));
		} else {
			trace(ctx, route);
		}
		ctx.stroke();
		ctx.setLineDash([]);
	}

	/** Color of lines, as the pen of each skin draws it. */
	private inkOf({ settings, theme }: Scene, color: RGB): RGB {
		if (settings.skin === 'paper') return mix(theme.text, color, 0.7);
		if (settings.skin === 'neon') return mix(color, [255, 255, 255], 0.12);
		return color;
	}

	/** The line to a node, wherever it is. */
	private routeTo(scene: Scene, node: MapNode, lanes: Map<MapNode, Lane> | null): Route | null {
		const { parent } = node;
		if (!parent) return null;
		if (node.column > 0 && !node.pin) {
			const grid = parent.grids.find((columns) => columns.some((column) => column.includes(node)));
			const columns = grid?.map(standing) ?? [];
			const inner = columns[0]?.[0] ?? grid?.[0]?.[0];
			const first = columns.find((column) => column.includes(node))?.[0];
			return inner && first ? railRoute(parent, node, inner, first) : null;
		}
		return branchRoute(parent, node, scene.layout, linesOf(scene.settings), scene.model.root, lanes?.get(node) ?? null);
	}

	/** A light that runs from the center of the map to the node under the pointer. */
	private drawSpark(scene: Scene, { to, age }: { to: MapNode; age: number }, lanes: Map<MapNode, Lane> | null): void {
		const chain: MapNode[] = [];
		for (let node: MapNode = to; node.parent; node = node.parent) {
			if (node.delay > 0 || node.scale < 0.5) return;
			chain.unshift(node);
		}
		const points: number[] = [];
		for (const node of chain) {
			const route = this.routeTo(scene, node, lanes);
			if (route) points.push(...pointsOf(route, 10));
		}
		const reached = [0];
		for (let i = 2; i < points.length; i += 2) {
			const step = Math.hypot((points[i] ?? 0) - (points[i - 2] ?? 0), (points[i + 1] ?? 0) - (points[i - 1] ?? 0));
			reached.push((reached[reached.length - 1] ?? 0) + step);
		}
		const total = reached[reached.length - 1] ?? 0;
		if (total < 1) return;

		const duration = clamp(total / 1000, 0.5, 1.25);
		const period = duration * (1 + SPARK_TAIL) + 0.55;
		if (age > period * SPARK_RUNS) return;
		this.isSparking = true;

		const { ctx } = this;
		const { theme, camera } = scene;
		const color = to.rgb ?? theme.muted;
		const light = theme.dark ? mix(color, [255, 255, 255], 0.7) : mix(color, theme.text, 0.2);
		const moment = (age % period) / duration;
		const size = Math.max(1, 0.75 / camera.zoom);
		const head = total * ease(moment);
		const tail = total * ease(moment - SPARK_TAIL);
		let cursor = 0;
		const at = (distance: number): [number, number] => {
			while (cursor < reached.length - 2 && (reached[cursor + 1] ?? 0) < distance) cursor++;
			const from = reached[cursor] ?? 0;
			const share = clamp01((distance - from) / ((reached[cursor + 1] ?? 0) - from || 1));
			const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = points.slice(cursor * 2, cursor * 2 + 4);
			return [x0 + (x1 - x0) * share, y0 + (y1 - y0) * share];
		};
		if (head - tail > 0.5) {
			let [x, y] = at(tail);
			for (let i = 1; i <= SPARK_STEPS; i++) {
				const strength = i / SPARK_STEPS;
				ctx.strokeStyle = rgba(light, strength * strength);
				ctx.lineWidth = (1.2 + strength * 2.6) * size;
				ctx.beginPath();
				ctx.moveTo(x, y);
				[x, y] = at(tail + (head - tail) * strength);
				ctx.lineTo(x, y);
				ctx.stroke();
			}
			if (moment < 1) {
				const reach = 15 * size;
				ctx.drawImage(this.sprites.glow(color), x - reach, y - reach, reach * 2, reach * 2);
			}
		}
		// It ends as a glow around the node.
		const landed = (moment - 1) * duration;
		if (landed > 0 && landed < 0.5) {
			const reach = 24;
			ctx.globalAlpha = (1 - landed / 0.5) * (theme.dark ? 0.9 : 0.6);
			ctx.drawImage(
				this.sprites.glow(color),
				to.x - to.w * 0.62 - reach,
				to.y - to.h / 2 - reach,
				to.w * 1.24 + reach * 2,
				to.h + reach * 2,
			);
			ctx.globalAlpha = 1;
		}
	}

	/**
	 * Lines to the outer columns of a big folder. They run above the first column and go down
	 * beside each one, because straight links would cut through the names in between.
	 */
	private drawRails(scene: Scene, parent: MapNode, top: number, bottom: number): void {
		const { ctx } = this;
		const { settings, camera, theme, trail } = scene;
		const color = this.inkOf(scene, parent.parent ? (parent.rgb ?? theme.muted) : theme.muted);
		const width = Math.max(1.3 * settings.linkWidth, 0.7 / camera.zoom);
		const strength = theme.dark ? 0.5 : 0.58;

		for (const grid of parent.grids) {
			const columns = grid.map(standing);
			const inner = columns[0]?.[0] ?? grid[0]?.[0];
			if (!inner) continue;
			let from: number | null = null;
			for (const column of columns.slice(1)) {
				const first = column[0];
				if (!first) continue;
				const { dir } = first;
				const lane = railTop(first);
				const rail = railOf(first);

				/** From the folder, over the first column, to the top of this one. */
				const enter = (start: number | null) => {
					if (start === null) {
						const startX = parent.x + (dir * parent.w * parent.scale) / 2;
						const entry = railOf(inner);
						const reach = Math.max(Math.abs(entry - startX) * 0.5, 18);
						ctx.moveTo(startX, parent.y);
						ctx.bezierCurveTo(startX + dir * reach, parent.y, entry - dir * reach, lane, entry, lane);
					} else {
						ctx.moveTo(start, lane);
					}
					ctx.lineTo(rail - dir * 9, lane);
					ctx.quadraticCurveTo(rail, lane, rail, lane + 9);
				};
				const turn = (note: MapNode) => {
					const x = railOf(note);
					ctx.lineTo(x, note.y - 7);
					ctx.quadraticCurveTo(x, note.y, x + dir * 7, note.y);
					ctx.lineTo(note.x - dir * (note.w / 2) * note.scale, note.y);
				};

				ctx.lineWidth = width;
				ctx.strokeStyle = rgba(color, strength * Math.max(first.focus, 0.3) * clamp01(first.scale));
				ctx.beginPath();
				enter(from);
				for (const note of column) ctx.lineTo(railOf(note), note.y - 7);
				ctx.stroke();
				from = rail - dir * 9;

				for (const note of column) {
					if (note.y < top - 30 || note.y > bottom + 30) continue;
					ctx.strokeStyle = rgba(note.rgb ?? color, strength * note.focus * clamp01(note.scale));
					ctx.beginPath();
					ctx.moveTo(railOf(note), note.y - 7);
					turn(note);
					ctx.stroke();
				}

				const lit = column.findIndex((note) => note === scene.hovered);
				const target = column[lit];
				if (!target || !trail.has(parent)) continue;
				ctx.lineWidth = width * 1.35;
				ctx.strokeStyle = rgba(target.rgb ?? color, 0.95);
				ctx.beginPath();
				trace(ctx, railRoute(parent, target, inner, first));
				ctx.stroke();
			}
		}
	}

	/** Links between notes. Lines that look the same are drawn together, which is what keeps thousands of them fast. */
	private drawLinks(scene: Scene, from: { x: number; y: number }, to: { x: number; y: number }): void {
		const { ctx } = this;
		const { links, litLinks, theme, camera, settings, layout, model } = scene;
		for (const link of links) {
			const target = link.leaving ? 0 : 1;
			const next = link.shown + (target - link.shown) * 0.13;
			link.shown = Math.abs(target - next) < 0.01 ? target : next;
		}
		// The more lines there are, the lighter each one gets.
		const strength = clamp(0.76 - Math.log10(Math.max(links.length, 1)) * 0.14, 0.18, 0.6) * (theme.dark ? 1 : 0.75);
		// Under the pointer only its own lines matter, even between nodes that stay lit.
		const rest = scene.hovered?.parent && settings.hoverFocus ? 1 - scene.hovered.hover * 0.7 : 1;
		const reach = (node: MapNode) => (node.w / 2) * Math.max(node.scale, 0) + this.sideWidth(node, settings);
		const outline = layout === 'mindmap' || layout === 'tree' ? new Outline(model.order, reach) : null;

		const isOn = (node: MapNode) => node.x > from.x && node.x < to.x && node.y > from.y && node.y < to.y;

		const runs = new Map<number, MapLink[]>();
		for (const link of links) {
			const { from: a, to: b, count, crowd, shown } = link;
			if (a.delay > 0 || b.delay > 0) continue;
			const isLit = litLinks.has(link);
			// Too short to be seen at this zoom.
			if (!isLit && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 3 / camera.zoom) continue;
			if (!isLit && links.length > PACKED && !isOn(a) && !isOn(b)) continue;
			const fade = shown * Math.min(a.focus, b.focus) * clamp01(Math.min(a.scale, b.scale));
			const alpha = isLit ? 0.9 * shown : strength * rest * fade * (crowd > HUB ? Math.max(Math.sqrt(HUB / crowd), 0.3) : 1);
			const level = Math.round(alpha * 20);
			if (level === 0) continue;
			const size = Math.min(Math.round(Math.log2(count)), 5);
			const key = (isLit ? 1000 : 0) + level * 10 + size;
			const run = runs.get(key);
			if (run) run.push(link);
			else runs.set(key, [link]);
		}

		// Neutral, because color belongs to the folders.
		const plain = mix(theme.text, theme.muted, 0.3);
		const lit = mix(theme.accent, theme.text, 0.25);
		ctx.setLineDash([]);
		for (const [key, run] of [...runs].sort((a, b) => a[0] - b[0])) {
			const isLit = key >= 1000;
			const level = Math.floor((key % 1000) / 10);
			ctx.strokeStyle = rgba(isLit ? lit : plain, level / 20);
			ctx.lineWidth = ((isLit ? 1.5 : 0.9) + (key % 10) * 0.32) * settings.linkWidth * Math.max(1, 0.85 / camera.zoom);
			let pending = 0;
			ctx.beginPath();
			for (const link of run) {
				const curve = linkCurve(link.from, link.to, layout, model.root, reach, outline);
				const { x1, y1, ax, ay, bx, by, x2, y2, from: start = x1, to: end = x2 } = curve;
				if (Math.max(start, x1, ax, bx, x2, end) < from.x || Math.min(start, x1, ax, bx, x2, end) > to.x) continue;
				if (Math.max(y1, ay, by, y2) < from.y || Math.min(y1, ay, by, y2) > to.y) continue;
				ctx.moveTo(start, y1);
				if (start !== x1) ctx.lineTo(x1, y1);
				ctx.bezierCurveTo(ax, ay, bx, by, x2, y2);
				if (end !== x2) ctx.lineTo(end, y2);
				if (++pending < LINK_RUN) continue;
				ctx.stroke();
				ctx.beginPath();
				pending = 0;
			}
			ctx.stroke();
		}
	}

	private drawCrossLink(scene: Scene, from: MapNode, to: MapNode): void {
		const { ctx } = this;
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		ctx.strokeStyle = rgba(scene.theme.accent, 0.75);
		ctx.lineWidth = Math.max(1.4, 1 / scene.camera.zoom);
		ctx.setLineDash([2, 6]);
		ctx.beginPath();
		ctx.moveTo(from.x, from.y);
		ctx.quadraticCurveTo((from.x + to.x) / 2 - dy * 0.18, (from.y + to.y) / 2 + dx * 0.18, to.x, to.y);
		ctx.stroke();
		ctx.setLineDash([]);
	}

	private drawGuide({ theme, camera }: Scene, { x, from, to }: { x: number; from: number; to: number }): void {
		const { ctx } = this;
		ctx.strokeStyle = rgba(theme.accent, 0.85);
		ctx.lineWidth = 1.5 / camera.zoom;
		ctx.setLineDash([6 / camera.zoom, 5 / camera.zoom]);
		ctx.beginPath();
		ctx.moveTo(x, from);
		ctx.lineTo(x, to);
		ctx.stroke();
		ctx.setLineDash([]);
	}

	private drawNode(scene: Scene, node: MapNode): void {
		const { ctx } = this;
		const scale = Math.max(node.scale, 0) * (1 + node.hover * 0.045);
		if (scale < 0.02) return;
		ctx.save();
		ctx.translate(node.x, node.y);
		ctx.scale(scale, scale);
		ctx.globalAlpha = clamp01(node.scale) * node.focus;
		if (node.pulse > 0) this.drawPulse(scene, node);
		if (node.labelBelow) this.drawOrb(scene, node);
		else this.drawPill(scene, node);
		this.drawBalloon(scene, node);
		ctx.restore();
	}

	private drawBalloon(scene: Scene, node: MapNode): void {
		const alpha = scene.isStill ? node.balloonTarget : node.balloonAlpha;
		const place = alpha > 0.02 ? this.placeOf(scene, node) : null;
		if (!node.balloon || !place) return;
		const { ctx } = this;
		const { zoom } = scene.camera;
		const { settings } = scene;
		const text = clamp01((node.balloon.textSize * place.unit * zoom - settings.labelFade) / 2.5);
		ctx.save();
		// From afar only a hint of the box is left, as with the names.
		ctx.globalAlpha *= alpha * (0.4 + text * 0.6);
		ctx.translate(place.x, place.y);
		ctx.scale(place.unit, place.unit);
		drawBalloon(this.brushFor(scene, node, false), node.balloon, place, text);
		ctx.restore();
	}

	/** Where the balloon of a node is, from its center. */
	private placeOf(scene: Scene, node: MapNode): Place | null {
		if (!node.balloon) return null;
		if (!node.balloonFloats) return besidePlace(node, node.balloon);
		return this.placesOf(scene, node, node.balloon)[node.balloonSpot] ?? null;
	}

	private placesOf(scene: Scene, node: MapNode, balloon: Balloon): Place[] {
		const { zoom } = scene.camera;
		const root = scene.model.root;
		const isSpoke = node.labelBelow && this.isSpoke(scene, node);
		return floatingPlaces(node, balloon, {
			// A picture has no screen to fit, so there the balloon grows with everything else.
			unit: scene.isStill ? 1 : clamp(zoom, ...FLOAT_SCALE) / zoom,
			name: node.labelBelow ? { top: this.labelDrop(node), bottom: this.labelDrop(node) + node.fontSize * 1.25 } : null,
			ray: isSpoke
				? {
						angle: Math.atan2(node.y - (root?.y ?? 0), node.x - (root?.x ?? 0)),
						end: node.badge / 2 + 6 + node.textWidth,
					}
				: null,
		});
	}

	/** Balloons without room of their own only show where they cover no one, and move closer to find a spot. */
	private placeBalloons(scene: Scene, visible: MapNode[]): void {
		const floating: MapNode[] = [];
		for (const node of visible) {
			if (!node.balloon) continue;
			if (node.balloonFloats) floating.push(node);
			else node.balloonVisible = true;
		}
		this.isPlacing = floating.length > 0 && !scene.isStill;
		if (floating.length === 0 || (this.isPlacing && this.frame % 5 !== 0)) return;
		this.isPlacing = false;
		const taken: Box[] = [];
		for (const node of visible) this.takeSpace(scene, node, taken);
		// Who already has a balloon keeps it, so they do not blink while the map moves.
		const score = (node: MapNode) => rank(node, scene) + (node.balloonVisible ? 500 : 0);
		for (const node of floating.sort((a, b) => score(b) - score(a))) {
			if (!node.balloon) continue;
			const isRushing = !scene.isStill && this.isRushing(node, scene.camera.zoom);
			this.isPlacing ||= isRushing;
			const isLegible = !isRushing && this.textAlpha(scene, node) > 0;
			const places = isLegible ? this.placesOf(scene, node, node.balloon) : [];
			const boxes = places.map((place) => boxAt(node, node.balloon, place));
			const isFree = (index: number, margin = 0) => {
				const box = boxes[index];
				if (!box) return false;
				const wide = { x: box.x - margin, y: box.y - margin, w: box.w + margin * 2, h: box.h + margin * 2 };
				return !taken.some((other) => overlaps(other, wide));
			};
			// A better spot has to be clearly free, or a balloon could keep going back and forth.
			const current = node.balloonVisible && isFree(node.balloonSpot) ? node.balloonSpot : -1;
			const better = boxes.findIndex((_, index) => index < current && isFree(index, 6 / scene.camera.zoom));
			const spot = better >= 0 ? better : current >= 0 ? current : boxes.findIndex((_, index) => isFree(index));
			const box = boxes[spot];
			node.balloonVisible = box !== undefined;
			if (!box) continue;
			node.balloonSpot = spot;
			taken.push(box);
		}
	}

	/** A note on its way to somewhere else would drag its balloon over the others. */
	private isRushing(node: MapNode, zoom: number): boolean {
		const last = this.lastSeen.get(node);
		this.lastSeen.set(node, { x: node.x, y: node.y });
		return last !== undefined && Math.hypot(node.x - last.x, node.y - last.y) * zoom > RUSH;
	}

	/** What a node and its name cover. */
	private takeSpace(scene: Scene, node: MapNode, taken: Box[]): void {
		taken.push({ x: node.x - node.w / 2, y: node.y - node.h / 2, w: node.w, h: node.h });
		if (!node.labelBelow || !node.labelVisible || this.textAlpha(scene, node) <= 0) return;
		const size = this.isLandmark(node, scene.camera) ? LANDMARK_SIZE / scene.camera.zoom : node.fontSize;
		const width = (node.textWidth * size) / node.fontSize;
		if (!this.isSpoke(scene, node)) {
			taken.push({ x: node.x - width / 2, y: node.y + this.labelDrop(node), w: width, h: size * 1.2 });
			return;
		}
		// A slanted name is a row of small squares.
		const root = scene.model.root;
		const angle = Math.atan2(node.y - (root?.y ?? 0), node.x - (root?.x ?? 0));
		for (let along = node.badge / 2 + 6 + size / 2; along < node.badge / 2 + 6 + width; along += size) {
			const x = node.x + Math.cos(angle) * along;
			const y = node.y + Math.sin(angle) * along;
			taken.push({ x: x - size / 2, y: y - size / 2, w: size, h: size });
		}
	}

	/** The balloon on screen, or in the picture, in world units. */
	balloonBox(scene: Scene, node: MapNode): Box | null {
		if (!node.balloon || (scene.isStill ? node.balloonTarget : node.balloonAlpha) < 0.5) return null;
		const place = this.placeOf(scene, node);
		return place && boxAt(node, node.balloon, place);
	}

	/** Whether the map already says, big enough to read, everything the balloon has to say. */
	saysItAll(scene: Scene, node: MapNode): boolean {
		if (!node.balloon || node.balloon.isCut || node.balloonAlpha < 0.5) return false;
		const place = this.placeOf(scene, node);
		return place !== null && node.balloon.textSize * place.unit * scene.camera.zoom >= READABLE;
	}

	private drawPulse(scene: Scene, node: MapNode): void {
		const { ctx } = this;
		const spread = (1 - node.pulse) * 34;
		ctx.strokeStyle = rgba(scene.theme.accent, node.pulse * 0.9);
		ctx.lineWidth = 3;
		ctx.beginPath();
		const w = node.w + spread * 2;
		const h = node.h + spread * 2;
		ctx.roundRect(-w / 2, -h / 2, w, h, h / 2);
		ctx.stroke();
	}

	private drawPill(scene: Scene, node: MapNode): void {
		const { ctx } = this;
		const { theme, camera, settings } = scene;
		const { skin } = settings;
		const color = node.rgb ?? theme.muted;
		const { w, h } = node;
		const radius = radiusFor(skin, node.depth < 2, h);
		const isActive = node.kind === 'note' && node.path === scene.activePath;
		const isDrop = node === scene.dropTarget;
		const solid = node.depth < 2 && node.isFolder;
		let ink: RGB = node.isFolder ? theme.text : mix(theme.text, theme.muted, 0.35);
		const brush = this.brushFor(scene, node, isDrop);
		const box = { x: 0, y: 0, w, h, radius };

		if ((node.hover > 0.02 || isDrop) && skin !== 'paper' && skin !== 'stars') {
			ctx.shadowColor = rgba(color, 0.55 * Math.max(node.hover, isDrop ? 1 : 0));
			ctx.shadowBlur = 22 * camera.zoom;
		}
		ctx.beginPath();
		ctx.roundRect(-w / 2, -h / 2, w, h, radius);
		if (solid) {
			// From afar a readable version of the box takes this place.
			if (!this.isGrown(scene, node)) ink = paintMain(brush, box);
		} else if (node.isFolder) {
			ink = paintFolder(brush, box);
		} else if (node.kind === 'more') {
			ctx.fillStyle = toHex(mix(theme.background, color, node.hover * 0.2));
			ctx.fill();
			ctx.shadowBlur = 0;
			ctx.setLineDash([4, 4]);
			ctx.strokeStyle = rgba(color, 0.6);
			ctx.lineWidth = 1;
			ctx.stroke();
			ctx.setLineDash([]);
			ink = theme.muted;
		} else if (node.kind === 'draft') {
			ctx.fillStyle = toHex(theme.background);
			ctx.fill();
			ctx.strokeStyle = rgba(theme.accent, 0.9);
			ctx.lineWidth = 1.4;
			ctx.stroke();
			return;
		} else if (node.hover > 0.02 || isActive || node.ownColor) {
			paintNote(brush, box, Math.max(node.hover * 0.24, isActive ? 0.2 : 0, node.ownColor ? 0.14 : 0));
			ink = mix(ink, theme.text, node.hover);
		}
		ctx.shadowBlur = 0;
		ctx.shadowColor = 'transparent';

		const ringed = node.progress !== null;
		if (ringed) this.drawPillRing(scene, node, radius + RING_GAP);
		if (node.mix) this.drawStrip(scene, node, h / 2 + (ringed ? RING_GAP + RING_WIDTH + 1 : 2.5));
		if (isActive || isDrop || node === scene.selected) {
			const extra = ringed ? (RING_GAP + RING_WIDTH / 2) * 2 : 0;
			this.drawOutline(scene, w + extra, h + extra, radius + extra / 2, isDrop ? 3 : 2, isActive || isDrop);
		}
		this.drawPillContent(scene, node, color, ink, solid);
		this.drawChip(scene, node, color);
	}

	private brushFor({ settings, theme }: Scene, node: MapNode, isDrop: boolean, unit = 1): Brush {
		return {
			ctx: this.ctx,
			skin: settings.skin,
			theme,
			color: node.rgb ?? theme.muted,
			settled: this.toneOf(node.color, { settings, theme }),
			hover: isDrop ? 1 : node.hover,
			seed: node.phase,
			unit,
		};
	}

	private ringColor(scene: Scene, node: MapNode): RGB {
		return node.progress === 1 ? scene.theme.success : (node.rgb ?? scene.theme.muted);
	}

	/** How much is ready, running clockwise around the box from its top left. */
	private drawPillRing(scene: Scene, node: MapNode, radius: number): void {
		if (RING_WIDTH * scene.camera.zoom < 0.5) return;
		const { ctx } = this;
		const w = node.w + RING_GAP * 2;
		const h = node.h + RING_GAP * 2;
		const corner = Math.min(radius, h / 2, w / 2);
		const color = this.ringColor(scene, node);
		ctx.lineWidth = RING_WIDTH;
		ctx.strokeStyle = rgba(color, 0.24);
		ctx.beginPath();
		ctx.roundRect(-w / 2, -h / 2, w, h, corner);
		ctx.stroke();
		if (node.ring <= 0) return;
		const length = 2 * (w - 2 * corner) + 2 * (h - 2 * corner) + 2 * Math.PI * corner;
		// Butt ends, or a ring close to full would look finished.
		ctx.lineCap = 'butt';
		if (node.ring < 1) ctx.setLineDash([length * node.ring, length]);
		ctx.strokeStyle = rgba(color, 1);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.lineCap = 'round';
	}

	/** What a folder holds, as a thin strip split by lens color. */
	private drawStrip(scene: Scene, node: MapNode, y: number): void {
		if (!node.mix || STRIP * scene.camera.zoom < 0.7) return;
		const { ctx } = this;
		const width = node.w - 20;
		const gap = Math.min(1.5, width / node.mix.length / 4);
		let x = -width / 2;
		for (const part of node.mix) {
			const size = part.share * width;
			ctx.fillStyle = toHex(part.color);
			ctx.beginPath();
			ctx.roundRect(x, y, Math.max(size - gap, 0.6), STRIP, STRIP / 2);
			ctx.fill();
			x += size;
		}
	}

	private drawOutline(
		scene: Scene,
		w: number,
		h: number,
		radius: number,
		thickness: number,
		accent: boolean,
	): void {
		const { ctx } = this;
		ctx.strokeStyle = rgba(accent ? scene.theme.accent : scene.theme.text, accent ? 1 : 0.7);
		ctx.lineWidth = Math.max(thickness, 1.4 / scene.camera.zoom);
		ctx.beginPath();
		ctx.roundRect(-w / 2 - 3, -h / 2 - 3, w + 6, h + 6, radius + 3);
		ctx.stroke();
	}

	private drawPillContent(scene: Scene, node: MapNode, color: RGB, ink: RGB, solid: boolean): void {
		const { ctx } = this;
		const { camera, theme } = scene;
		const dir = node.dir;
		const gap = node.badge > 0 ? BADGE_GAP : 0;
		const content = node.badge + gap + node.textWidth;
		// The icon always sits on the side of the parent.
		const badgeX = dir * (-content / 2 + node.badge / 2);
		// Up close the icon sits beside the name. From afar the name takes its place.
		const isCovered = this.isLandmark(node, camera) && node.labelAlpha > 0.5;
		if (node.cover && node.badge * camera.zoom > 2.2) {
			this.drawCard(scene, node, badgeX, color);
		} else if (node.badge > 0 && node.badge * camera.zoom > 2.2 && !isCovered) {
			const isSky = scene.settings.skin === 'stars';
			if (isSky && node.isFolder) {
				const reach = node.badge * (node.depth === 0 ? 1.7 : 1.35) * (1 + node.hover * 0.25);
				ctx.drawImage(this.sprites.glow(color), badgeX - reach, -reach, reach * 2, reach * 2);
			}
			const tint = toHex(solid ? ink : this.toneOf(node.color, scene));
			const drawn =
				node.icon !== null &&
				this.icons.draw(ctx, node.icon.id, tint, badgeX, 0, node.badge, node.badge * camera.zoom * 2);
			const dot = Math.min(node.badge / 2, 3.6 * scene.settings.nodeSize);
			if (node.unlinked) {
				// A hollow dot: nothing goes in or out. With an icon, it sits on its corner.
				if (drawn) this.drawHollow(scene, badgeX + node.badge * 0.42, -node.badge * 0.4, dot * 0.85);
				else this.drawHollow(scene, badgeX, 0, dot);
			} else if (!drawn && isSky) {
				paintStar(this.brushFor(scene, node, false), badgeX, 0, node.badge * 0.75);
			} else if (!drawn) {
				ctx.fillStyle = solid ? toHex(ink) : toHex(color);
				ctx.beginPath();
				ctx.arc(badgeX, 0, dot, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		const alpha = this.textAlpha(scene, node);
		if (alpha <= 0) return;
		const previous = ctx.globalAlpha;
		ctx.globalAlpha = previous * alpha;
		ctx.font = this.fontOf(node, theme);
		ctx.textBaseline = 'middle';
		ctx.textAlign = dir > 0 ? 'left' : 'right';
		ctx.fillStyle = toHex(ink);
		ctx.fillText(node.label, dir * (-content / 2 + node.badge + gap), node.fontSize * 0.06);
		ctx.globalAlpha = previous;
	}

	/** The cover of a note, or a plain card while it is not here. */
	private drawCard(scene: Scene, node: MapNode, x: number, color: RGB): void {
		const { ctx } = this;
		const { zoom } = scene.camera;
		const width = node.badge;
		const height = width * COVER_RATIO;
		// From far away nobody can tell the images apart, so they are not even read.
		if (node.cover && width * zoom > 6 && this.covers.draw(ctx, node.cover, 'card', x, 0, width, width * zoom * 2)) {
			ctx.strokeStyle = rgba(color, 0.35 + node.hover * 0.5);
		} else {
			ctx.fillStyle = toHex(mix(scene.theme.background, color, 0.22));
			ctx.beginPath();
			ctx.roundRect(x - width / 2, -height / 2, width, height, width * 0.14);
			ctx.fill();
			ctx.strokeStyle = rgba(color, 0.35);
		}
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.roundRect(x - width / 2, -height / 2, width, height, width * 0.14);
		ctx.stroke();
		if (node.unlinked) this.drawHollow(scene, x + width * 0.42, -height * 0.44, 4);
	}

	/** Mark of a note without links. */
	private drawHollow({ theme }: Scene, x: number, y: number, radius: number): void {
		const { ctx } = this;
		ctx.fillStyle = toHex(theme.background);
		ctx.strokeStyle = toHex(theme.warning);
		ctx.lineWidth = Math.max(radius * 0.45, 1.3);
		ctx.beginPath();
		ctx.arc(x, y, radius, 0, Math.PI * 2);
		ctx.fill();
		ctx.stroke();
	}

	private drawChip(scene: Scene, node: MapNode, color: RGB): void {
		const width = this.chipWidth(node, scene.settings) - CHIP_GAP;
		if (width <= 0 || 10 * scene.camera.zoom < 4) return;
		const { ctx } = this;
		const grown = this.isGrown(scene, node) ? Math.max(0, landmarkWidth(node) / scene.camera.zoom - node.w) : 0;
		const x = node.dir * (node.w / 2 + grown + CHIP_GAP + width / 2);
		ctx.beginPath();
		ctx.roundRect(x - width / 2, -8, width, 16, 8);
		ctx.fillStyle = toHex(mix(scene.theme.background, color, 0.26));
		ctx.fill();
		ctx.font = `600 10.5px ${scene.theme.font}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = toHex(mix(color, scene.theme.text, 0.45));
		ctx.fillText(String(node.count), x, 0.5);
	}

	private drawOrb(scene: Scene, node: MapNode): void {
		const { ctx } = this;
		const { theme, camera } = scene;
		const color = node.rgb ?? theme.muted;
		const radius = node.badge / 2;
		const isActive = node.kind === 'note' && node.path === scene.activePath;
		const isDrop = node === scene.dropTarget;
		let ink = theme.text;

		if (node.hover > 0.02 || isDrop) {
			ctx.shadowColor = rgba(color, 0.8 * Math.max(node.hover, isDrop ? 1 : 0));
			ctx.shadowBlur = 30 * camera.zoom;
		}
		ctx.beginPath();
		ctx.arc(0, 0, radius, 0, Math.PI * 2);
		if (node.kind === 'more') {
			ctx.fillStyle = toHex(mix(theme.background, color, 0.15));
			ctx.fill();
			ctx.setLineDash([3, 3]);
			ctx.strokeStyle = rgba(color, 0.8);
			ctx.lineWidth = 1.2;
			ctx.stroke();
			ctx.setLineDash([]);
		} else if (node.unlinked && !node.icon) {
			this.drawHollow(scene, 0, 0, radius * 0.85);
		} else {
			ink = paintOrb(this.brushFor(scene, node, isDrop), radius, radius * camera.zoom > 5, this.sprites);
		}
		ctx.shadowBlur = 0;
		ctx.shadowColor = 'transparent';

		if (node.kind === 'draft') return;

		let outer = radius + 4;
		if (node.mix && radius * camera.zoom > 4) {
			this.drawRingParts(node, outer);
			outer += 5;
		} else if (node.isFolder && node.expandable && !node.expanded) {
			// An outer ring says there is more inside a closed folder.
			ctx.strokeStyle = rgba(color, 0.45);
			ctx.lineWidth = 1.6;
			ctx.beginPath();
			ctx.arc(0, 0, outer, 0, Math.PI * 2);
			ctx.stroke();
			outer += 4.5;
		}
		if (node.progress !== null && radius * camera.zoom > 3) {
			this.drawRing(scene, node, outer);
			outer += 3;
		}
		if (isActive || isDrop || node === scene.selected) {
			const size = Math.max(outer - radius - 4, 0) * 2 + 4;
			this.drawOutline(scene, node.w + size, node.h + size, radius + size / 2, 2.2, isActive || isDrop);
		}
		const size = node.badge * (node.isFolder ? 0.52 : 0.62);
		const hasCover =
			node.cover !== null &&
			radius * camera.zoom > 4 &&
			this.covers.draw(ctx, node.cover, 'disc', 0, 0, node.badge - 4, node.badge * camera.zoom * 2);
		if (node.icon && !hasCover && size * camera.zoom > 5) {
			this.icons.draw(ctx, node.icon.id, toHex(ink), 0, 0, size, size * camera.zoom * 2);
		}
		if (node.unlinked && (node.icon || hasCover)) this.drawHollow(scene, radius * 0.75, -radius * 0.75, Math.max(radius * 0.32, 3));
	}

	private drawRing(scene: Scene, node: MapNode, radius: number): void {
		const { ctx } = this;
		const color = this.ringColor(scene, node);
		ctx.lineWidth = RING_WIDTH;
		ctx.strokeStyle = rgba(color, 0.24);
		ctx.beginPath();
		ctx.arc(0, 0, radius, 0, Math.PI * 2);
		ctx.stroke();
		if (node.ring <= 0) return;
		ctx.lineCap = 'butt';
		ctx.strokeStyle = rgba(color, 1);
		ctx.beginPath();
		ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + node.ring * Math.PI * 2);
		ctx.stroke();
		ctx.lineCap = 'round';
	}

	/** The strip of lens colors, bent around a circle. */
	private drawRingParts(node: MapNode, radius: number): void {
		const { ctx } = this;
		const parts = node.mix ?? [];
		const gap = parts.length > 1 ? 1.5 / radius : 0;
		let angle = -Math.PI / 2;
		ctx.lineCap = 'butt';
		ctx.lineWidth = STRIP;
		for (const part of parts) {
			const size = part.share * Math.PI * 2;
			ctx.strokeStyle = toHex(part.color);
			ctx.beginPath();
			ctx.arc(0, 0, radius, angle, angle + Math.max(size - gap, 0.02));
			ctx.stroke();
			angle += size;
		}
		ctx.lineCap = 'round';
	}

	/** Distance from the center of a circle to the name below it. */
	private labelDrop(node: MapNode): number {
		const ring = node.mix || (node.isFolder && !node.expanded) ? 4 : 1;
		return node.badge / 2 + 4 + ring + (node.progress === null ? 0 : 5);
	}

	private drawOrbLabel(scene: Scene, node: MapNode): void {
		const alpha = this.textAlpha(scene, node) * node.labelAlpha * clamp01(node.scale) * node.focus;
		if (alpha <= 0.02 || node.kind === 'draft') return;
		const { ctx } = this;
		const { theme } = scene;
		ctx.save();
		ctx.translate(node.x, node.y);
		ctx.globalAlpha = alpha;
		const size = this.isLandmark(node, scene.camera) ? LANDMARK_SIZE / scene.camera.zoom : node.fontSize;
		ctx.font = this.fontOf(node, theme, size);
		ctx.lineJoin = 'round';
		ctx.strokeStyle = rgba(theme.background, 0.85);
		ctx.lineWidth = size * 0.27;
		ctx.fillStyle = toHex(node.isFolder || node.hover > 0.5 ? theme.text : mix(theme.text, theme.muted, 0.4));
		const reach = (node.badge / 2) * node.scale;
		if (this.isSpoke(scene, node)) {
			// Outer notes of the radial layout read along the ray, like a sunburst.
			const root = scene.model.root;
			const angle = Math.atan2(node.y - (root?.y ?? 0), node.x - (root?.x ?? 0));
			const flipped = Math.cos(angle) < 0;
			ctx.rotate(flipped ? angle + Math.PI : angle);
			ctx.textAlign = flipped ? 'right' : 'left';
			ctx.textBaseline = 'middle';
			const x = (flipped ? -1 : 1) * (reach + 6);
			ctx.strokeText(node.label, x, 0);
			ctx.fillText(node.label, x, 0);
		} else {
			ctx.textAlign = 'center';
			ctx.textBaseline = 'top';
			const y = this.labelDrop(node) * node.scale;
			ctx.strokeText(node.label, 0, y);
			ctx.fillText(node.label, 0, y);
		}
		ctx.restore();
	}

	private isSpoke(scene: Scene, node: MapNode): boolean {
		return scene.layout === 'radial' && !node.isFolder && node.parent !== null;
	}

	/** Hides labels that would cover a more important one. */
	private declutter(scene: Scene, visible: MapNode[]): void {
		const { zoom } = scene.camera;
		// Names too small to be read at this zoom take no space and need no spot.
		const readable = visible.filter((node) => (node.labelVisible = this.textAlpha(scene, node) > 0));
		const ranked = readable.sort((a, b) => rank(b, scene) - rank(a, scene));
		const taken: Box[] = [];
		for (const node of ranked) {
			// Along a ray every name has a slice of its own.
			if (this.isSpoke(scene, node)) {
				node.labelVisible = true;
				continue;
			}
			// Names of main branches stay the same size on screen, so they take more of the map from afar.
			const size = this.isLandmark(node, scene.camera) ? LANDMARK_SIZE / zoom : node.fontSize;
			const w = (node.textWidth * size) / node.fontSize + 6;
			const h = size * 1.25;
			const box = { x: node.x - w / 2, y: node.y + this.labelDrop(node), w, h };
			node.labelVisible = !taken.some((other) => overlaps(other, box));
			if (node.labelVisible) taken.push(box);
		}
	}

	/** Gives each floating name a free spot, nudging it a little, or hides it until there is room. */
	private placeLandmarks(scene: Scene, landmarks: MapNode[]): void {
		const { zoom } = scene.camera;
		const line = LANDMARK_HEIGHT;
		// Who already has a name keeps it, so names do not blink while zooming.
		const score = (node: MapNode) =>
			node === scene.hovered ? Infinity : (node.depth === 0 ? 1e6 : node.count) * (node.labelAlpha > 0.5 ? 1.3 : 1);
		const taken: Box[] = [];
		for (const node of [...landmarks].sort((a, b) => score(b) - score(a))) {
			const w = Math.max(landmarkWidth(node), node.w * zoom);
			const x = node.x * zoom + (growthSide(node) * (w - node.w * zoom)) / 2;
			const h = Math.max(line, node.h * zoom);
			const spots = node === scene.hovered || node.depth === 0 ? [0] : NUDGES;
			const free = spots.find((shift) => {
				const box = { x: x - w / 2, y: node.y * zoom + shift * line - h / 2 + 0.5, w, h: h - 1 };
				if (taken.some((other) => overlaps(other, box))) return false;
				taken.push(box);
				return true;
			});
			node.labelVisible = free !== undefined;
			if (free !== undefined) node.labelShiftTarget = free;
			const gap = node.labelShiftTarget - node.labelShift;
			node.labelShift = Math.abs(gap) < 0.01 ? node.labelShiftTarget : node.labelShift + gap * 0.2;
		}
	}

	private isLandmark(node: MapNode, camera: Camera): boolean {
		return node.isFolder && node.depth < 2 && node.fontSize * camera.zoom < LANDMARK_SIZE;
	}

	private isGrown(scene: Scene, node: MapNode): boolean {
		return this.isLandmark(node, scene.camera) && node.labelAlpha > 0.98 && node.labelShift === 0;
	}

	/** From afar the boxes of main branches stop shrinking, so their names can still be read. */
	private drawLandmarks(scene: Scene, landmarks: MapNode[]): void {
		const { ctx } = this;
		const { theme, camera, settings } = scene;
		const { zoom } = camera;
		for (const node of landmarks) {
			if (node.labelAlpha <= 0.02) continue;
			const h = Math.max(LANDMARK_HEIGHT / zoom, node.h);
			const w = Math.max(landmarkWidth(node) / zoom, node.w);
			// Grows away from the parent, where the box leaves room for it.
			const x = node.x + (growthSide(node) * (w - node.w)) / 2;
			const y = node.y + (node.labelShift * LANDMARK_HEIGHT) / zoom;
			ctx.save();
			ctx.globalAlpha = clamp01(node.scale) * node.focus * node.labelAlpha;
			const radius = settings.skin === 'blueprint' ? 2 / zoom : h / 2;
			const ink = paintMain(this.brushFor(scene, node, false, 1 / zoom), { x, y, w, h, radius });
			ctx.font = this.fontOf(node, theme, LANDMARK_SIZE / zoom);
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillStyle = toHex(ink);
			ctx.fillText(node.label, x, y);
			ctx.restore();
		}
	}

	private textAlpha(scene: Scene, node: MapNode): number {
		if (this.isLandmark(node, scene.camera)) return node.labelBelow ? 1 : 0;
		if (node === scene.hovered) return 1;
		return clamp01((node.fontSize * scene.camera.zoom - scene.settings.labelFade) / 2.5);
	}

	private fontOf(node: MapNode, theme: Theme, size = node.fontSize): string {
		const weight = node.depth === 0 ? 700 : node.depth === 1 ? 600 : node.isFolder ? 550 : 400;
		return `${weight} ${size}px ${theme.font}`;
	}

	private widthOf(text: string, font: string): number {
		const key = `${font}|${text}`;
		const known = this.widths.get(key);
		if (known !== undefined) return known;
		this.ctx.font = font;
		const width = this.ctx.measureText(text).width;
		if (this.widths.size > 20000) this.widths.clear();
		this.widths.set(key, width);
		return width;
	}

	private fit(text: string, font: string, limitWidth: number): string {
		if (this.widthOf(text, font) <= limitWidth) return text;
		const letters = Array.from(text);
		let low = 1;
		let high = letters.length;
		this.ctx.font = font;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			const width = this.ctx.measureText(letters.slice(0, middle).join('') + '…').width;
			if (width <= limitWidth) low = middle;
			else high = middle - 1;
		}
		return letters.slice(0, low).join('').trimEnd() + '…';
	}
}

/** The notes of a column that are really in it now. */
function standing(notes: MapNode[]): MapNode[] {
	return notes.filter((note) => !note.pin && note.delay <= 0 && note.scale > 0.05);
}

/** Leaves and arrives softly. */
function ease(value: number): number {
	const t = clamp01(value);
	return t * t * (3 - 2 * t);
}

/** On screen, whatever the zoom. */
function landmarkWidth(node: MapNode): number {
	return (node.textWidth * LANDMARK_SIZE) / node.fontSize + 15;
}

/** The center of the map grows to both sides, branches only away from it. */
function growthSide(node: MapNode): number {
	return node.depth === 0 ? 0 : node.dir;
}

function boxAt(node: MapNode, balloon: Balloon | null, { x, y, unit }: Place): Box {
	const w = (balloon?.w ?? 0) * unit;
	const h = (balloon?.h ?? 0) * unit;
	return { x: node.x + x - w / 2, y: node.y + y - h / 2, w, h };
}

function overlaps(a: Box, b: Box): boolean {
	return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function rank(node: MapNode, scene: Scene): number {
	if (node === scene.hovered) return 1e6;
	if (node.path === scene.activePath) return 1e5;
	return (node.isFolder ? 1000 : 0) - node.depth * 50 + Math.min(node.count, 40);
}

function clamp(value: number, low: number, high: number): number {
	return Math.max(low, Math.min(high, value));
}

function clamp01(value: number): number {
	return clamp(value, 0, 1);
}
