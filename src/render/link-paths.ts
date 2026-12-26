import type { MapNode } from '../core/node';
import type { LayoutMode } from '../settings/settings';

/** Two ends and the two points that pull the curve between them. */
export interface Curve {
	x1: number;
	y1: number;
	ax: number;
	ay: number;
	bx: number;
	by: number;
	x2: number;
	y2: number;
	/** Where the line leaves each node, when it runs straight before starting to bend. */
	from?: number;
	to?: number;
}

/** Half the width of a node on the side its branch grows to, with the count beside it. */
type Reach = (node: MapNode) => number;

/** How far out the map goes at each height, on both sides, so arcs can pass beyond the longest names. */
export class Outline {
	private top = 0;
	private step = 1;
	private readonly right: number[] = [];
	private readonly left: number[] = [];

	constructor(nodes: MapNode[], reach: Reach) {
		let bottom = 0;
		for (const { y } of nodes) {
			this.top = Math.min(this.top, y);
			bottom = Math.max(bottom, y);
		}
		// A fixed number of slices keeps each question cheap, however tall the map is.
		this.step = Math.max((bottom - this.top) / 96, 30);
		for (const node of nodes) {
			if (!node.parent) continue;
			const side = node.dir > 0 ? this.right : this.left;
			const slice = this.sliceOf(node.y);
			side[slice] = Math.max(side[slice] ?? -Infinity, node.dir * node.x + reach(node));
		}
	}

	private sliceOf(y: number): number {
		return Math.max(Math.floor((y - this.top) / this.step), 0);
	}

	/** Distance from the center, on one side, of whatever sticks out the most between two heights. */
	edge(dir: number, y1: number, y2: number): number {
		const side = dir > 0 ? this.right : this.left;
		const last = this.sliceOf(Math.max(y1, y2));
		let edge = -Infinity;
		for (let slice = this.sliceOf(Math.min(y1, y2)); slice <= last; slice++) edge = Math.max(edge, side[slice] ?? -Infinity);
		return edge;
	}
}

/**
 * Route of a line between two linked nodes. It stays clear of the lines that join folders,
 * so the two kinds are never confused.
 */
export function linkCurve(
	from: MapNode,
	to: MapNode,
	layout: LayoutMode,
	center: MapNode | null,
	reach: Reach,
	outline: Outline | null,
): Curve {
	if (layout === 'mindmap' || layout === 'tree') {
		return from.dir === to.dir ? arc(from, to, reach, outline) : bridge(from, to);
	}
	const { x: x1, y: y1 } = from;
	const { x: x2, y: y2 } = to;
	if (layout === 'radial' && center) {
		// The farther apart, the closer to the center it passes.
		const near = Math.hypot(x1 - center.x, y1 - center.y);
		const far = Math.hypot(x2 - center.x, y2 - center.y);
		const pull = 0.22 + 0.5 * Math.min(1, Math.hypot(x2 - x1, y2 - y1) / (near + far || 1));
		return {
			x1,
			y1,
			ax: x1 + (center.x - x1) * pull,
			ay: y1 + (center.y - y1) * pull,
			bx: x2 + (center.x - x2) * pull,
			by: y2 + (center.y - y2) * pull,
			x2,
			y2,
		};
	}
	const bendX = (y1 - y2) * 0.14;
	const bendY = (x2 - x1) * 0.14;
	return {
		x1,
		y1,
		ax: x1 + (x2 - x1) * 0.3 + bendX,
		ay: y1 + (y2 - y1) * 0.3 + bendY,
		bx: x1 + (x2 - x1) * 0.7 + bendX,
		by: y1 + (y2 - y1) * 0.7 + bendY,
		x2,
		y2,
	};
}

/** How far beyond the names an arc is pulled. The line itself gets three quarters of the way there. */
export function bulgeOf(height: number): number {
	return Math.min(18 + Math.abs(height) * 0.24, 190);
}

/** On the same side of the map, an arc over the free space beyond the names. */
function arc(from: MapNode, to: MapNode, reach: Reach, outline: Outline | null): Curve {
	const { dir } = from;
	const x1 = from.x + dir * reach(from);
	const x2 = to.x + dir * reach(to);
	const edge = outline?.edge(dir, from.y, to.y) ?? -Infinity;
	const outer = dir * (Math.max(dir * x1, dir * x2, edge) + bulgeOf(to.y - from.y));
	return { x1, y1: from.y, ax: outer, ay: from.y, bx: outer, by: to.y, x2, y2: to.y };
}

/** From one side of the map to the other, leaving by the inner ends. */
function bridge(from: MapNode, to: MapNode): Curve {
	const near = (node: MapNode) => node.x - (node.dir * node.w * node.scale) / 2;
	// In an aligned column, the line only bends after it is past the names of the siblings.
	const x1 = near(from) - from.dir * from.lead;
	const x2 = near(to) - to.dir * to.lead;
	const middle = (x1 + x2) / 2;
	return { x1, y1: from.y, ax: middle, ay: from.y, bx: middle, by: to.y, x2, y2: to.y, from: near(from), to: near(to) };
}
