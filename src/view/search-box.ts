import { prepareFuzzySearch, setIcon, setTooltip, type TAbstractFile, TFolder } from 'obsidian';
import { displayName } from '../core/vault-index';
import { t } from '../i18n';

interface Result {
	file: TAbstractFile;
	score: number;
}

export interface SearchActions {
	items(): Iterable<TAbstractFile>;
	/** Called with every matching path while typing, or null when the search ends. */
	highlight(paths: ReadonlySet<string> | null): void;
	pick(path: string): void;
	closed(): void;
}

/** Finds notes anywhere in the map, including inside closed branches. */
export class SearchBox {
	private readonly root: HTMLElement;
	private readonly input: HTMLInputElement;
	private readonly list: HTMLElement;
	private results: Result[] = [];
	private active = 0;

	constructor(
		container: HTMLElement,
		private readonly actions: SearchActions,
	) {
		this.root = container.createDiv({ cls: 'onix-search' });
		const field = this.root.createDiv({ cls: 'onix-search-field' });
		setIcon(field.createSpan({ cls: 'onix-search-icon' }), 'search');
		this.input = field.createEl('input', {
			attr: { type: 'text', placeholder: t('search.placeholder') },
		});
		const close = field.createEl('button', { cls: 'clickable-icon', attr: { type: 'button' } });
		setIcon(close, 'x');
		setTooltip(close, t('search.close'));
		close.addEventListener('click', () => this.close());
		this.list = this.root.createDiv({ cls: 'onix-search-results' });
		this.root.hide();

		this.input.addEventListener('input', () => this.run());
		this.input.addEventListener('keydown', (event) => this.onKey(event));
	}

	get isOpen(): boolean {
		return this.root.isShown();
	}

	open(): void {
		this.root.show();
		this.input.focus();
		this.input.select();
		this.run();
	}

	close(): void {
		if (!this.isOpen) return;
		this.root.hide();
		this.actions.highlight(null);
		this.actions.closed();
	}

	private onKey(event: KeyboardEvent): void {
		event.stopPropagation();
		if (event.isComposing) return;
		switch (event.key) {
			case 'Escape':
				event.preventDefault();
				this.close();
				break;
			case 'ArrowDown':
			case 'ArrowUp':
				event.preventDefault();
				this.select(this.active + (event.key === 'ArrowDown' ? 1 : -1));
				break;
			case 'Enter': {
				event.preventDefault();
				const result = this.results[this.active];
				if (result) this.actions.pick(result.file.path);
				break;
			}
		}
	}

	private run(): void {
		const query = this.input.value.trim();
		this.active = 0;
		this.results = [];
		if (query) {
			const byName = prepareFuzzySearch(query);
			for (const file of this.actions.items()) {
				const name = byName(displayName(file));
				if (name) {
					this.results.push({ file, score: name.score });
					continue;
				}
				// Paths match too, but always rank below names.
				const path = byName(file.path);
				if (path && path.score > -2) this.results.push({ file, score: path.score - 4 });
			}
			this.results.sort((a, b) => b.score - a.score);
		}
		this.actions.highlight(query ? new Set(this.results.map((result) => result.file.path)) : null);
		this.render(query !== '');
	}

	private render(searched: boolean): void {
		this.list.empty();
		if (searched && this.results.length === 0) {
			this.list.createDiv({ cls: 'onix-search-empty', text: t('search.empty') });
			return;
		}
		this.results.slice(0, 40).forEach((result, index) => {
			const item = this.list.createDiv({ cls: 'onix-search-item' });
			setIcon(
				item.createSpan({ cls: 'onix-search-icon' }),
				result.file instanceof TFolder ? 'folder' : 'file-text',
			);
			const text = item.createDiv({ cls: 'onix-search-text' });
			text.createDiv({ cls: 'onix-search-name', text: displayName(result.file) });
			const parent = result.file.parent;
			if (parent && !parent.isRoot()) {
				text.createDiv({ cls: 'onix-search-path', text: parent.path.split('/').join(' › ') });
			}
			// Keeps the keyboard focus in the field.
			item.addEventListener('pointerdown', (event) => event.preventDefault());
			item.addEventListener('click', () => {
				this.select(index);
				this.actions.pick(result.file.path);
			});
		});
		this.select(0);
	}

	private select(index: number): void {
		const items = Array.from(this.list.querySelectorAll('.onix-search-item'));
		if (items.length === 0) return;
		this.active = (index + items.length) % items.length;
		items.forEach((item, position) => item.toggleClass('is-selected', position === this.active));
		items[this.active]?.scrollIntoView({ block: 'nearest' });
	}
}
