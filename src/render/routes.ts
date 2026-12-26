import type { MapNode } from '../core/node';
import { hasColumns, type LayoutMode, type LineStyle } from '../settings/settings';

/** A line made of curves: where it starts, then two pulls and an end for each curve. */
export type Route = number[];

/** Where the line of a main branch runs, so that lines leaving the center go side by side. */
export interface Lane {
	/** From the usual place to turn. */
	x: number;
	/** From the middle of the center. */
	y: number;
}

/** Space between lines that run side by side. */
const LANE_GAP = 5;
/** Size of the cut corners. */
const CORNER = 11;
/** Between a column of notes and the line that feeds it. */
const RAIL = 13;

function lineTo(route: Route, x: number, y: number, sagX = 0, sagY = 0): void {
	const fromX = route[route.length - 2] ?? 0;
	const fromY = route[route.length - 1] ?? 0;
	const dx = (x - fromX) / 3;
	const dy = (y - fromY) / 3;
	route.push(fromX + dx + sagX, fromY + dy + sagY, fromX + dx * 2 + sagX, fromY + dy * 2 + sagY, x, y);
}

/** The line that joins a folder to one of its items. */
export function branchRoute(
	parent: MapNode,
	node: MapNode,
	layout: LayoutMode,
	style: LineStyle,
	center: MapNode | null,
	lane: Lane | null = null,
): Route {
	// Lines bend against the movement, like a loose string.
	const sagX = limit((parent.vx - node.vx) * 0.02, 34);
	const sagY = limit((parent.vy - node.vy) * 0.02, 34);
	if (hasColumns(layout)) {
		// Keeps the branch side until the child is clearly past the other edge.
		const behind = (node.x - parent.x) * node.dir < -(parent.w + node.w) / 2;
		const dir = behind ? -node.dir : node.dir;
		const startX = parent.x + (dir * parent.w * parent.scale) / 2;
		const nearX = node.x - (dir * node.w * node.scale) / 2;
		// In an aligned column the bend ends where the column starts, so it never crosses the siblings.
		const lead = behind ? 0 : Math.min(node.lead, Math.max(dir * (nearX - startX) - 20, 0));
		const endX = nearX - dir * lead;
		const route: Route = [startX, parent.y];
		if (style === 'straight') {
			lineTo(route, endX, node.y, sagX, sagY);
		} else if (style === 'metro') {
			route[1] = parent.y + (lane?.y ?? 0) * parent.scale;
			squareTo(route, endX, node.y, dir, lane?.x ?? 0);
		} else {
			const reach = Math.max(Math.abs(endX - startX) * 0.5, 26);
			route.push(
				startX + dir * reach + sagX,
				parent.y + sagY,
				endX - dir * reach + sagX,
				node.y + sagY,
				endX,
				node.y,
			);
		}
		if (lead > 0) lineTo(route, nearX, node.y);
		return route;
	}

	const route: Route = [parent.x, parent.y];
	if (style === 'straight') {
		lineTo(route, node.x, node.y, sagX, sagY);
	} else if (style === 'metro') {
		diagonalTo(route, node.x, node.y);
	} else if (layout === 'radial' && parent.parent) {
		const cx = center?.x ?? 0;
		const cy = center?.y ?? 0;
		const near = Math.hypot(parent.x - cx, parent.y - cy) || 1;
		const far = Math.hypot(node.x - cx, node.y - cy) || 1;
		const middle = (near + far) / 2;
		route.push(
			cx + ((parent.x - cx) / near) * middle + sagX,
			cy + ((parent.y - cy) / near) * middle + sagY,
			cx + ((node.x - cx) / far) * middle + sagX,
			cy + ((node.y - cy) / far) * middle + sagY,
			node.x,
			node.y,
		);
	} else {
		lineTo(route, node.x, node.y, sagX, sagY);
	}
	return route;
}

/** Where the line beside a column of notes runs. */
export function railOf(node: MapNode): number {
	return node.x - node.dir * ((node.w / 2) * node.scale + node.lead + RAIL);
}

/** Height of the line that goes over the first column to reach the others. */
export function railTop(first: MapNode): number {
	return first.y - first.h / 2 - 9;
}

/** The whole way to a note in one of the outer columns. `inner` heads the first column, `first` heads its own. */
export function railRoute(parent: MapNode, note: MapNode, inner: MapNode, first: MapNode): Route {
	const { dir } = first;
	const lane = railTop(first);
	const rail = railOf(first);
	const startX = parent.x + (dir * parent.w * parent.scale) / 2;
	const entry = railOf(inner);
	const reach = Math.max(Math.abs(entry - startX) * 0.5, 18);
	const x = railOf(note);
	const route: Route = [startX, parent.y];
	route.push(startX + dir * reach, parent.y, entry - dir * reach, lane, entry, lane);
	lineTo(route, rail - dir * 9, lane);
	route.push(rail - dir * 3, lane, rail, lane + 3, rail, lane + 9);
	lineTo(route, x, note.y - 7);
	route.push(x, note.y - 2.3, x + dir * 2.3, note.y, x + dir * 7, note.y);
	lineTo(route, note.x - dir * (note.w / 2) * note.scale, note.y);
	return route;
}

/** Out, along a shared trunk, and out again, with the corners cut. */
function squareTo(route: Route, x: number, y: number, dir: number, shift: number): void {
	const startX = route[0] ?? 0;
	const startY = route[1] ?? 0;
	const width = Math.max(dir * (x - startX), 0);
	const height = Math.abs(y - startY);
	const corner = Math.min(CORNER, height / 2, width / 2);
	if (corner < 0.5) {
		lineTo(route, x, y);
		return;
	}
	const down = Math.sign(y - startY);
	const turn = startX + dir * Math.max(corner, Math.min(width - corner, Math.min(width * 0.5, 44) + shift));
	lineTo(route, turn - dir * corner, startY);
	lineTo(route, turn, startY + down * corner);
	if (height > corner * 2) lineTo(route, turn, y - down * corner);
	lineTo(route, turn + dir * corner, y);
	lineTo(route, x, y);
}

/** Straight, then diagonal, then straight again, as in the map of a subway. */
function diagonalTo(route: Route, x: number, y: number): void {
	const startX = route[0] ?? 0;
	const startY = route[1] ?? 0;
	const dx = x - startX;
	const dy = y - startY;
	const slant = Math.min(Math.abs(dx), Math.abs(dy));
	const restX = (dx - Math.sign(dx) * slant) / 2;
	const restY = (dy - Math.sign(dy) * slant) / 2;
	lineTo(route, startX + restX, startY + restY);
	lineTo(route, x - restX, y - restY);
	lineTo(route, x, y);
}

/**
 * Lines from the center run side by side. Whoever goes farther up or down turns first and
 * leaves from closer to the edge, so none of them crosses another.
 */
export function lanesOf(center: MapNode): Map<MapNode, Lane> {
	const lanes = new Map<MapNode, Lane>();
	for (const dir of [1, -1]) {
		for (const down of [1, -1]) {
			const group = center.children
				.filter((node) => node.dir === dir && (node.y >= center.y ? 1 : -1) === down)
				.sort((a, b) => Math.abs(b.y - center.y) - Math.abs(a.y - center.y));
			const gap = Math.min(LANE_GAP, (center.h * 0.36) / Math.max(group.length, 1));
			group.forEach((node, position) => {
				lanes.set(node, {
					x: (position - (group.length - 1) / 2) * gap,
					y: down * (group.length - 1 - position + 0.5) * gap,
				});
			});
		}
	}
	return lanes;
}

export function trace(ctx: CanvasRenderingContext2D, route: Route): void {
	ctx.moveTo(route[0] ?? 0, route[1] ?? 0);
	for (let i = 2; i + 5 < route.length; i += 6) {
		ctx.bezierCurveTo(
			route[i] ?? 0,
			route[i + 1] ?? 0,
			route[i + 2] ?? 0,
			route[i + 3] ?? 0,
			route[i + 4] ?? 0,
			route[i + 5] ?? 0,
		);
	}
}

/** The same line, as drawn by a hand that shakes a little. Each seed shakes in its own way, always the same. */
export function roughen(route: Route, seed: number, amount: number): Route {
	return route.map((value, i) => {
		// The ends stay close to their nodes.
		const isEnd = i < 2 || i >= route.length - 2;
		return value + (noise(seed + i * 1.7) - 0.5) * amount * (isEnd ? 0.35 : 1);
	});
}

/** Points along a line, as x and y. */
export function pointsOf(route: Route, steps: number): number[] {
	const points = [route[0] ?? 0, route[1] ?? 0];
	for (let i = 2; i + 5 < route.length; i += 6) {
		const [x0 = 0, y0 = 0, ax = 0, ay = 0, bx = 0, by = 0, x1 = 0, y1 = 0] = route.slice(i - 2, i + 6);
		for (let step = 1; step <= steps; step++) {
			const t = step / steps;
			const u = 1 - t;
			const a = u * u * u;
			const b = 3 * u * u * t;
			const c = 3 * u * t * t;
			const d = t * t * t;
			points.push(a * x0 + b * ax + c * bx + d * x1, a * y0 + b * ay + c * by + d * y1);
		}
	}
	return points;
}

/** Adds the outline of a line that gets thinner on its way. */
export function traceTapered(ctx: CanvasRenderingContext2D, route: Route, from: number, to: number): void {
	const reach = Math.hypot((route[route.length - 2] ?? 0) - (route[0] ?? 0), (route[route.length - 1] ?? 0) - (route[1] ?? 0));
	// Long branches need more points to stay round.
	const points = pointsOf(route, Math.round(Math.max(8, Math.min(reach / 11, 40))));
	const count = points.length / 2;
	const back: number[] = [];
	for (let i = 0; i < count; i++) {
		const x = points[i * 2] ?? 0;
		const y = points[i * 2 + 1] ?? 0;
		const before = Math.max(i - 1, 0) * 2;
		const after = Math.min(i + 1, count - 1) * 2;
		const dx = (points[after] ?? 0) - (points[before] ?? 0);
		const dy = (points[after + 1] ?? 0) - (points[before + 1] ?? 0);
		const length = Math.hypot(dx, dy) || 1;
		// Most of the thickness goes away early, as in a real branch.
		const left = 1 - i / (count - 1);
		const half = (to + (from - to) * left * left) / 2;
		const sideX = (-dy / length) * half;
		const sideY = (dx / length) * half;
		if (i === 0) ctx.moveTo(x + sideX, y + sideY);
		else ctx.lineTo(x + sideX, y + sideY);
		back.push(x - sideX, y - sideY);
	}
	for (let i = back.length - 2; i >= 0; i -= 2) ctx.lineTo(back[i] ?? 0, back[i + 1] ?? 0);
	ctx.closePath();
}

/** A number from 0 to 1 that looks random and never changes for the same seed. */
export function noise(seed: number): number {
	const value = Math.sin(seed * 127.1 + 11.7) * 43758.5453;
	return value - Math.floor(value);
}

function limit(value: number, max: number): number {
	return Math.max(-max, Math.min(max, value));
}
