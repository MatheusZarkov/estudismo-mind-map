import type { TAbstractFile, TFile } from 'obsidian';
import type { Balloon } from '../render/balloons';
import type { RGB } from '../render/color';
import type { LayoutMode, Offset } from '../settings/settings';
import type { PropertyRow } from './properties';

/** A `draft` is the place being held for an item that is still getting its name. */
export type NodeKind = 'folder' | 'note' | 'file' | 'more' | 'draft';

/** Between a node and its balloon, tail included. */
export const BALLOON_GAP = 11;

export interface IconRef {
	/** Iconize icon name, a Lucide id prefixed with `lucide:`, or an emoji prefixed with `emoji:`. */
	id: string;
}

export class MapNode {
	parent: MapNode | null = null;
	children: MapNode[] = [];
	depth = 0;
	/** Position among its siblings. */
	index = 0;

	file: TAbstractFile | null = null;
	name = '';
	label = '';
	/** Files below this folder, or files hidden behind a "more" node. */
	count = 0;
	/** Whether the folder has anything to show when it opens. */
	expandable = false;
	expanded = false;

	/** Live position, in world units. */
	x = 0;
	y = 0;
	vx = 0;
	vy = 0;
	/** Forces gathered during the current step. */
	fx = 0;
	fy = 0;
	/** Seconds left for this node to pass a push on to its neighbors. */
	pushed = 0;
	/** Position given by the layout, before manual displacement. */
	tx = 0;
	ty = 0;
	/** Manual displacement, or absolute position in the organic layout. */
	pin: Offset | null = null;

	/** Which way the branch grows: 1 is right, -1 is left. */
	dir = 1;
	/** Angle from the center in the radial layout. */
	angle = 0;
	w = 0;
	h = 0;
	textWidth = 0;
	fontSize = 12;
	/** Badge diameter. */
	badge = 0;
	labelBelow = false;
	/** How much bigger than usual, when folders grow with what they hold. */
	growth = 1;
	/** Room for the ring and the strip drawn outside the box, above and below it. */
	halo = 0;
	/** Column this note sits in, when its folder is split into columns. */
	column = 0;
	/** Notes of this folder split into columns, one list per column, on each side of the map. */
	grids: MapNode[][][] = [];

	/** Angular weight of the whole branch. */
	span = 0;
	/** Height the whole branch takes above and below the center of this node. */
	above = 0;
	below = 0;
	/** Place with every sibling closed, relative to the parent. */
	homeX = 0;
	homeY = 0;
	/** Place given by the last layout, relative to the parent. */
	placeX = 0;
	placeY = 0;
	/** Place on the map, with every manual displacement included. */
	restX = 0;
	restY = 0;
	/** Layout the places above belong to. */
	placedIn: LayoutMode | null = null;
	/** How far past the start of its column the node begins, when the column is aligned, and where that is heading. */
	lead = 0;
	leadTarget = 0;
	/** Resting distance to the parent in the organic layout. */
	linkLength = 0;
	/** Desynchronizes idle motion. */
	readonly phase: number;

	/** Entrance and exit, 0 to 1. */
	scale = 0;
	scaleVelocity = 0;
	delay = 0;
	dying = false;
	/** Where a disappearing node collapses into. */
	exitTo: MapNode | null = null;
	/** Hover growth, 0 to 1. */
	hover = 0;
	hoverTarget = 0;
	/** Emphasis: 1 is normal, lower is dimmed. */
	focus = 1;
	focusTarget = 1;
	labelAlpha = 1;
	labelVisible = true;
	/** Vertical nudge of a name that floats over the map, in lines, and where it is heading. */
	labelShift = 0;
	labelShiftTarget = 0;
	/** Attention ring, fades from 1 to 0. */
	pulse = 0;

	color = '#888888';
	/** Current color, eased toward `color`. */
	rgb: RGB | null = null;
	/** Whether the color was chosen for this item instead of being derived. */
	ownColor = false;
	icon: IconRef | null = null;
	/** Properties that stay on the map, and the balloon made with them. */
	rows: PropertyRow[] | null = null;
	balloon: Balloon | null = null;
	/** The layout keeps no room for it, so it only shows where the map is free. */
	balloonFloats = false;
	/** Whether it found a spot, how much of it shows, and which spot. */
	balloonVisible = false;
	balloonAlpha = 0;
	balloonSpot = 0;
	/** Image of a note: a file of the vault, or an address on the web. */
	cover: TFile | string | null = null;
	/** Strength given by the lens: old or unclassified notes fade back. */
	dim = 1;
	/** What a folder holds, by lens color. Shares add up to 1. */
	mix: { color: RGB; share: number }[] | null = null;
	/** A note without links, marked while the map shows them. */
	unlinked = false;
	/** How much is ready, 0 to 1, or null without anything to measure. */
	progress: number | null = null;
	/** Ring on screen, eased toward `progress`. */
	ring = 0;

	constructor(
		public id: string,
		public path: string,
		public readonly kind: NodeKind,
	) {
		let hash = 0;
		for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
		this.phase = ((hash >>> 0) % 6283) / 1000;
	}

	/** Radius used by the round layouts. */
	get radius(): number {
		return this.badge / 2;
	}

	/** Room taken by the balloon beside the node, on the side away from the parent. */
	get reach(): number {
		return this.balloon && !this.balloonFloats ? BALLOON_GAP + this.balloon.w : 0;
	}

	get balloonTarget(): number {
		return this.balloon && this.balloonVisible ? 1 : 0;
	}

	get isFolder(): boolean {
		return this.kind === 'folder';
	}

	contains(other: MapNode): boolean {
		for (let node: MapNode | null = other; node; node = node.parent) {
			if (node === this) return true;
		}
		return false;
	}
}

export function moreId(folderPath: string): string {
	return `${folderPath}//more`;
}

export function draftId(parentPath: string): string {
	return `${parentPath}//draft`;
}
