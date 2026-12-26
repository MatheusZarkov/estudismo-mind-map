import type { Align, LayoutMode } from '../settings/settings';
import type { MapNode } from './node';
import { type Constraint, separate } from './separate';

/**
 * Layouts only write target positions. The physics step carries every node from where
 * it is to its target, which is what makes switching layouts feel continuous.
 */

const TAU = Math.PI * 2;

/** Notes a folder shows in a single column before it is split into several. */
const TALLEST_COLUMN = 15;
/** Room between columns, where the line that feeds the next one goes down. */
const COLUMN_GAP = 42;
/** Room above the columns for the line that reaches the outer ones. */
const LANE = 14;
/** Weight of a position chosen by hand, next to 1 for an automatic one. */
const HELD = 1e5;

export interface LayoutOptions {
	spacing: number;
	/** Splits long lists of notes into columns. */
	columns: boolean;
	/** Keeps the siblings of each column on one line, whatever was moved by hand. */
	align: Align;
}

/** Share of the free width of a column that goes before a node, seen from its parent. */
function slackBefore(align: Align, dir: number): number {
	if (align === 'free') return 0;
	if (align === 'center') return 0.5;
	return (align === 'left') === (dir > 0) ? 0 : 1;
}

export function applyLayout(root: MapNode, mode: LayoutMode, options: LayoutOptions): void {
	const { spacing } = options;
	root.tx = 0;
	root.ty = 0;
	switch (mode) {
		case 'mindmap':
		case 'tree':
			layoutBranches(root, mode, options);
			break;
		case 'radial':
			clearColumns(root);
			layoutRadial(root, spacing);
			break;
		case 'organic':
			clearColumns(root);
			layoutRadial(root, spacing);
			prepareOrganic(root, spacing);
			break;
	}
}

function siblingGap(parent: MapNode, spacing: number): number {
	return (parent.depth === 0 ? 20 : parent.depth === 1 ? 9 : 6) * spacing;
}

function levelGap(parent: MapNode, spacing: number): number {
	return (parent.depth === 0 ? 86 : 54) * spacing;
}

/** Half the height a node takes by itself, with the ring and the strip around it. */
function ownHalf(node: MapNode): number {
	return node.h / 2 + node.halo;
}

/** A child with its branch, or a whole block of notes. Vertical positions are relative to the parent. */
interface Block {
	y: number;
	above: number;
	below: number;
	places: Place[];
}

interface Place {
	node: MapNode;
	/** From the start of the first column to the near edge of the node. */
	x: number;
	y: number;
	column: number;
	/** Part of `x` that comes from the alignment. */
	lead: number;
}

/** A sibling with a line of its own, outside the block of notes. */
function single(node: MapNode, y: number, { above, below }: { above: number; below: number }): Block {
	return { y, above, below, places: [{ node, x: 0, y: 0, column: 0, lead: 0 }] };
}

/** Lines up siblings that share a column. The widest one says how wide the column is. */
function alignSingles(blocks: Block[], slack: number): void {
	const places = blocks.filter((block) => block.places.length === 1).flatMap((block) => block.places);
	const widest = Math.max(0, ...places.map(({ node }) => node.w));
	for (const place of places) place.x = place.lead = (widest - place.node.w) * slack;
}

/**
 * Stacks the children of one side, centered on the parent.
 * Folders keep a line of their own, because they need free space to grow outward.
 * Notes never open, so a long run of them can become a block about as wide as it is tall.
 */
function stack(
	parent: MapNode,
	children: MapNode[],
	{ spacing, columns }: LayoutOptions,
	room: (child: MapNode) => { above: number; below: number },
	slack = 0,
): { blocks: Block[]; grid: MapNode[][] } {
	const gap = siblingGap(parent, spacing);
	let firstNote = children.length;
	while (firstNote > 0) {
		const child = children[firstNote - 1];
		if (!child || child.isFolder || child.children.length > 0) break;
		firstNote--;
	}
	const isSplit = columns && children.length - firstNote > TALLEST_COLUMN;
	const blocks: Block[] = (isSplit ? children.slice(0, firstNote) : children).map((node) =>
		single(node, 0, room(node)),
	);
	const grid: MapNode[][] = [];
	if (isSplit) blocks.push(gridOf(children.slice(firstNote), gap, spacing, grid, slack));

	let height = gap * Math.max(blocks.length - 1, 0);
	for (const block of blocks) height += block.above + block.below;
	let y = -height / 2;
	for (const block of blocks) {
		block.y = y + block.above;
		y = block.y + block.below + gap;
	}
	return { blocks, grid };
}

function gridOf(notes: MapNode[], gap: number, spacing: number, grid: MapNode[][], slack: number): Block {
	let width = 0;
	let pitch = 0;
	for (const note of notes) {
		width += note.w + note.reach;
		pitch = Math.max(pitch, ownHalf(note) * 2 + gap);
	}
	const columnWidth = width / notes.length + COLUMN_GAP * spacing;
	const balanced = Math.sqrt((notes.length * columnWidth) / pitch / 1.5);
	const count = Math.max(2, Math.ceil(notes.length / Math.max(10, Math.ceil(balanced))));
	const rows = Math.ceil(notes.length / count);
	const half = (LANE * spacing + rows * pitch - gap) / 2;
	const block: Block = { y: 0, above: half, below: half, places: [] };
	let x = 0;
	for (let i = 0; i < notes.length; i += rows) {
		const column = notes.slice(i, i + rows);
		const widest = Math.max(...column.map((node) => node.w));
		column.forEach((node, row) => {
			const y = -half + LANE * spacing + (pitch - gap) / 2 + row * pitch;
			const lead = (widest - node.w) * slack;
			block.places.push({ node, x: x + lead, y, column: grid.length, lead });
		});
		grid.push(column);
		x += widest + Math.max(...column.map((node) => node.reach)) + COLUMN_GAP * spacing;
	}
	return block;
}

/** Children by the side they grow to. It depends only on their order, so opening one never makes another jump. */
function sidesOf(parent: MapNode, isTwoSided: boolean): { dir: number; children: MapNode[] }[] {
	const { children } = parent;
	if (!isTwoSided || parent.depth > 0 || children.length < 3) return [{ dir: parent.dir, children }];
	const half = Math.ceil(children.length / 2);
	return [
		{ dir: 1, children: children.slice(0, half) },
		{ dir: -1, children: children.slice(half) },
	];
}

function layoutBranches(root: MapNode, mode: 'mindmap' | 'tree', options: LayoutOptions): void {
	const isTwoSided = mode === 'mindmap';
	root.dir = 1;
	findHomes(root, isTwoSided, options);
	arrange(root, mode, options);

	const nodes: MapNode[] = [];
	const collect = (node: MapNode, x: number, y: number) => {
		node.restX = x;
		node.restY = y;
		nodes.push(node);
		for (const child of node.children) collect(child, x + child.placeX, y + child.placeY);
	};
	collect(root, 0, 0);
	if (nodes.some((node) => node.pin && node.parent)) makeRoom(nodes);

	const finish = (node: MapNode, pinX: number, pinY: number) => {
		node.placedIn = mode;
		node.tx = node.restX - pinX;
		node.ty = node.restY - pinY;
		for (const child of node.children) {
			child.placeY = child.restY - node.restY;
			finish(child, pinX + (child.pin?.[0] ?? 0), pinY + (child.pin?.[1] ?? 0));
		}
	};
	finish(root, 0, 0);
}

/**
 * The home of a node is its place with every sibling closed. Positions chosen by hand are kept
 * from there, so opening or closing a neighbor does not carry them along.
 */
function findHomes(parent: MapNode, isTwoSided: boolean, options: LayoutOptions): void {
	const edge = parent.w / 2 + levelGap(parent, options.spacing);
	for (const { dir, children } of sidesOf(parent, isTwoSided)) {
		const { blocks } = stack(parent, children, options, (child) => ({ above: ownHalf(child), below: ownHalf(child) }));
		for (const block of blocks) {
			for (const { node, x, y } of block.places) {
				node.homeX = dir * (edge + x + node.w / 2);
				node.homeY = block.y + y;
				// A main branch dragged across the center grows toward its new side.
				const canTurn = isTwoSided && parent.depth === 0 && node.pin;
				node.dir = (canTurn && Math.sign(node.homeX + (node.pin?.[0] ?? 0))) || dir;
				findHomes(node, isTwoSided, options);
			}
		}
	}
}

/** Places the children of every folder around it, from the inside out, and measures each branch. */
function arrange(parent: MapNode, mode: 'mindmap' | 'tree', options: LayoutOptions): void {
	for (const child of parent.children) arrange(child, mode, options);
	parent.grids = [];
	parent.above = parent.below = ownHalf(parent);
	if (parent.children.length === 0) return;

	const { spacing, align } = options;
	const isAligned = align !== 'free';
	const gap = siblingGap(parent, spacing);
	const edge = parent.w / 2 + levelGap(parent, spacing);
	const pinned = parent.children.filter((child) => child.pin);
	const isPlaced = (node: MapNode) => node.placedIn === mode;

	for (const { dir, children } of sidesOf(parent, mode === 'mindmap')) {
		const { blocks, grid } = stack(
			parent,
			children.filter((child) => !child.pin),
			options,
			(child) => child,
			slackBefore(align, dir),
		);
		if (grid.length > 0) parent.grids.push(grid);

		// Whoever was moved but is still in this column takes part in the stack, with the branch it holds.
		let widest = 0;
		for (const { places } of blocks) for (const { node, x } of places) widest = Math.max(widest, x + node.w + node.reach);
		const guests: Block[] = [];
		for (const node of pinned) {
			if (isAligned) {
				// How far it was taken to the sides waits for the day the alignment is turned off.
				if (node.dir === dir) guests.push(single(node, node.homeY + (node.pin?.[1] ?? 0), node));
				continue;
			}
			const x = node.homeX + (node.pin?.[0] ?? 0);
			const y = node.homeY + (node.pin?.[1] ?? 0);
			const from = dir * x - node.w / 2;
			const to = from + node.w + node.reach;
			const isNative = children.includes(node);
			if (isNative || from + node.w > 0) {
				node.placeX = x;
				node.placeY = y;
				node.column = 0;
				node.leadTarget = 0;
			}
			const reach = Math.max(widest, isNative ? node.w + node.reach : 0);
			if (from >= edge + reach + 4 || to <= edge - 4) continue;
			guests.push(single(node, y, node));
		}
		if (guests.length > 0) seat(blocks, guests, gap, isPlaced);
		const lines = isAligned ? [...blocks, ...guests] : blocks;
		if (isAligned) alignSingles(lines, slackBefore(align, dir));

		for (const block of lines) {
			for (const { node, x, y, column, lead } of block.places) {
				node.placeX = dir * (edge + x + node.w / 2);
				node.placeY = block.y + y;
				node.column = column;
				node.leadTarget = lead;
			}
		}
		let top = Math.min(0, ...blocks.map((block) => block.y - block.above));
		let bottom = Math.max(0, ...blocks.map((block) => block.y + block.below));
		// Someone taken far away does not ask the whole map for the space in between.
		for (const guest of guests.sort((a, b) => Math.abs(a.y) - Math.abs(b.y))) {
			const place = guest.places[0];
			if (place) place.node.placeY = guest.y;
			if (guest.y - guest.above > bottom + 40 * spacing || guest.y + guest.below < top - 40 * spacing) continue;
			top = Math.min(top, guest.y - guest.above);
			bottom = Math.max(bottom, guest.y + guest.below);
		}
		parent.above = Math.max(parent.above, -top);
		parent.below = Math.max(parent.below, bottom);
	}
}

/** Slides a stack apart so that everyone placed by hand fits in it without leaving their spot. */
function seat(blocks: Block[], guests: Block[], gap: number, isPlaced: (node: MapNode) => boolean): void {
	const line = blocks.slice();
	// Neighbors are compared by where they were, so opening one does not make it switch sides with a guest.
	const before = (block: Block) => {
		const place = block.places[0];
		if (!place) return block.y;
		return (isPlaced(place.node) ? place.node.placeY : place.node.homeY) - place.y;
	};
	const spots = blocks.map(before);
	for (const guest of guests.sort((a, b) => a.y - b.y)) {
		const next = spots.findIndex((y) => y > guest.y);
		const index = next < 0 ? spots.length : next;
		line.splice(index, 0, guest);
		spots.splice(index, 0, guest.y);
	}
	const settled = separate(
		line.map((block) => ({ at: block.y, weight: guests.includes(block) ? HELD : 1 })),
		line.slice(1).map((block, index) => ({
			before: index,
			after: index + 1,
			gap: (line[index]?.below ?? 0) + gap + block.above,
		})),
	);
	line.forEach((block, index) => (block.y = settled[index] ?? block.y));
}

/**
 * Last check over the whole map, for branches that were taken into the space of others.
 * Everything in the way moves up or down just enough. A branch placed by hand moves as one piece,
 * so the notes of two branches never get mixed.
 */
function makeRoom(nodes: MapNode[]): void {
	const keys = new Map<MapNode, number[]>();
	nodes.forEach((node, index) => {
		const inherited = keys.get(node.parent as MapNode)?.slice(0, -2) ?? [];
		if (node.pin && node.parent) inherited.push(node.restY + (node.below - node.above) / 2, index);
		keys.set(node, [...inherited, node.restY, index]);
	});
	const compare = (a: number[], b: number[]) => {
		for (let i = 0; i < a.length && i < b.length; i++) {
			const difference = (a[i] ?? 0) - (b[i] ?? 0);
			if (difference !== 0) return difference;
		}
		return a.length - b.length;
	};
	const line = [...nodes].sort((a, b) => compare(keys.get(a) ?? [], keys.get(b) ?? []));

	const constraints: Constraint[] = [];
	let front: { index: number; from: number; to: number; half: number }[] = [];
	line.forEach((node, index) => {
		const from = node.restX - node.w / 2 - 2 - (node.dir < 0 ? node.reach : 0);
		const to = node.restX + node.w / 2 + 2 + (node.dir > 0 ? node.reach : 0);
		const half = ownHalf(node);
		for (const other of front) {
			if (other.from < to && other.to > from) {
				constraints.push({ before: other.index, after: index, gap: other.half + half + 3 });
			}
		}
		// Anyone who meets a covered box later also meets this one, which already keeps its distance.
		front = front.filter((other) => other.from < from || other.to > to);
		front.push({ index, from, to, half });
	});
	const settled = separate(
		line.map((node) => ({
			at: node.restY,
			weight: !node.parent ? HELD * HELD : (keys.get(node)?.length ?? 0) > 2 ? HELD : 1,
		})),
		constraints,
	);
	line.forEach((node, index) => (node.restY = node.parent ? (settled[index] ?? node.restY) : 0));
}

function clearColumns(node: MapNode): void {
	node.placedIn = null;
	node.grids = [];
	node.column = 0;
	node.leadTarget = 0;
	for (const child of node.children) clearColumns(child);
}

function arcOf(node: MapNode, spacing: number): number {
	if (node.children.length === 0 && !node.isFolder) {
		return Math.max(node.badge + 6, node.fontSize * 1.55) * spacing;
	}
	return Math.max(node.badge + 22, Math.min(node.textWidth, 130) + 14) * spacing;
}

function weigh(node: MapNode, spacing: number): number {
	let total = 0;
	for (const child of node.children) total += weigh(child, spacing);
	node.span = Math.max(total, arcOf(node, spacing));
	return node.span;
}

function layoutRadial(root: MapNode, spacing: number): void {
	weigh(root, spacing);
	const rings: { node: MapNode; from: number; size: number }[][] = [];

	const assign = (node: MapNode, from: number, size: number, depth: number) => {
		node.angle = from + size / 2;
		(rings[depth] ??= []).push({ node, from, size });
		const total = node.children.reduce((sum, child) => sum + child.span, 0);
		if (total === 0) return;
		// Small branches stay compact around their parent instead of stretching over the slice.
		const used = depth === 0 ? size : size * Math.min(1, (total / node.span) * 1.05);
		let cursor = from + (size - used) / 2;
		for (const child of node.children) {
			const slice = (child.span / total) * used;
			assign(child, cursor, slice, depth + 1);
			cursor += slice;
		}
	};
	assign(root, -Math.PI / 2, TAU, 0);

	let radius = 0;
	rings.forEach((ring, depth) => {
		if (depth > 0) {
			let needed = radius + (depth === 1 ? 170 : 150) * spacing;
			for (const { node, size } of ring) needed = Math.max(needed, arcOf(node, spacing) / size);
			radius = needed;
		}
		for (const { node } of ring) {
			node.tx = Math.cos(node.angle) * radius;
			node.ty = Math.sin(node.angle) * radius;
			node.dir = Math.cos(node.angle) >= 0 ? 1 : -1;
		}
	});
}

/** Room a folder needs so its children fit in a ring around it. */
function ringRadius(node: MapNode, spacing: number): number {
	let around = 0;
	for (const child of node.children) around += child.badge + 14;
	return Math.max(node.radius + 34, around / TAU) * spacing;
}

function prepareOrganic(node: MapNode, spacing: number): void {
	const ring = ringRadius(node, spacing);
	for (const child of node.children) {
		child.linkLength =
			child.children.length > 0
				? ring * 0.7 + ringRadius(child, spacing) + 36 * spacing
				: ring + child.radius;
		prepareOrganic(child, spacing);
	}
}

export interface Bounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

/** Resting position of a node: layout target plus every manual displacement above it. */
export function restingPosition(node: MapNode, mode: LayoutMode): { x: number; y: number } {
	if (mode === 'organic') return { x: node.x, y: node.y };
	let x = node.tx;
	let y = node.ty;
	for (let item: MapNode | null = node; item; item = item.parent) {
		if (!item.pin) continue;
		x += item.pin[0];
		y += item.pin[1];
	}
	return { x, y };
}

/** Where a node goes without its own displacement, which is what a manual position is measured from. */
export function homePosition(node: MapNode, mode: LayoutMode): { x: number; y: number } {
	if (!node.parent) return { x: 0, y: 0 };
	const { x, y } = restingPosition(node.parent, mode);
	const isStacked = node.placedIn === mode;
	return {
		x: x + (isStacked ? node.homeX : node.tx - node.parent.tx),
		y: y + (isStacked ? node.homeY : node.ty - node.parent.ty),
	};
}

export function boundsOf(nodes: Iterable<MapNode>, mode: LayoutMode): Bounds | null {
	const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (const node of nodes) {
		const { x, y } = restingPosition(node, mode);
		let halfW = node.w / 2;
		let halfH = node.h / 2;
		if (node.labelBelow) {
			const label = Math.min(node.textWidth, 180);
			halfW = Math.max(halfW, mode === 'radial' ? label : label / 2);
			halfH += mode === 'radial' ? label / 2 : node.fontSize * 1.6;
		}
		bounds.minX = Math.min(bounds.minX, x - halfW);
		bounds.maxX = Math.max(bounds.maxX, x + halfW);
		bounds.minY = Math.min(bounds.minY, y - halfH);
		bounds.maxY = Math.max(bounds.maxY, y + halfH);
	}
	return Number.isFinite(bounds.minX) ? bounds : null;
}
