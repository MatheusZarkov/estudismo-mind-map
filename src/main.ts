import { debounce, Plugin, TFolder, type WorkspaceLeaf } from 'obsidian';
import type { Rule } from './core/rules';
import { VaultIndex } from './core/vault-index';
import { t } from './i18n';
import { IconizeBridge } from './integrations/iconize';
import { openSettingsTab } from './integrations/internals';
import { ALIGNMENTS, hydrateSettings, LAYOUT_MODES, type OnixSettings, renameKeys } from './settings/settings';
import { OnixSettingTab } from './settings/tab';
import { PickModal } from './view/dialogs';
import { MapEmbed } from './view/embed';
import type { OnixHost } from './view/host';
import { OnixMapView, VIEW_TYPE } from './view/map-view';
import { BLOCK_LANGUAGES, embedCode } from './view/saved-views';
import { HOVER_SOURCE, type MapState, type MapSurface } from './view/surface';

export default class MindMapPlugin extends Plugin implements OnixHost {
	override settings!: OnixSettings;
	index!: VaultIndex;
	iconize!: IconizeBridge;
	readonly surfaces = new Set<MapSurface>();
	/** Commands that open saved views, by id. */
	private viewCommands: string[] = [];

	readonly saveSoon = debounce(() => void this.saveData(this.settings), 500, true);
	private readonly reindexSoon = debounce(() => this.reindex(), 250, true);

	override async onload(): Promise<void> {
		this.settings = hydrateSettings((await this.loadData()) as Partial<OnixSettings> | null);
		this.index = new VaultIndex(this.app, this.settings);
		this.iconize = new IconizeBridge(this.app);

		this.registerView(VIEW_TYPE, (leaf) => new OnixMapView(leaf, this));
		// Adds the map to the core Page preview options, where Ctrl can be made optional.
		this.registerHoverLinkSource(HOVER_SOURCE, { display: this.manifest.name, defaultMod: true });
		this.addSettingTab(new OnixSettingTab(this.app, this));
		this.addRibbonIcon('network', t('command.open'), () => void this.openMap());
		this.registerCommands();
		this.registerViewCommands();
		for (const language of BLOCK_LANGUAGES) {
			this.registerMarkdownCodeBlockProcessor(language, (source, el, context) => {
				context.addChild(new MapEmbed(el, this.app, this, source, (state) => void this.openTab(state)));
			});
		}

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file, source) => {
				if (!(file instanceof TFolder) || source === 'mind-map-context-menu') return;
				menu.addItem((item) =>
					item
						.setSection('open')
						.setTitle(t('menu.open-in-map'))
						.setIcon('network')
						.onClick(() => void this.openMap(file.path)),
				);
			}),
		);

		this.app.workspace.onLayoutReady(() => {
			this.reindex();
			this.watchVault();
			this.iconize.onIconsLoaded(() => {
				for (const surface of this.surfaces) surface.reloadIcons();
			});
		});
	}

	override onunload(): void {
		this.saveSoon.run();
	}

	override async onExternalSettingsChange(): Promise<void> {
		// Another device synced its colors and positions.
		Object.assign(this.settings, hydrateSettings((await this.loadData()) as Partial<OnixSettings> | null));
		this.reindex();
	}

	applySettings(change: 'look' | 'filters'): void {
		this.saveSoon();
		if (change === 'filters') this.reindex();
		else for (const surface of this.surfaces) surface.refresh();
	}

	viewsChanged(): void {
		this.saveSoon();
		this.registerViewCommands();
		for (const surface of this.surfaces) surface.refresh();
	}

	/** Each saved view is a command, so it can have a hotkey of its own. */
	private registerViewCommands(): void {
		for (const id of this.viewCommands) this.removeCommand(id);
		this.viewCommands = this.settings.views.map((view) => {
			const id = `open-view-${view.id}`;
			this.addCommand({
				id,
				name: t('command.open-view', { name: view.name }),
				callback: () => void this.openMap().then((map) => map?.openSaved(view)),
			});
			return id;
		});
	}

	openOptions(): void {
		openSettingsTab(this.app, this.manifest.id);
	}

	private registerCommands(): void {
		this.addCommand({ id: 'open', name: t('command.open'), callback: () => void this.openMap() });
		this.addCommand({
			id: 'reveal-current-note',
			name: t('command.reveal'),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) void this.openMap().then((map) => map?.reveal(file.path));
				return true;
			},
		});
		this.addCommand({
			id: 'insert',
			name: t('command.insert'),
			editorCallback: (editor) => {
				const { views } = this.settings;
				const insert = (name: string | null) => {
					const view = views.find((item) => item.name === name) ?? null;
					const before = editor.getCursor().ch > 0 ? '\n' : '';
					editor.replaceSelection(before + embedCode(view));
				};
				if (views.length === 0) {
					insert(null);
					return;
				}
				const names = [t('views.whole'), ...views.map((view) => view.name)];
				new PickModal(this.app, t('command.insert'), names, insert).open();
			},
		});
		const onMap = (id: string, name: string, run: (map: MapSurface) => void) => {
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const view = this.app.workspace.getActiveViewOfType(OnixMapView);
					if (!view) return false;
					if (!checking) run(view.surface);
					return true;
				},
			});
		};
		onMap('search', t('command.search'), (map) => map.openSearch());
		onMap('fit', t('command.fit'), (map) => map.fit());
		onMap('tidy', t('command.tidy'), (map) => map.tidy());
		onMap('next-layout', t('command.layout'), (map) => map.nextLayout());
		onMap('next-look', t('command.skin'), (map) => map.nextSkin());
		onMap('toggle-connections', t('command.links'), (map) => map.toggleConnections());
		for (const align of ALIGNMENTS) {
			onMap(`align-${align}`, `${t('align.title')}: ${t(`align.${align}`)}`, (map) => map.setAlign(align));
		}
		onMap('copy-image', t('command.copy'), (map) => void map.copyImage());
		onMap('new-child', t('command.new-child'), (map) => map.createChild());
		onMap('new-sibling', t('command.new-sibling'), (map) => map.createSibling());
		onMap('rename', t('command.rename'), (map) => map.renameCurrent());
	}

	private async openTab(state: MapState): Promise<void> {
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { ...state } });
		await this.app.workspace.revealLeaf(leaf);
	}

	/** Brings an open map to the front, or opens one. */
	private async openMap(rootPath?: string): Promise<MapSurface | null> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | undefined = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getLeaf('tab');
			const state = rootPath ? { root: rootPath } : {};
			await leaf.setViewState({ type: VIEW_TYPE, active: true, state });
			await workspace.revealLeaf(leaf);
			return leaf.view instanceof OnixMapView ? leaf.view.surface : null;
		}
		await workspace.revealLeaf(leaf);
		if (!(leaf.view instanceof OnixMapView)) return null;
		if (rootPath) leaf.view.surface.focusOn(rootPath);
		return leaf.view.surface;
	}

	reindex(): void {
		this.index.rebuild();
		for (const surface of this.surfaces) surface.refresh(true);
	}

	private watchVault(): void {
		const { vault, metadataCache } = this.app;
		this.registerEvent(vault.on('create', () => this.reindexSoon()));
		this.registerEvent(vault.on('delete', () => this.reindexSoon()));
		this.registerEvent(
			vault.on('rename', (file, oldPath) => {
				const { settings } = this;
				let changed = renameKeys(settings.nodeColors, oldPath, file.path);
				for (const mode of LAYOUT_MODES) {
					changed = renameKeys(settings.pins[mode], oldPath, file.path) || changed;
				}
				for (const view of settings.views) {
					const follow = (path: string) =>
						path === oldPath || path.startsWith(`${oldPath}/`) ? file.path + path.slice(oldPath.length) : path;
					const next = { root: follow(view.root), expanded: view.expanded.map(follow) };
					changed ||= next.root !== view.root || next.expanded.some((path, index) => path !== view.expanded[index]);
					Object.assign(view, next);
				}
				if (changed) this.saveSoon();
				for (const surface of this.surfaces) surface.onRename(oldPath, file.path);
				this.reindexSoon();
			}),
		);
		// Content edits only matter when something on a map looks at properties, tags, tasks, dates or links.
		const looks = () => [this.settings, ...[...this.surfaces].map((surface) => surface.host.settings)];
		const readsContent = (rule: Rule) => rule.field === 'property' || rule.field === 'tag';
		const onMetadata = () => {
			const matters = looks().some(
				({ exclude, colorRules, lens, progress, connections, covers, balloonPinned }) =>
					connections ||
					covers ||
					balloonPinned ||
					lens !== null ||
					progress !== 'off' || exclude.some(readsContent) || colorRules.some(readsContent),
			);
			if (matters) this.reindexSoon();
		};
		this.registerEvent(metadataCache.on('changed', onMetadata));
		// Properties of a large vault may still be loading when the app opens.
		this.registerEvent(metadataCache.on('resolved', onMetadata));
	}
}
