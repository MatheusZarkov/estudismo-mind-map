import type { Bounds } from '../core/layout';

const MIN_ZOOM = 0.06;
const MAX_ZOOM = 4;
export interface Point {
	x: number;
	y: number;
}

export interface Insets {
	right: number;
	bottom: number;
}

/** What part of the map is on screen. Movement is always eased. */
export class Camera {
	/** World point at the center of the view. */
	x = 0;
	y = 0;
	zoom = 1;
	width = 1;
	height = 1;
	/** Space taken by buttons on each side, in screen pixels. */
	insets: Insets = { right: 0, bottom: 0 };

	private targetZoom = 1;
	private anchor: { screen: Point; world: Point } | null = null;
	private velocity: Point = { x: 0, y: 0 };
	private flight: { x: number; y: number; zoom: number } | null = null;
	private flightVelocity = { x: 0, y: 0, zoom: 0 };

	toWorld(screenX: number, screenY: number): Point {
		return {
			x: (screenX - this.width / 2) / this.zoom + this.x,
			y: (screenY - this.height / 2) / this.zoom + this.y,
		};
	}

	toScreen(worldX: number, worldY: number): Point {
		return {
			x: (worldX - this.x) * this.zoom + this.width / 2,
			y: (worldY - this.y) * this.zoom + this.height / 2,
		};
	}

	/** Moves the world with the pointer. */
	panBy(dx: number, dy: number): void {
		this.halt();
		this.x -= dx / this.zoom;
		this.y -= dy / this.zoom;
	}

	/** Keeps gliding after a flick. Velocity in screen pixels per second. */
	fling(vx: number, vy: number): void {
		if (Math.hypot(vx, vy) < 60) return;
		this.velocity = { x: vx, y: vy };
	}

	halt(): void {
		this.velocity = { x: 0, y: 0 };
		this.flight = null;
		this.flightVelocity = { x: 0, y: 0, zoom: 0 };
		this.anchor = null;
		this.targetZoom = this.zoom;
	}

	/** Zooms keeping the given screen point still. */
	zoomAt(screenX: number, screenY: number, factor: number, instant = false): void {
		this.velocity = { x: 0, y: 0 };
		if (this.flight) this.halt();
		this.targetZoom = clamp(this.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
		this.anchor = {
			screen: { x: screenX, y: screenY },
			world: this.toWorld(screenX, screenY),
		};
		if (instant) {
			this.zoom = this.targetZoom;
			this.holdAnchor();
		}
	}

	flyTo(x: number, y: number, zoom = this.zoom): void {
		this.velocity = { x: 0, y: 0 };
		this.anchor = null;
		this.flight = { x, y, zoom: Math.log(clamp(zoom, MIN_ZOOM, MAX_ZOOM)) };
	}

	jumpTo(x: number, y: number, zoom: number): void {
		this.halt();
		this.x = x;
		this.y = y;
		this.zoom = this.targetZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
	}

	/** Moves everything at once without a visible change, when world coordinates shift. */
	rebase(dx: number, dy: number): void {
		this.x += dx;
		this.y += dy;
		if (this.flight) {
			this.flight.x += dx;
			this.flight.y += dy;
		}
		if (this.anchor) {
			this.anchor.world.x += dx;
			this.anchor.world.y += dy;
		}
	}

	/** Small screens have no room to waste on margins. */
	private get margin(): number {
		return Math.min(60, Math.min(this.width, this.height) * 0.07);
	}

	frameFor(bounds: Bounds, padding = this.margin, maxZoom = 1.15): { x: number; y: number; zoom: number } {
		const width = Math.max(bounds.maxX - bounds.minX, 1);
		const height = Math.max(bounds.maxY - bounds.minY, 1);
		const zoom = Math.min(
			Math.max(this.width - padding * 2 - this.insets.right, 80) / width,
			Math.max(this.height - padding * 2 - this.insets.bottom, 80) / height,
			maxZoom,
		);
		const finalZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
		return {
			x: (bounds.minX + bounds.maxX) / 2 + this.insets.right / 2 / finalZoom,
			y: (bounds.minY + bounds.maxY) / 2 + this.insets.bottom / 2 / finalZoom,
			zoom: finalZoom,
		};
	}

	/** Moves just enough to bring the bounds into view. */
	reveal(bounds: Bounds, padding = Math.min(48, this.margin)): void {
		const fit = this.frameFor(bounds, padding, this.zoom);
		const halfW = this.width / 2 / fit.zoom - padding / fit.zoom;
		const halfH = this.height / 2 / fit.zoom - padding / fit.zoom;
		const x = clampRange(this.x, bounds.maxX - halfW + this.insets.right / fit.zoom, bounds.minX + halfW);
		const y = clampRange(this.y, bounds.maxY - halfH + this.insets.bottom / fit.zoom, bounds.minY + halfH);
		if (Math.abs(x - this.x) + Math.abs(y - this.y) < 1 && fit.zoom >= this.zoom * 0.999) return;
		this.flyTo(x, y, fit.zoom);
	}

	step(dt: number): boolean {
		let moving = false;
		if (this.flight) {
			// Critically damped: leaves and arrives softly, never overshoots.
			const current = Math.log(this.zoom);
			[this.x, this.flightVelocity.x] = damp(this.x, this.flight.x, this.flightVelocity.x, dt);
			[this.y, this.flightVelocity.y] = damp(this.y, this.flight.y, this.flightVelocity.y, dt);
			const [zoom, speed] = damp(current, this.flight.zoom, this.flightVelocity.zoom, dt);
			this.zoom = this.targetZoom = Math.exp(zoom);
			this.flightVelocity.zoom = speed;
			const distance = Math.hypot(this.x - this.flight.x, this.y - this.flight.y) * this.zoom;
			if (distance < 0.2 && Math.abs(zoom - this.flight.zoom) < 0.0005) {
				this.x = this.flight.x;
				this.y = this.flight.y;
				this.halt();
			}
			moving = true;
		}
		if (this.anchor) {
			const from = Math.log(this.zoom);
			const to = Math.log(this.targetZoom);
			const next = from + (to - from) * (1 - Math.exp(-dt * 20));
			this.zoom = Math.exp(next);
			this.holdAnchor();
			if (Math.abs(to - next) < 0.0008) {
				this.zoom = this.targetZoom;
				this.holdAnchor();
				this.anchor = null;
			}
			moving = true;
		}
		if (this.velocity.x !== 0 || this.velocity.y !== 0) {
			this.x -= (this.velocity.x * dt) / this.zoom;
			this.y -= (this.velocity.y * dt) / this.zoom;
			const decay = Math.exp(-dt * 4.6);
			this.velocity.x *= decay;
			this.velocity.y *= decay;
			if (Math.hypot(this.velocity.x, this.velocity.y) < 6) this.velocity = { x: 0, y: 0 };
			moving = true;
		}
		return moving;
	}

	private holdAnchor(): void {
		if (!this.anchor) return;
		const { screen, world } = this.anchor;
		this.x = world.x - (screen.x - this.width / 2) / this.zoom;
		this.y = world.y - (screen.y - this.height / 2) / this.zoom;
	}
}

function damp(current: number, target: number, velocity: number, dt: number): [number, number] {
	const omega = 9;
	const offset = current - target;
	const decay = Math.exp(-omega * dt);
	const temp = (velocity + omega * offset) * dt;
	return [target + (offset + temp) * decay, (velocity - omega * temp) * decay];
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function clampRange(value: number, a: number, b: number): number {
	return a <= b ? clamp(value, a, b) : (a + b) / 2;
}
