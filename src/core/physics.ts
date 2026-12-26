import type { LayoutMode } from '../settings/settings';
import type { MapNode } from './node';

export interface PhysicsInput {
	/** Parents always come before their children. */
	order: MapNode[];
	dying: MapNode[];
	mode: LayoutMode;
	/** 0 is firm, 1 is very springy. */
	bounce: number;
	idleMotion: boolean;
	dragged: MapNode | null;
	/** Where the pointer holds the dragged node, in world units. */
	dragX: number;
	dragY: number;
	time: number;
}

const STEP = 1 / 120;
/** How far nodes feel each other in the organic simulation, and the grid used to find them. */
const REACH = 170;
const CELL = REACH / 3;
/** Neighbors compared one by one before a crowded spot is sampled. */
const CROWD = 96;
/** Limits per step in the organic simulation, in world units. */
const MAX_SPEED = 60;
const MAX_PUSH = 26;
/** Above this many nodes, the organic simulation advances once per frame. */
const LARGE = 1200;

interface Cell {
	cx: number;
	cy: number;
	/** Average position of the nodes inside. */
	x: number;
	y: number;
	nodes: MapNode[];
}

/** Moves nodes toward their targets with springs, or runs the organic simulation. */
export class Physics {
	/** Remaining energy of the organic simulation. */
	heat = 0;
	private leftover = 0;

	reheat(amount = 1): void {
		this.heat = Math.max(this.heat, amount);
	}

	/** Advances the simulation. Returns whether anything is still moving. */
	step(dt: number, input: PhysicsInput): boolean {
		this.leftover = Math.min(this.leftover + dt, 0.05);
		let steps = 0;
		while (this.leftover >= STEP) {
			this.leftover -= STEP;
			if (input.mode === 'organic') {
				// The organic simulation is tuned for 60 steps per second.
				if (steps === 0 || (steps % 2 === 0 && input.order.length < LARGE)) this.organicStep(input);
			} else {
				this.springStep(input);
			}
			steps++;
		}
		const eased = this.ease(dt, input);
		return eased || this.isMoving(input);
	}

	/** Skips the animation, for reduced motion and for the first frame. */
	settle(input: PhysicsInput): void {
		if (input.mode === 'organic') {
			// Nothing is on screen yet, so every branch can start on its own side of the center.
			for (const node of input.order) {
				if (!node.parent || node.pin) continue;
				node.x = node.parent.x + Math.cos(node.angle) * node.linkLength;
				node.y = node.parent.y + Math.sin(node.angle) * node.linkLength;
			}
			this.heat = 0.6;
			// A huge map shows up right away and finishes settling on screen.
			const limit = performance.now() + 250;
			for (let i = 0; i < 160 && performance.now() < limit; i++) this.organicStep(input);
			if (input.order.length < LARGE) this.heat = Math.min(this.heat, 0.08);
		} else {
			for (const node of input.order) {
				const target = this.springTarget(node, input);
				node.x = target.x;
				node.y = target.y;
				node.vx = 0;
				node.vy = 0;
			}
		}
		for (const node of input.order) {
			node.scale = 1;
			node.scaleVelocity = 0;
			node.delay = 0;
			node.lead = node.leadTarget;
		}
	}

	private springTarget(node: MapNode, input: PhysicsInput): { x: number; y: number } {
		let x = node.tx;
		let y = node.ty;
		// Following the parent's live position makes branches trail behind like a cloth.
		if (node.parent) {
			x += node.parent.x - node.parent.tx;
			y += node.parent.y - node.parent.ty;
		}
		if (node.pin) {
			x += node.pin[0];
			y += node.pin[1];
		}
		if (input.idleMotion && node.parent) {
			x += Math.sin(input.time * 0.7 + node.phase) * 1.1;
			y += Math.cos(input.time * 0.55 + node.phase * 1.7) * 1.4;
		}
		return { x, y };
	}

	private springStep(input: PhysicsInput): void {
		const omega = 15 - input.bounce * 3;
		const stiffness = omega * omega;
		const damping = 2 * omega * (1 - input.bounce * 0.62);

		// Mind map and tree already come with room around whatever was moved.
		if (input.mode === 'radial') this.pushNeighbors(input, stiffness);
		for (const node of input.order) {
			if (node === input.dragged) {
				this.followPointer(node, input);
				continue;
			}
			if (node.delay > 0 && node.parent) {
				node.x = node.parent.x;
				node.y = node.parent.y;
				continue;
			}
			const target = this.springTarget(node, input);
			node.vx += ((target.x - node.x) * stiffness - node.vx * damping + node.fx) * STEP;
			node.vy += ((target.y - node.y) * stiffness - node.vy * damping + node.fy) * STEP;
			node.x += node.vx * STEP;
			node.y += node.vy * STEP;
		}
	}

	private followPointer(node: MapNode, input: PhysicsInput): void {
		const ease = 1 - Math.exp(-STEP * 42);
		const dx = (input.dragX - node.x) * ease;
		const dy = (input.dragY - node.y) * ease;
		node.x += dx;
		node.y += dy;
		node.vx = dx / STEP;
		node.vy = dy / STEP;
	}

	/**
	 * Nodes placed by hand gently push whatever they overlap. A pushed node pushes its own
	 * neighbors in turn, so making room in one place never piles nodes up in another.
	 * A node still being dragged pushes nothing, or the folder it is aimed at would run away.
	 */
	private pushNeighbors(input: PhysicsInput, stiffness: number): void {
		const pushers: MapNode[] = [];
		for (const node of input.order) {
			node.fx = 0;
			node.fy = 0;
			if (node.pushed > 0) node.pushed -= STEP;
			const active = node.pin !== null || node.pushed > 0;
			if (active && node !== input.dragged && node.parent && pushers.length < 80) pushers.push(node);
		}
		for (const pusher of pushers) {
			const isHeld = pusher.pin !== null;
			const margin = isHeld ? 8 : 3;
			for (const node of input.order) {
				if (node === pusher || node.pin || node === input.dragged || !node.parent) continue;
				const dy = node.y - pusher.y;
				const overlapY = (node.h + pusher.h) / 2 + margin - Math.abs(dy);
				if (overlapY <= 0) continue;
				const dx = node.x - pusher.x;
				const overlapX = (node.w + pusher.w) / 2 + margin - Math.abs(dx);
				if (overlapX <= 0) continue;
				if (pusher.contains(node) || node.contains(pusher)) continue;
				const strength = stiffness * (isHeld ? 4 : 2);
				// Columns of names read better when nodes make room vertically.
				if (overlapX * 1.6 < overlapY) node.fx += (dx < 0 ? -1 : 1) * overlapX * strength;
				else node.fy += (dy < 0 ? -1 : 1) * overlapY * strength;
				node.pushed = 0.25;
			}
		}
	}

	private organicStep(input: PhysicsInput): void {
		if (input.dragged) this.heat = Math.max(this.heat, 0.35);
		else if (input.idleMotion) this.heat = Math.max(this.heat, 0.03);
		if (this.heat < 0.004) {
			for (const node of input.order) node.vx = node.vy = 0;
			return;
		}
		this.heat *= 0.985;
		const heat = this.heat;
		const { order } = input;

		for (const node of order) {
			const { parent } = node;
			if (!parent) continue;
			const dx = node.x - parent.x || 0.01;
			const dy = node.y - parent.y || 0.01;
			const distance = Math.hypot(dx, dy);
			// Coming from a tall mind map, a branch can start tens of screens away. It glides back
			// at its own pace, because the simulation cools down before springs could bring it.
			const farthest = node.linkLength * 4 + 200;
			if (distance > farthest && !node.pin && !parent.pin && node !== input.dragged && parent !== input.dragged) {
				const back = 0.14 * (1 - farthest / distance);
				node.x -= dx * back;
				node.y -= dy * back;
			}
			const pull = ((Math.min(distance, farthest) - node.linkLength) / distance) * heat * 0.7;
			const share = 1 / (1 + node.children.length * 0.35);
			node.vx -= dx * pull * Math.max(share, 0.25);
			node.vy -= dy * pull * Math.max(share, 0.25);
			parent.vx += dx * pull * 0.06;
			parent.vy += dy * pull * 0.06;
			// A light pull outward keeps branches from folding back over their own parent.
			const grand = parent.parent;
			if (grand) {
				const gx = parent.x - grand.x;
				const gy = parent.y - grand.y;
				const reach = Math.hypot(gx, gy) || 1;
				node.vx += (gx / reach) * heat * 1.1;
				node.vy += (gy / reach) * heat * 1.1;
			}
		}

		this.fanOut(order, heat);
		this.repelFolders(order, heat);
		this.repelNearby(order, heat);

		for (const node of order) {
			if (node === input.dragged) {
				node.x = input.dragX;
				node.y = input.dragY;
				node.vx = node.vy = 0;
				continue;
			}
			if (!node.parent) {
				node.x += (0 - node.x) * 0.12;
				node.y += (0 - node.y) * 0.12;
				node.vx = node.vy = 0;
				continue;
			}
			if (node.pin) {
				node.x += (node.pin[0] - node.x) * 0.2;
				node.y += (node.pin[1] - node.y) * 0.2;
				node.vx = node.vy = 0;
				continue;
			}
			node.vx = (node.vx - node.x * 0.0012 * heat) * 0.62;
			node.vy = (node.vy - node.y * 0.0012 * heat) * 0.62;
			const speed = Math.hypot(node.vx, node.vy);
			if (speed > MAX_SPEED) {
				node.vx *= MAX_SPEED / speed;
				node.vy *= MAX_SPEED / speed;
			}
			node.x += node.vx;
			node.y += node.vy;
		}
	}

	/** While the map is new, folders turn toward their radial angle, so branches do not cross. */
	private fanOut(order: MapNode[], heat: number): void {
		const strength = (heat - 0.6) * 0.18;
		if (strength <= 0) return;
		for (const node of order) {
			if (!node.parent || (node.children.length === 0 && node.depth > 1)) continue;
			const reach = Math.hypot(node.tx, node.ty);
			if (reach < 1) continue;
			const distance = Math.hypot(node.x, node.y);
			node.vx += ((node.tx / reach) * distance - node.x) * strength;
			node.vy += ((node.ty / reach) * distance - node.y) * strength;
		}
	}

	/** Open folders repel each other at any distance so branches fan out. */
	private repelFolders(order: MapNode[], heat: number): void {
		const hubs = order.filter((node) => node.children.length > 0);
		const limit = Math.min(hubs.length, 400);
		// With hundreds of open folders the pushes add up and the map would become mostly empty.
		const share = Math.min(1, 40 / hubs.length);
		for (let i = 0; i < limit; i++) {
			const a = hubs[i];
			if (!a) continue;
			for (let j = i + 1; j < limit; j++) {
				const b = hubs[j];
				if (!b) continue;
				const dx = b.x - a.x || 0.1;
				const dy = b.y - a.y || 0.1;
				const squared = Math.max(dx * dx + dy * dy, 900);
				const charge = 26 * share * Math.sqrt((4 + a.children.length) * (4 + b.children.length));
				const force = (charge * heat * 9) / squared;
				a.vx -= dx * force;
				a.vy -= dy * force;
				b.vx += dx * force;
				b.vy += dy * force;
			}
		}
	}

	/**
	 * Keeps nodes apart. Close neighbors are compared one by one, farther groups count as a
	 * single point, and crowded spots are sampled, so the cost grows with the number of nodes
	 * instead of its square, even while a big folder is still bursting open.
	 */
	private repelNearby(order: MapNode[], heat: number): void {
		const grid = new Map<number, Cell>();
		const keyOf = (cx: number, cy: number) => (cx + 50000) * 100003 + (cy + 50000);
		for (const node of order) {
			const cx = Math.floor(node.x / CELL);
			const cy = Math.floor(node.y / CELL);
			const key = keyOf(cx, cy);
			let cell = grid.get(key);
			if (!cell) grid.set(key, (cell = { cx, cy, x: 0, y: 0, nodes: [] }));
			cell.nodes.push(node);
			cell.x += node.x;
			cell.y += node.y;
		}
		for (const cell of grid.values()) {
			cell.x /= cell.nodes.length;
			cell.y /= cell.nodes.length;
		}

		const near: MapNode[] = [];
		for (const cell of grid.values()) {
			near.length = 0;
			let pushX = 0;
			let pushY = 0;
			for (let ox = -3; ox <= 3; ox++) {
				for (let oy = -3; oy <= 3; oy++) {
					const other = grid.get(keyOf(cell.cx + ox, cell.cy + oy));
					if (!other) continue;
					if (Math.abs(ox) <= 1 && Math.abs(oy) <= 1) {
						for (const node of other.nodes) near.push(node);
						continue;
					}
					const dx = cell.x - other.x;
					const dy = cell.y - other.y;
					const distance = Math.hypot(dx, dy) || 0.1;
					if (distance > REACH) continue;
					const falloff = 1 - distance / REACH;
					const force = (falloff * falloff * 5.5 * heat * other.nodes.length) / distance;
					pushX += dx * force;
					pushY += dy * force;
				}
			}
			const stride = Math.ceil(near.length / CROWD);
			let offset = 0;
			for (const node of cell.nodes) {
				let fx = pushX;
				let fy = pushY;
				offset = (offset + 1) % stride;
				for (let i = offset; i < near.length; i += stride) {
					const other = near[i];
					if (!other || other === node) continue;
					const dx = node.x - other.x || node.phase - other.phase;
					const dy = node.y - other.y || 0.1;
					const distance = Math.sqrt(dx * dx + dy * dy) || 0.1;
					if (distance > REACH) continue;
					const falloff = 1 - distance / REACH;
					let force = falloff * falloff * 5.5 * heat * stride;
					const overlap = node.radius + other.radius + 9 - distance;
					if (overlap > 0) force += overlap * 0.22;
					fx += (dx / distance) * force;
					fy += (dy / distance) * force;
				}
				// In a crowd the pushes add up, and without a ceiling nodes would be shot away.
				const push = Math.hypot(fx, fy);
				const ease = push > MAX_PUSH ? MAX_PUSH / push : 1;
				node.vx += fx * ease;
				node.vy += fy * ease;
			}
		}
	}

	/** Appearance: entrance pop, hover, emphasis and the attention ring. */
	private ease(dt: number, input: PhysicsInput): boolean {
		let active = false;
		const quick = 1 - Math.exp(-dt * 16);
		const soft = 1 - Math.exp(-dt * 10);
		const small = Math.min(dt, 1 / 30);

		for (const node of input.order) {
			if (node.delay > 0) {
				node.delay -= dt;
				node.lead = node.leadTarget;
				active = true;
				continue;
			}
			if (node.scale !== 1 || node.scaleVelocity !== 0) {
				node.scaleVelocity += ((1 - node.scale) * 210 - node.scaleVelocity * (24 - input.bounce * 9)) * small;
				node.scale += node.scaleVelocity * small;
				if (Math.abs(1 - node.scale) < 0.002 && Math.abs(node.scaleVelocity) < 0.02) {
					node.scale = 1;
					node.scaleVelocity = 0;
				}
				active = true;
			}
			active = approach(node, 'hover', node.hoverTarget, quick) || active;
			active = approach(node, 'focus', node.focusTarget, soft) || active;
			active = approach(node, 'labelAlpha', node.labelVisible ? 1 : 0, soft) || active;
			active = approach(node, 'lead', node.leadTarget, soft) || active;
			active = approach(node, 'balloonAlpha', node.balloonTarget, soft) || active;
			if (node.pulse > 0) {
				node.pulse = Math.max(0, node.pulse - dt / 1.6);
				active = true;
			}
		}
		for (let i = input.dying.length - 1; i >= 0; i--) {
			const node = input.dying[i];
			if (!node) continue;
			active = true;
			node.scale += (0 - node.scale) * quick;
			if (node.exitTo) {
				node.x += (node.exitTo.x - node.x) * soft;
				node.y += (node.exitTo.y - node.y) * soft;
			}
			if (node.scale < 0.03) input.dying.splice(i, 1);
		}
		return active;
	}

	private isMoving(input: PhysicsInput): boolean {
		if (input.dragged || input.idleMotion) return true;
		if (input.mode === 'organic') return this.heat >= 0.004;
		for (const node of input.order) {
			if (Math.abs(node.vx) + Math.abs(node.vy) > 0.6) return true;
			const target = this.springTarget(node, input);
			if (node.fx === 0 && node.fy === 0) {
				if (Math.abs(target.x - node.x) + Math.abs(target.y - node.y) > 0.15) return true;
			}
		}
		return false;
	}
}

function approach(
	node: MapNode,
	key: 'hover' | 'focus' | 'labelAlpha' | 'lead' | 'balloonAlpha',
	target: number,
	rate: number,
): boolean {
	const difference = target - node[key];
	if (difference === 0) return false;
	if (Math.abs(difference) < 0.004) {
		node[key] = target;
		return false;
	}
	node[key] += difference * rate;
	return true;
}
