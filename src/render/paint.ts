import type { SkinName } from '../settings/settings';
import { contrastOn, mix, type RGB, rgba, toHex } from './color';
import { noise } from './routes';
import type { Theme } from './theme';

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

export interface Brush {
	ctx: CanvasRenderingContext2D;
	skin: SkinName;
	theme: Theme;
	color: RGB;
	/** Where `color` is easing to. Icons are tinted once for each color, so they skip the tones along the way. */
	settled: RGB;
	hover: number;
	/** Keeps the shaky lines of each node always the same. */
	seed: number;
	/** Size of one unit, for boxes that stay the same size on screen. */
	unit: number;
}

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
	radius: number;
}

/** Corners that suit each skin. */
export function radiusFor(skin: SkinName, isMain: boolean, h: number): number {
	if (skin === 'blueprint') return Math.min(h / 2, 2);
	if (skin === 'glass' && !isMain) return Math.min(h / 2, 11);
	return isMain ? h / 2 : Math.min(h / 2, 9);
}

/** Box of a main branch. Returns the color for what goes inside. */
export function paintMain(brush: Brush, box: Box): RGB {
	const { ctx, skin, theme, color, hover, unit } = brush;
	const { background, text } = theme;
	switch (skin) {
		case 'neon':
			glow(brush, box, 1);
			fill(brush, box, toHex(mix(background, color, 0.17 + hover * 0.12)));
			stroke(brush, box, toHex(mix(color, WHITE, 0.3)), 2);
			return mix(brush.settled, WHITE, 0.74);
		case 'paper':
			// Watercolor that does not quite follow the pen.
			fill(brush, { ...box, x: box.x + 2 * unit, y: box.y + 1.5 * unit }, toHex(mix(background, color, 0.5 + hover * 0.15)));
			ctx.shadowColor = 'transparent';
			sketch(brush, box, toHex(mix(text, color, 0.3)), 1.4, 0);
			sketch(brush, box, rgba(mix(text, color, 0.3), 0.55), 0.9, 40);
			return text;
		case 'blueprint':
			fill(brush, box, toHex(mix(background, color, 0.24 + hover * 0.15)));
			ctx.shadowColor = 'transparent';
			stroke(brush, box, toHex(color), 1.8);
			drawTicks(brush, box);
			return text;
		case 'glass':
			drawPane(brush, box, 0.62 + hover * 0.12);
			return contrastOn(mix(background, color, 0.62));
		case 'stars':
			// Only far from the map a name needs something solid behind it.
			if (unit !== 1) fill(brush, box, rgba(background, 0.8));
			else if (hover > 0.02) fill(brush, box, rgba(color, 0.16 * hover));
			return text;
		default:
			fill(brush, box, toHex(color));
			return contrastOn(color);
	}
}

/** Box of the other folders. */
export function paintFolder(brush: Brush, box: Box): RGB {
	const { ctx, skin, theme, color, hover } = brush;
	const { background, text } = theme;
	switch (skin) {
		case 'neon':
			glow(brush, box, 0.55 + hover * 0.6);
			fill(brush, box, toHex(mix(background, color, 0.07 + hover * 0.12)));
			ctx.shadowColor = 'transparent';
			stroke(brush, box, toHex(color), 1.3);
			break;
		case 'paper':
			fill(brush, { ...box, x: box.x + 1.2, y: box.y + 1 }, toHex(mix(background, color, 0.17 + hover * 0.14)));
			ctx.shadowColor = 'transparent';
			sketch(brush, box, toHex(mix(text, color, 0.6)), 1.1, 0);
			break;
		case 'blueprint':
			fill(brush, box, toHex(mix(background, color, 0.08 + hover * 0.14)));
			ctx.shadowColor = 'transparent';
			stroke(brush, box, rgba(color, 0.85 + hover * 0.15), 1);
			break;
		case 'glass':
			drawPane(brush, box, 0.26 + hover * 0.16);
			break;
		case 'stars':
			if (hover > 0.02) fill(brush, box, rgba(color, 0.16 * hover));
			break;
		default:
			fill(brush, box, toHex(mix(background, color, 0.15 + hover * 0.12)));
			ctx.shadowColor = 'transparent';
			stroke(brush, box, rgba(color, 0.55 + hover * 0.45), 1.2);
	}
	return text;
}

/** Notes get a box only when there is something to say, as strong as `tint`. */
export function paintNote(brush: Brush, box: Box, tint: number): void {
	const { ctx, skin, theme, color, seed } = brush;
	if (skin === 'paper') {
		// A stroke of highlighter.
		const slant = (noise(seed) - 0.5) * 3;
		const { x, y, w, h } = box;
		ctx.fillStyle = toHex(mix(theme.background, color, Math.min(tint * 2.2, 0.5)));
		ctx.beginPath();
		ctx.moveTo(x - w / 2 + 2, y - h * 0.3 + slant);
		ctx.lineTo(x + w / 2 - 1, y - h * 0.36 - slant);
		ctx.lineTo(x + w / 2 + 1, y + h * 0.36 - slant);
		ctx.lineTo(x - w / 2, y + h * 0.34 + slant);
		ctx.fill();
		return;
	}
	if (skin === 'glass') {
		drawPane(brush, box, tint * 0.8);
		return;
	}
	fill(brush, box, toHex(mix(theme.background, color, tint)));
	ctx.shadowColor = 'transparent';
	if (skin === 'neon' || skin === 'blueprint') stroke(brush, box, rgba(color, Math.min(tint * 2.6, 0.7)), 1);
}

/** The part of a balloon that points at its note. */
export interface Tail {
	side: 'left' | 'right' | 'top' | 'bottom';
	/** From the middle of that side to what it points at. */
	aim: number;
}

/** Balloon with the properties of a note. */
export function paintBalloon(brush: Brush, box: Box, tail: Tail): void {
	const { ctx, skin, theme, color, hover } = brush;
	const { background, text } = theme;
	const draw = (inside: string, line: string, width: number) => {
		traceBalloon(ctx, box, tail);
		ctx.fillStyle = inside;
		ctx.fill();
		ctx.strokeStyle = line;
		ctx.lineWidth = width;
		ctx.stroke();
	};
	ctx.lineJoin = 'round';
	switch (skin) {
		case 'neon':
			traceBalloon(ctx, box, tail);
			ctx.strokeStyle = rgba(color, 0.12 + hover * 0.12);
			ctx.lineWidth = 6;
			ctx.stroke();
			draw(toHex(mix(background, color, 0.07 + hover * 0.06)), rgba(color, 0.65 + hover * 0.35), 1);
			break;
		case 'paper':
			draw(toHex(mix(mix(background, WHITE, 0.55), color, 0.05 + hover * 0.08)), rgba(mix(text, color, 0.5), 0.6), 1);
			break;
		case 'blueprint':
			draw(toHex(mix(background, color, 0.07 + hover * 0.1)), rgba(color, 0.6 + hover * 0.4), 0.9);
			break;
		case 'glass':
			draw(
				rgba(mix(mix(background, color, 0.14 + hover * 0.12), WHITE, theme.dark ? 0.05 : 0.4), 0.84),
				rgba(theme.dark ? mix(color, WHITE, 0.55) : color, 0.36 + hover * 0.2),
				1,
			);
			break;
		case 'stars':
			draw(rgba(mix(background, color, 0.13 + hover * 0.12), 0.88), rgba(color, 0.3 + hover * 0.4), 0.9);
			break;
		default:
			draw(toHex(mix(background, color, 0.07 + hover * 0.08)), rgba(color, 0.36 + hover * 0.44), 1);
	}
}

/** Circle of the round layouts. Returns the color for the icon. */
export function paintOrb(brush: Brush, radius: number, isDetailed: boolean, sprites: Sprites): RGB {
	const { ctx, skin, theme, color, hover } = brush;
	const { background, text } = theme;
	const circle = (r = radius) => {
		ctx.beginPath();
		ctx.arc(0, 0, r, 0, Math.PI * 2);
	};
	const flat = (r = radius) => {
		circle(r);
		ctx.fillStyle = toHex(color);
		ctx.fill();
	};
	switch (skin) {
		case 'neon':
			if (isDetailed) {
				for (const [width, alpha] of GLOWS) {
					circle();
					ctx.strokeStyle = rgba(color, alpha * (1 + hover));
					ctx.lineWidth = width;
					ctx.stroke();
				}
			}
			circle();
			ctx.fillStyle = toHex(mix(background, color, 0.2 + hover * 0.15));
			ctx.fill();
			ctx.shadowColor = 'transparent';
			ctx.strokeStyle = toHex(mix(color, WHITE, 0.2));
			ctx.lineWidth = Math.min(2, radius * 0.4);
			ctx.stroke();
			return mix(brush.settled, WHITE, 0.72);
		case 'paper':
			ctx.beginPath();
			ctx.arc(radius * 0.08, radius * 0.06, radius * 0.96, 0, Math.PI * 2);
			ctx.fillStyle = toHex(mix(background, color, 0.55 + hover * 0.15));
			ctx.fill();
			ctx.shadowColor = 'transparent';
			if (isDetailed) sketch(brush, { x: 0, y: 0, w: radius * 2, h: radius * 2, radius }, toHex(mix(text, color, 0.35)), 1.3, 0);
			return text;
		case 'blueprint':
			circle();
			ctx.fillStyle = toHex(mix(background, color, 0.2 + hover * 0.2));
			ctx.fill();
			ctx.shadowColor = 'transparent';
			ctx.strokeStyle = toHex(color);
			ctx.lineWidth = Math.min(1.6, radius * 0.3);
			ctx.stroke();
			if (isDetailed && radius > 13) {
				ctx.strokeStyle = rgba(color, 0.6);
				ctx.lineWidth = 0.8;
				ctx.beginPath();
				for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
					ctx.moveTo(x * radius * 0.86, y * radius * 0.86);
					ctx.lineTo(x * (radius + 5), y * (radius + 5));
				}
				ctx.stroke();
			}
			return text;
		case 'glass':
			if (!isDetailed) {
				flat();
				return contrastOn(color);
			}
			circle();
			ctx.fillStyle = rgba(mix(background, color, 0.6 + hover * 0.15), 0.86);
			ctx.fill();
			ctx.shadowColor = 'transparent';
			ctx.strokeStyle = rgba(mix(color, WHITE, 0.5), 0.75);
			ctx.lineWidth = Math.min(1.2, radius * 0.15);
			ctx.stroke();
			// Light from above.
			ctx.beginPath();
			ctx.ellipse(0, -radius * 0.42, radius * 0.66, radius * 0.4, 0, 0, Math.PI * 2);
			ctx.fillStyle = rgba(WHITE, 0.2);
			ctx.fill();
			return contrastOn(mix(background, color, 0.62));
		case 'stars': {
			ctx.shadowColor = 'transparent';
			const reach = radius * (2.1 + hover * 0.5);
			ctx.drawImage(sprites.glow(color), -reach, -reach, reach * 2, reach * 2);
			circle(radius * 0.7);
			ctx.fillStyle = toHex(mix(color, WHITE, 0.55));
			ctx.fill();
			return contrastOn(mix(color, WHITE, 0.55));
		}
		default:
			circle();
			if (isDetailed) {
				const shade = ctx.createRadialGradient(-radius * 0.35, -radius * 0.45, radius * 0.1, 0, 0, radius);
				shade.addColorStop(0, toHex(mix(color, WHITE, 0.28)));
				shade.addColorStop(1, toHex(color));
				ctx.fillStyle = shade;
			} else {
				ctx.fillStyle = toHex(color);
			}
			ctx.fill();
			return contrastOn(color);
	}
}

/** A star with four points, for notes in the sky. */
export function paintStar({ ctx, color, seed, hover }: Brush, x: number, y: number, size: number): void {
	const reach = size * (0.8 + noise(seed) * 0.5) * (1 + hover * 0.4);
	const waist = reach * 0.2;
	ctx.fillStyle = toHex(mix(color, WHITE, 0.45));
	ctx.beginPath();
	ctx.moveTo(x, y - reach);
	ctx.quadraticCurveTo(x + waist * 0.5, y - waist * 0.5, x + reach, y);
	ctx.quadraticCurveTo(x + waist * 0.5, y + waist * 0.5, x, y + reach);
	ctx.quadraticCurveTo(x - waist * 0.5, y + waist * 0.5, x - reach, y);
	ctx.quadraticCurveTo(x - waist * 0.5, y - waist * 0.5, x, y - reach);
	ctx.fill();
}

/** Soft dots of light. Drawing a ready one is many times faster than a new gradient on each frame. */
export class Sprites {
	private readonly glows = new Map<string, HTMLCanvasElement>();

	glow(color: RGB): HTMLCanvasElement {
		const key = toHex(color);
		const known = this.glows.get(key);
		if (known) return known;
		const canvas = createEl('canvas');
		canvas.width = canvas.height = 96;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			const light = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
			light.addColorStop(0, rgba(mix(color, WHITE, 0.75), 0.95));
			light.addColorStop(0.16, rgba(mix(color, WHITE, 0.3), 0.6));
			light.addColorStop(0.45, rgba(color, 0.2));
			light.addColorStop(1, rgba(color, 0));
			ctx.fillStyle = light;
			ctx.fillRect(0, 0, 96, 96);
		}
		// Easing colors ask for many tones along the way.
		if (this.glows.size > 300) this.glows.clear();
		this.glows.set(key, canvas);
		return canvas;
	}
}

/** Wide and faint lines, one over the other, look like light and cost much less than a real blur. */
const GLOWS = [
	[11, 0.09],
	[6.5, 0.16],
] as const;

function traceBox(ctx: CanvasRenderingContext2D, { x, y, w, h, radius }: Box): void {
	ctx.beginPath();
	ctx.roundRect(x - w / 2, y - h / 2, w, h, radius);
}

const TAIL_WIDTH = 5;
const TAIL_LENGTH = 6;

/** A rounded box with a tail on one side, in a single line. */
function traceBalloon(ctx: CanvasRenderingContext2D, { x, y, w, h, radius }: Box, { side, aim }: Tail): void {
	const left = x - w / 2;
	const right = x + w / 2;
	const top = y - h / 2;
	const bottom = y + h / 2;
	const reach = (side === 'left' || side === 'right' ? h : w) / 2;
	const half = Math.min(TAIL_WIDTH, reach - radius * 0.4);
	// The tail starts between the corners, and its tip leans toward what it points at.
	const room = Math.max(reach - radius - half, 0);
	const base = Math.max(-room, Math.min(room, aim));
	const tip = Math.max(-reach, Math.min(reach, aim));
	ctx.beginPath();
	ctx.moveTo(left + radius, top);
	if (side === 'top') {
		ctx.lineTo(x + base - half, top);
		ctx.lineTo(x + tip, top - TAIL_LENGTH);
		ctx.lineTo(x + base + half, top);
	}
	ctx.arcTo(right, top, right, bottom, radius);
	if (side === 'right') {
		ctx.lineTo(right, y + base - half);
		ctx.lineTo(right + TAIL_LENGTH, y + tip);
		ctx.lineTo(right, y + base + half);
	}
	ctx.arcTo(right, bottom, left, bottom, radius);
	if (side === 'bottom') {
		ctx.lineTo(x + base + half, bottom);
		ctx.lineTo(x + tip, bottom + TAIL_LENGTH);
		ctx.lineTo(x + base - half, bottom);
	}
	ctx.arcTo(left, bottom, left, top, radius);
	if (side === 'left') {
		ctx.lineTo(left, y + base + half);
		ctx.lineTo(left - TAIL_LENGTH, y + tip);
		ctx.lineTo(left, y + base - half);
	}
	ctx.arcTo(left, top, right, top, radius);
	ctx.closePath();
}

function fill({ ctx }: Brush, box: Box, color: string): void {
	traceBox(ctx, box);
	ctx.fillStyle = color;
	ctx.fill();
}

function stroke({ ctx, unit }: Brush, box: Box, color: string, width: number): void {
	traceBox(ctx, box);
	ctx.strokeStyle = color;
	ctx.lineWidth = width * unit;
	ctx.stroke();
}

function glow(brush: Brush, box: Box, strength: number): void {
	for (const [width, alpha] of GLOWS) stroke(brush, box, rgba(brush.color, alpha * (strength + brush.hover)), width);
}

/** A sheet of glass: light on the edges, more of it on top, and a little shadow below. */
function drawPane(brush: Brush, box: Box, strength: number): void {
	const { ctx, theme, color, unit } = brush;
	const { x, y, w, h, radius } = box;
	fill(brush, { ...box, y: y + 2.5 * unit }, rgba(BLACK, theme.dark ? 0.22 : 0.07));
	ctx.shadowColor = 'transparent';
	const shade = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
	shade.addColorStop(0, rgba(mix(mix(theme.background, color, strength), WHITE, 0.2), 0.86));
	shade.addColorStop(0.5, rgba(mix(theme.background, color, strength), 0.78));
	shade.addColorStop(1, rgba(mix(theme.background, color, strength * 1.15), 0.86));
	traceBox(ctx, box);
	ctx.fillStyle = shade;
	ctx.fill();
	ctx.strokeStyle = rgba(theme.dark ? mix(color, WHITE, 0.55) : mix(color, WHITE, 0.15), theme.dark ? 0.42 : 0.6);
	ctx.lineWidth = unit;
	ctx.stroke();
	// The bright line where the light hits the upper edge.
	ctx.strokeStyle = rgba(WHITE, theme.dark ? 0.4 : 0.85);
	ctx.beginPath();
	ctx.moveTo(x - w / 2 + radius, y - h / 2 + 1.3 * unit);
	ctx.lineTo(x + w / 2 - radius, y - h / 2 + 1.3 * unit);
	ctx.stroke();
}

/** Lines that go a little past the corners, as in a technical drawing. */
function drawTicks({ ctx, color, unit }: Brush, { x, y, w, h }: Box): void {
	const over = 6 * unit;
	ctx.strokeStyle = rgba(color, 0.55);
	ctx.lineWidth = 0.8 * unit;
	ctx.beginPath();
	for (const sideX of [-1, 1]) {
		for (const sideY of [-1, 1]) {
			const cornerX = x + (sideX * w) / 2;
			const cornerY = y + (sideY * h) / 2;
			ctx.moveTo(cornerX, cornerY);
			ctx.lineTo(cornerX + sideX * over, cornerY);
			ctx.moveTo(cornerX, cornerY);
			ctx.lineTo(cornerX, cornerY + sideY * over);
		}
	}
	ctx.stroke();
}

/** A box drawn by hand, in one go, that ends a little past where it began. */
function sketch({ ctx, seed, unit }: Brush, { x, y, w, h, radius }: Box, color: string, width: number, offset: number): void {
	const shake = (i: number, amount = 2) => (noise(seed + offset + i) - 0.5) * amount * unit;
	const left = x - w / 2;
	const right = x + w / 2;
	const top = y - h / 2;
	const bottom = y + h / 2;
	const r = radius;
	ctx.strokeStyle = color;
	ctx.lineWidth = width * unit;
	ctx.beginPath();
	ctx.moveTo(left + r + shake(1, 5), top + shake(2));
	ctx.quadraticCurveTo(x + shake(3), top + shake(4, 3), right - r, top + shake(5));
	ctx.quadraticCurveTo(right + shake(6), top + shake(7), right + shake(8), top + r);
	ctx.quadraticCurveTo(right + shake(9, 3), y, right + shake(10), bottom - r);
	ctx.quadraticCurveTo(right + shake(11), bottom + shake(12), right - r, bottom + shake(13));
	ctx.quadraticCurveTo(x + shake(14), bottom + shake(15, 3), left + r, bottom + shake(16));
	ctx.quadraticCurveTo(left + shake(17), bottom + shake(18), left + shake(19), bottom - r);
	ctx.quadraticCurveTo(left + shake(20, 3), y, left + shake(21), top + r);
	ctx.quadraticCurveTo(left + shake(22), top + shake(23), left + r + 5 * unit, top + shake(24, 3));
	ctx.stroke();
}
