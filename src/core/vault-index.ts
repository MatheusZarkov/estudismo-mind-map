import { type App, getAllTags, TFile, TFolder, type TAbstractFile } from 'obsidian';
import { isUserIgnored } from '../integrations/internals';
import type { OnixSettings } from '../settings/settings';
import { addTally, parseReady, type Tally, tallyProperty, tallyTasks } from './progress';
import { type Facts, matchesRule, type Rule } from './rules';

export interface FolderEntry {
	folder: TFolder;
	folders: TFolder[];
	files: TFile[];
	/** Notes that passed the filters, even while the map shows only folders. */
	notes: TFile[];
	/** Visible files at any depth. */
	count: number;
	modified: number;
	/** Visible folders at any depth. */
	folderCount: number;
}

const NOTE_EXTENSIONS = new Set(['md', 'canvas', 'base']);

export function isNoteFile(file: TFile): boolean {
	return NOTE_EXTENSIONS.has(file.extension);
}

/** File name as people know it: no extension for notes. */
export function displayName(file: TAbstractFile): string {
	return file instanceof TFile && file.extension === 'md' ? file.basename : file.name;
}

export function factsFor(app: App, file: TAbstractFile): Facts {
	const cache = file instanceof TFile ? app.metadataCache.getFileCache(file) : null;
	return {
		path: file.path,
		name: file instanceof TFile ? file.basename : file.name,
		isFolder: file instanceof TFolder,
		tags: () => (cache ? (getAllTags(cache) ?? []) : []),
		frontmatter: () => cache?.frontmatter ?? null,
	};
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** What the map is allowed to show, after every filter. Rebuilt when the vault changes. */
export class VaultIndex {
	private entries = new Map<string, FolderEntry>();
	private readonly tallies = new Map<string, Tally>();
	private rules: Rule[] = [];
	private ready: ReadonlySet<string> = new Set();
	/** Changes every time the vault is read. */
	version = 0;

	constructor(
		private readonly app: App,
		private readonly settings: OnixSettings,
	) {}

	rebuild(): void {
		this.version++;
		this.entries.clear();
		this.tallies.clear();
		this.ready = parseReady(this.settings.progressDone);
		this.rules = this.settings.exclude.filter((rule) => rule.enabled);
		this.scan(this.app.vault.getRoot());
	}

	/** False until the vault has been read for the first time. */
	get isReady(): boolean {
		return this.entries.size > 0;
	}

	get(path: string): FolderEntry | undefined {
		return this.entries.get(path);
	}

	/** How much of a note, or of everything inside a folder, is ready. */
	tally(path: string): Tally | null {
		return this.tallies.get(path) ?? null;
	}

	/** Every visible item, for search. */
	*all(): Iterable<TAbstractFile> {
		for (const entry of this.entries.values()) {
			if (!entry.folder.isRoot()) yield entry.folder;
			yield* entry.files;
		}
	}

	/** Paths that can be at the end of a link: whatever is on the map, and notes even when it shows only folders. */
	*linkable(): Iterable<string> {
		for (const { notes, files } of this.entries.values()) {
			for (const note of notes) yield note.path;
			for (const file of files) yield file.path;
		}
	}

	private isExcluded(file: TAbstractFile): boolean {
		if (isUserIgnored(this.app, file.path)) return true;
		// Obsidian keeps an excluded folder as "Folder/", which matches what is inside but not the folder itself.
		return file instanceof TFolder && isUserIgnored(this.app, `${file.path}/`);
	}

	private isHidden(file: TAbstractFile): boolean {
		if (this.settings.respectExcluded && this.isExcluded(file)) return true;
		if (this.rules.length === 0) return false;
		const facts = factsFor(this.app, file);
		return this.rules.some((rule) => matchesRule(rule, facts));
	}

	private measure(file: TFile): Tally | null {
		const { progress, progressKey } = this.settings;
		if (progress === 'off' || file.extension !== 'md') return null;
		const cache = this.app.metadataCache.getFileCache(file);
		const tally =
			progress === 'tasks'
				? tallyTasks(cache?.listItems)
				: tallyProperty(cache?.frontmatter, progressKey.trim(), this.ready);
		if (tally.total === 0) return null;
		this.tallies.set(file.path, tally);
		return tally;
	}

	private scan(folder: TFolder): FolderEntry {
		const entry: FolderEntry = {
			folder,
			folders: [],
			files: [],
			notes: [],
			count: 0,
			modified: 0,
			folderCount: 0,
		};
		const tally: Tally = { done: 0, total: 0 };
		for (const child of folder.children) {
			if (child instanceof TFolder) {
				if (this.isHidden(child)) continue;
				const nested = this.scan(child);
				addTally(tally, this.tallies.get(child.path));
				if (nested.count === 0 && nested.folderCount === 0 && !this.settings.showEmptyFolders) {
					this.entries.delete(child.path);
					continue;
				}
				entry.folders.push(child);
				entry.count += nested.count;
				entry.folderCount += nested.folderCount + 1;
				entry.modified = Math.max(entry.modified, nested.modified);
			} else if (child instanceof TFile) {
				const isNote = isNoteFile(child);
				const wanted = isNote ? this.settings.showNotes : this.settings.showAttachments;
				if ((!wanted && !isNote) || this.isHidden(child)) continue;
				if (isNote) {
					entry.notes.push(child);
					addTally(tally, this.measure(child));
				}
				if (!wanted) continue;
				entry.files.push(child);
				entry.count += 1;
				entry.modified = Math.max(entry.modified, child.stat.mtime);
			}
		}
		if (tally.total > 0) this.tallies.set(folder.path, tally);
		this.entries.set(folder.path, entry);
		this.sort(entry);
		return entry;
	}

	private sort(entry: FolderEntry): void {
		const byName = (a: TAbstractFile, b: TAbstractFile) => collator.compare(a.name, b.name);
		entry.folders.sort(byName);
		entry.files.sort(byName);
		switch (this.settings.sort) {
			case 'modified':
				entry.files.sort((a, b) => b.stat.mtime - a.stat.mtime);
				entry.folders.sort((a, b) => this.stat(b).modified - this.stat(a).modified);
				break;
			case 'created':
				entry.files.sort((a, b) => b.stat.ctime - a.stat.ctime);
				break;
			case 'count':
				entry.folders.sort((a, b) => this.stat(b).count - this.stat(a).count);
				break;
			default:
				break;
		}
	}

	private stat(folder: TFolder): { modified: number; count: number } {
		return this.entries.get(folder.path) ?? { modified: 0, count: 0 };
	}
}
