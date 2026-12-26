import { BALLOON_GAP, type MapNode } from '../core/node';
import type { PropertyRow } from '../core/properties';
import { mix, rgba, toHex } from './color';
import { type Brush, paintBalloon, type Tail } from './paint';

const TEXT = 11;
const LINE = 1.38;
const PAD_X = 9;
const PAD_Y = 5;
const NAME_GAP = 8;
const ROW_GAP = 2;
const LONGEST_NAME = 96;
const LONGEST_VALUE = 210;
/** Lines each value may take: a few when it was chosen, one when it shares the balloon with all the others. */
const LINES_CHOSEN = 3;
const LINES_ALL = 1;
const MOST_ROWS = 12;
/** Text past this is never on the map, so it is not even measured. */
const MOST_LETTERS = 600;

interface Line {
	name: string;
	value: string;
	isFaint: boolean;
	y: number;
}

/** A balloon ready to be drawn, around its own center. */
export interface Balloon {
	w: number;
	h: number;
	/** The text size chosen for the map, and the one that comes out of it. */
	textScale: number;
	textSize: number;
	nameWidth: number;
	lines: Line[];
	/** Something did not fit, so pointing at the note still has more to tell. */
	isCut: boolean;
}

export interface Place {
	/** From the center of the node to the center of the balloon. */
	x: number;
	y: number;
	/** Size of one unit of the balloon on the map. */
	unit: number;
	/** Side of the balloon that points at the node, and how far from the middle of that side, in units of the balloon. */
	tail: Tail['side'];
	aim: number;
}

interface BalloonOptions {
	textSize: number;
	isAll: boolean;
	/** What to write in place of a missing value. */
	empty: string;
	/** Measures a text already in the font of the balloon. */
	widthOf: (text: string) => number;
}

export function balloonFont(textScale: number, family: string): string {
	return `400 ${TEXT * textScale}px ${family}`;
}

export function layoutBalloon(rows: PropertyRow[], options: BalloonOptions): Balloon {
	const { isAll, empty, widthOf } = options;
	const textSize = TEXT * options.textSize;
	const lineHeight = textSize * LINE;
	const shown = rows.slice(0, MOST_ROWS);
	let isCut = shown.length < rows.length;

	const lines: Line[] = [];
	let nameWidth = 0;
	let valueWidth = 0;
	let y = PAD_Y + lineHeight / 2;
	shown.forEach((row, index) => {
		const [name = ''] = wrap(row.name, LONGEST_NAME * options.textSize, 1, widthOf).lines;
		const wrapped = wrap(row.value || empty, LONGEST_VALUE * options.textSize, isAll ? LINES_ALL : LINES_CHOSEN, widthOf);
		isCut ||= wrapped.isCut;
		nameWidth = Math.max(nameWidth, widthOf(name));
		if (index > 0) y += ROW_GAP;
		wrapped.lines.forEach((value, position) => {
			valueWidth = Math.max(valueWidth, widthOf(value));
			lines.push({ name: position === 0 ? name : '', value, isFaint: row.value === '', y });
			y += lineHeight;
		});
	});
	if (shown.length < rows.length) {
		lines.push({ name: '', value: `+${rows.length - shown.length}`, isFaint: true, y });
		y += lineHeight;
	}
	const h = y - lineHeight / 2 + PAD_Y;
	for (const line of lines) line.y -= h / 2;
	return { w: PAD_X * 2 + nameWidth + NAME_GAP + valueWidth, h, textScale: options.textSize, textSize, nameWidth, lines, isCut };
}

/** Breaks a text into lines, between words when it can. The last line gets an ellipsis if there was more. */
export function wrap(
	text: string,
	limit: number,
	most: number,
	widthOf: (text: string) => number,
): { lines: string[]; isCut: boolean } {
	const lines: string[] = [];
	let rest = text.slice(0, MOST_LETTERS);
	let isCut = rest.length < text.length;
	while (rest !== '' && lines.length < most) {
		const isLast = lines.length === most - 1;
		if (!isCut && widthOf(rest) <= limit) {
			lines.push(rest);
			return { lines, isCut };
		}
		const tail = isLast ? '…' : '';
		// Whole letters, so an emoji is never split in two.
		const letters = Array.from(rest);
		let low = 1;
		let high = letters.length;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if (widthOf(letters.slice(0, middle).join('') + tail) <= limit) low = middle;
			else high = middle - 1;
		}
		let line = letters.slice(0, low).join('');
		const isWhole = line.length === rest.length;
		if (!isLast && !isWhole && rest[line.length] !== ' ') {
			const space = line.lastIndexOf(' ');
			if (space > 0) line = line.slice(0, space);
		}
		rest = rest.slice(line.length).trimStart();
		if (isLast) {
			isCut = true;
			lines.push(line.trimEnd() + tail);
			break;
		}
		lines.push(line.trimEnd());
	}
	return { lines, isCut: isCut || rest !== '' };
}

/** Beside the note, away from its parent. */
export function besidePlace(node: MapNode, balloon: Balloon): Place {
	const { dir } = node;
	return { x: dir * (node.w / 2 + BALLOON_GAP + balloon.w / 2), y: 0, unit: 1, tail: dir > 0 ? 'left' : 'right', aim: 0 };
}

export interface FloatOptions {
	unit: number;
	/** Top and bottom of the name below a circle, from its center, or null when there is none. */
	name: { top: number; bottom: number } | null;
	/** The name reads along the ray, and this is where it ends. */
	ray: { angle: number; end: number } | null;
}

/** Places to try, best first, for a balloon that has no room of its own on the map. */
export function floatingPlaces(node: MapNode, balloon: Balloon, { unit, name, ray }: FloatOptions): Place[] {
	const halfW = (balloon.w / 2) * unit;
	const halfH = (balloon.h / 2) * unit;
	const gap = BALLOON_GAP * unit;
	const above: Place = { x: 0, y: -(node.h / 2 + node.halo + gap + halfH), unit, tail: 'bottom', aim: 0 };
	if (ray) {
		const cos = Math.cos(ray.angle);
		const sin = Math.sin(ray.angle);
		// How far the box goes past its center in the direction of the ray.
		const depth = Math.min(halfW / Math.max(Math.abs(cos), 1e-6), halfH / Math.max(Math.abs(sin), 1e-6));
		const isFlat = Math.abs(cos) * halfH >= Math.abs(sin) * halfW;
		const distance = ray.end + gap + depth;
		const tail = isFlat ? (cos > 0 ? 'left' : 'right') : sin > 0 ? 'top' : 'bottom';
		const aim = (-(distance - ray.end) * (isFlat ? sin : cos)) / unit;
		return [{ x: cos * distance, y: sin * distance, unit, tail, aim }, above];
	}
	const x = node.w / 2 + node.halo + gap + halfW;
	// A tall balloon beside a circle rises to clear the name below it.
	const y = name ? Math.min(0, name.top - 2 - halfH) : 0;
	const right: Place = { x, y, unit, tail: 'left', aim: -y / unit };
	const left: Place = { x: -x, y, unit, tail: 'right', aim: -y / unit };
	const floor = name?.bottom ?? node.h / 2 + node.halo;
	const below: Place = { x: 0, y: floor + gap * 0.8 + halfH, unit, tail: 'top', aim: 0 };
	const sides = node.dir > 0 ? [right, left] : [left, right];
	return name ? [above, ...sides, below] : [...sides, above, below];
}

/** Expects the context at the center of the balloon. */
export function drawBalloon(brush: Brush, balloon: Balloon, { tail, aim }: Place, textAlpha: number): void {
	const { ctx, theme, color, skin, hover } = brush;
	const { w, h, textScale, nameWidth, lines } = balloon;
	paintBalloon(brush, { x: 0, y: 0, w, h, radius: skin === 'blueprint' ? 1.5 : Math.min(8, h / 2) }, { side: tail, aim });
	if (textAlpha <= 0) return;
	const before = ctx.globalAlpha;
	ctx.globalAlpha = before * textAlpha;
	ctx.font = balloonFont(textScale, theme.font);
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'left';
	const nameX = -w / 2 + PAD_X;
	const valueX = nameX + nameWidth + NAME_GAP;
	ctx.fillStyle = toHex(mix(theme.muted, color, 0.35));
	for (const line of lines) if (line.name) ctx.fillText(line.name, nameX, line.y + 0.5);
	ctx.fillStyle = toHex(mix(theme.text, theme.muted, 0.15 * (1 - hover)));
	for (const line of lines) if (!line.isFaint) ctx.fillText(line.value, valueX, line.y + 0.5);
	ctx.fillStyle = rgba(theme.muted, 0.6);
	for (const line of lines) if (line.isFaint) ctx.fillText(line.value, valueX, line.y + 0.5);
	ctx.globalAlpha = before;
}
