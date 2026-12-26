import type { MapNode } from '../core/node';
import { mix, type RGB, toHex } from './color';
import type { Theme } from './theme';

const PAD_X = 15;
const PAD_Y = 8;
/** Room around the circles of the round layouts. */
const PAD_ROUND = 17;
/** The layer is drawn small and then stretched, which is faster and softens the edges. */
const DETAIL = 0.5;

/** The items of a folder on one side of it, or a single one that was taken elsewhere. */
export interface Region {
	branch: MapNode;
	parent: MapNode;
	dir: number;
	top: number;
	bottom: number;
	/** Edges closest to the parent and farthest from it. */
	near: number;
	far: number;
}

/** Areas of a map laid out in columns. Parents come before their children. */
export function regionsOf(nodes: MapNode[], isFree: boolean, outside: (node: MapNode) => number): Region[] {
	const branches = new Map<MapNode, MapNode>();
	const regions = new Map<string, Region>();
	for (const node of nodes) {
		const parent = node.dying ? node.exitTo : node.parent;
		if (!parent || node.delay > 0) continue;
		const branch = parent.parent ? branches.get(parent) : node;
		if (!branch) continue;
		branches.set(node, branch);
		// Loose notes beside the main branches belong to no one.
		if (!branch.isFolder || node === branch) continue;
		const size = Math.max(Math.min(node.scale, 1), 0);
		const half = (node.w / 2) * size;
		const { dir } = node;
		const inner = node.x - dir * half;
		const outer = node.x + dir * (half + outside(node) * size);
		const isAway = isFree && node.pin !== null;
		const key = `${parent.id}|${dir}|${isAway ? node.id : ''}`;
		const top = node.y - (node.h / 2 + node.halo) * size;
		const bottom = node.y + (node.h / 2 + node.halo) * size;
		const region = regions.get(key);
		if (!region) {
			regions.set(key, { branch, parent, dir, top, bottom, near: inner, far: outer });
			continue;
		}
		region.top = Math.min(region.top, top);
		region.bottom = Math.max(region.bottom, bottom);
		region.near = dir > 0 ? Math.min(region.near, inner) : Math.max(region.near, inner);
		region.far = dir > 0 ? Math.max(region.far, outer) : Math.min(region.far, outer);
	}
	return [...regions.values()];
}

export interface RegionInput {
	nodes: MapNode[];
	theme: Theme;
	isStacked: boolean;
	/** Whether nodes keep the places chosen by hand. */
	isFree: boolean;
	spacing: number;
	strength: number;
	camera: { x: number; y: number; zoom: number; width: number; height: number };
	/** Width of the count beside a node. */
	outside: (node: MapNode) => number;
}

/** A soft area of color behind each main branch. */
export class RegionLayer {
	private canvas: HTMLCanvasElement | null = null;

	/** Expects a context that measures in pixels of the page. */
	draw(target: CanvasRenderingContext2D, input: RegionInput): void {
		const { camera, theme, nodes, isStacked, strength } = input;
		const width = Math.ceil(camera.width * DETAIL);
		const height = Math.ceil(camera.height * DETAIL);
		const canvas = (this.canvas ??= createEl('canvas'));
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		const ctx = canvas.getContext('2d');
		if (!ctx || width === 0 || height === 0) return;
		const zoom = camera.zoom * DETAIL;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, width, height);
		ctx.setTransform(zoom, 0, 0, zoom, width / 2 - camera.x * zoom, height / 2 - camera.y * zoom);

		// Everything here is opaque, so pieces of the same area never add up. The whole layer is faded at once.
		const toneOf = (branch: MapNode): string => {
			const color: RGB = branch.rgb ?? theme.muted;
			return toHex(mix(theme.background, color, Math.min(branch.focus, 1)));
		};
		if (isStacked) this.drawStacked(ctx, input, toneOf);
		else this.drawRound(ctx, nodes, toneOf);

		target.save();
		target.globalAlpha = strength;
		target.imageSmoothingEnabled = true;
		target.drawImage(canvas, 0, 0, width / DETAIL, height / DETAIL);
		target.restore();
	}

	private drawStacked(
		ctx: CanvasRenderingContext2D,
		{ nodes, isFree, spacing, outside }: RegionInput,
		toneOf: (branch: MapNode) => string,
	): void {
		const padY = PAD_Y * Math.min(spacing, 1.4);
		for (const { branch, parent, dir, top, bottom, near, far } of regionsOf(nodes, isFree, outside)) {
			const startX = parent.x + (dir * parent.w * parent.scale) / 2;
			const half = (parent.h / 2) * parent.scale + padY;
			const endX = far + dir * PAD_X;
			const corner = Math.min(16, (bottom - top) / 2 + padY, Math.abs(endX - near) / 2);
			const middle = (startX + near) / 2;
			ctx.fillStyle = toneOf(branch);
			// Opens from the folder to its items, like a funnel.
			ctx.beginPath();
			ctx.moveTo(startX, parent.y - half);
			ctx.bezierCurveTo(middle, parent.y - half, middle, top - padY, near, top - padY);
			ctx.lineTo(endX - dir * corner, top - padY);
			ctx.quadraticCurveTo(endX, top - padY, endX, top - padY + corner);
			ctx.lineTo(endX, bottom + padY - corner);
			ctx.quadraticCurveTo(endX, bottom + padY, endX - dir * corner, bottom + padY);
			ctx.lineTo(near, bottom + padY);
			ctx.bezierCurveTo(middle, bottom + padY, middle, parent.y + half, startX, parent.y + half);
			ctx.fill();
		}
		for (const node of nodes) {
			if (node.parent?.parent !== null || !node.isFolder || node.delay > 0) continue;
			// The count beside a closed folder is part of it.
			const extra = outside(node) * node.scale;
			const w = node.w * node.scale + extra + PAD_X * 2;
			const h = (node.h + node.halo * 2) * node.scale + padY * 2;
			ctx.fillStyle = toneOf(node);
			ctx.beginPath();
			ctx.roundRect(node.x + (node.dir * extra) / 2 - w / 2, node.y - h / 2, w, h, Math.min(h / 2, 22));
			ctx.fill();
		}
	}

	private drawRound(ctx: CanvasRenderingContext2D, nodes: MapNode[], toneOf: (branch: MapNode) => string): void {
		const branches = new Map<MapNode, MapNode>();
		const members = new Map<MapNode, MapNode[]>();
		for (const node of nodes) {
			const parent = node.dying ? node.exitTo : node.parent;
			if (!parent || node.delay > 0) continue;
			const branch = parent.parent ? branches.get(parent) : node;
			if (!branch) continue;
			branches.set(node, branch);
			if (!branch.isFolder) continue;
			const list = members.get(branch);
			if (list) list.push(node);
			else members.set(branch, [node]);
		}
		ctx.lineCap = ctx.lineJoin = 'round';
		ctx.lineWidth = PAD_ROUND * 2.4;
		for (const [branch, list] of members) {
			ctx.strokeStyle = ctx.fillStyle = toneOf(branch);
			ctx.beginPath();
			for (const node of list) {
				const parent = node.dying ? node.exitTo : node.parent;
				if (!parent || node === branch) continue;
				ctx.moveTo(parent.x, parent.y);
				ctx.lineTo(node.x, node.y);
			}
			ctx.stroke();
			ctx.beginPath();
			for (const node of list) {
				const radius = (node.badge / 2 + PAD_ROUND) * Math.max(Math.min(node.scale, 1), 0);
				ctx.moveTo(node.x + radius, node.y);
				ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
			}
			ctx.fill();
		}
	}
}
