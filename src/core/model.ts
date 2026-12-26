import { type TAbstractFile, TFile, TFolder } from 'obsidian';
import type { LayoutMode, OnixSettings } from '../settings/settings';
import { draftId, MapNode, moreId } from './node';
import { displayName, isNoteFile, type VaultIndex } from './vault-index';

/** Where an item is about to be created. */
export interface Draft {
	/** Folder that receives it, or a note that will become a folder. */
	parent: string;
	/** Sibling it comes after, or null to start the list of notes. */
	after: string | null;
	isFolder: boolean;
	/** What has been typed so far, which sets the width. */
	text: string;
}

export interface ModelInput {
	index: VaultIndex;
	settings: OnixSettings;
	layout: LayoutMode;
	rootPath: string;
	vaultName: string;
	expanded: ReadonlySet<string>;
	/** Children shown per folder, once someone asked for more than the default. */
	limits: ReadonlyMap<string, number>;
	draft?: Draft | null;
	/** Where a center created from scratch first appears. */
	spawn: { x: number; y: number };
}

/** The nodes on screen. Keeps identity between updates so positions and motion carry over. */
export class MapModel {
	readonly nodes = new Map<string, MapNode>();
	readonly dying: MapNode[] = [];
	order: MapNode[] = [];
	root: MapNode | null = null;
	/** Starting points for items that take the place of something already on screen. */
	private births = new Map<string, { x: number; y: number }>();

	sync(input: ModelInput): void {
		const entry = input.index.get(input.rootPath);
		const seen = new Set<string>();
		this.order = [];
		this.root = null;
		if (entry) {
			this.root = this.visitFolder(entry.folder, null, 0, 0, input, seen);
		}
		this.retire(seen);
		this.births.clear();
	}

	/** The item just created takes over from its draft, right where the draft is. */
	adoptDraft(parentPath: string, path: string): void {
		const draft = this.nodes.get(draftId(parentPath));
		if (!draft) return;
		this.births.set(path, { x: draft.x, y: draft.y });
		this.nodes.delete(draft.id);
	}

	/** Follows a renamed or moved item, so it travels instead of being replaced. */
	rename(from: string, to: string): void {
		const moved: MapNode[] = [];
		for (const [id, node] of this.nodes) {
			if (node.path !== from && !node.path.startsWith(from + '/')) continue;
			this.nodes.delete(id);
			node.path = to + node.path.slice(from.length);
			node.id =
				node.kind === 'more' ? moreId(node.path) : node.kind === 'draft' ? draftId(node.path) : node.path;
			moved.push(node);
		}
		for (const node of moved) this.nodes.set(node.id, node);
	}

	private visitFolder(
		folder: TFolder,
		parent: MapNode | null,
		depth: number,
		index: number,
		input: ModelInput,
		seen: Set<string>,
	): MapNode {
		const entry = input.index.get(folder.path);
		const node = this.obtain(folder.path, folder.path, 'folder', parent, depth, index, input, seen);
		node.file = folder;
		node.name = folder.isRoot() ? input.vaultName : folder.name;
		node.count = entry?.count ?? 0;
		const children: TAbstractFile[] = entry ? [...entry.folders, ...entry.files] : [];
		const hasDraft = input.draft?.parent === folder.path;
		node.expandable = children.length > 0 || hasDraft;
		node.expanded = depth === 0 || input.expanded.has(folder.path);
		if (!node.expanded) return node;

		const limit = input.limits.get(folder.path) ?? input.settings.chunk;
		// A "more" node standing for a single item would waste a click.
		const visible = children.length <= limit + 1 ? children : children.slice(0, limit);
		visible.forEach((child, childIndex) => {
			if (child instanceof TFolder) {
				node.children.push(this.visitFolder(child, node, depth + 1, childIndex, input, seen));
			} else if (child instanceof TFile) {
				node.children.push(this.visitFile(child, node, depth + 1, childIndex, input, seen));
			}
		});
		const hidden = children.length - visible.length;
		if (hidden > 0) {
			const more = this.obtain(
				moreId(folder.path),
				folder.path,
				'more',
				node,
				depth + 1,
				visible.length,
				input,
				seen,
			);
			more.count = hidden;
			more.file = folder;
			more.name = '';
			node.children.push(more);
		}
		if (hasDraft) this.visitDraft(node, input, seen);
		return node;
	}

	private visitDraft(parent: MapNode, input: ModelInput, seen: Set<string>): void {
		const { draft } = input;
		if (!draft) return;
		const { children } = parent;
		const after = draft.after ? children.findIndex((child) => child.path === draft.after && child.kind !== 'more') : -1;
		const place = after >= 0 ? after + 1 : children.filter((child) => child.isFolder).length;
		const id = draftId(parent.path);
		const node = this.obtain(id, parent.path, 'draft', parent, parent.depth + 1, place, input, seen);
		node.file = null;
		node.name = draft.text;
		children.splice(place, 0, node);
	}

	private visitFile(
		file: TFile,
		parent: MapNode,
		depth: number,
		index: number,
		input: ModelInput,
		seen: Set<string>,
	): MapNode {
		const kind = isNoteFile(file) ? 'note' : 'file';
		const node = this.obtain(file.path, file.path, kind, parent, depth, index, input, seen);
		node.file = file;
		node.name = displayName(file);
		if (input.draft?.parent === file.path) this.visitDraft(node, input, seen);
		return node;
	}

	private obtain(
		id: string,
		path: string,
		kind: MapNode['kind'],
		parent: MapNode | null,
		depth: number,
		index: number,
		input: ModelInput,
		seen: Set<string>,
	): MapNode {
		let node = this.nodes.get(id);
		if (!node || node.kind !== kind) {
			node = this.revive(id, kind) ?? this.create(id, path, kind, parent, index, input.spawn);
			this.nodes.set(id, node);
		}
		node.parent = parent;
		node.depth = depth;
		node.index = index;
		node.children = [];
		node.pin = kind === 'more' || kind === 'draft' ? null : (input.settings.pins[input.layout][path] ?? null);
		seen.add(id);
		this.order.push(node);
		return node;
	}

	private create(
		id: string,
		path: string,
		kind: MapNode['kind'],
		parent: MapNode | null,
		index: number,
		spawn: ModelInput['spawn'],
	): MapNode {
		const node = new MapNode(id, path, kind);
		const birth = this.births.get(id);
		if (birth) {
			node.x = birth.x;
			node.y = birth.y;
			node.scale = 1;
			return node;
		}
		node.x = spawn.x;
		node.y = spawn.y;
		if (parent) {
			// Spread by the golden angle so the organic layout starts untangled.
			const angle = index * 2.39996 + parent.phase;
			node.x = parent.x + Math.cos(angle) * 4;
			node.y = parent.y + Math.sin(angle) * 4;
			node.delay = Math.min(index * 0.014, 0.28) + Math.max(0, parent.delay);
		}
		return node;
	}

	private revive(id: string, kind: MapNode['kind']): MapNode | null {
		const index = this.dying.findIndex((node) => node.id === id && node.kind === kind);
		if (index < 0) return null;
		const [node] = this.dying.splice(index, 1);
		if (!node) return null;
		node.dying = false;
		node.exitTo = null;
		return node;
	}

	private retire(seen: Set<string>): void {
		for (const [id, node] of this.nodes) {
			if (seen.has(id)) continue;
			this.nodes.delete(id);
			let home = node.parent;
			while (home && !seen.has(home.id)) home = home.parent;
			node.exitTo = home;
			node.dying = true;
			node.hoverTarget = 0;
			if (node.scale > 0.05) this.dying.push(node);
		}
	}
}
