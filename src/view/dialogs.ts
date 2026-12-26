import { type App, ExtraButtonComponent, FuzzySuggestModal, Modal, Setting } from 'obsidian';
import { createRule } from '../core/rules';
import { t } from '../i18n';
import { getPropertyNames, getPropertyValues } from '../integrations/internals';
import { renderRule } from '../settings/rule-row';
import { TextSuggest } from '../settings/suggest';
import type { OnixHost } from './host';

/** Asks for one line of text. */
export class NameModal extends Modal {
	constructor(
		app: App,
		title: string,
		private value: string,
		private readonly onSubmit: (value: string) => void,
	) {
		super(app);
		this.setTitle(title);
	}

	override onOpen(): void {
		const submit = () => {
			const name = this.value.trim();
			if (!name) return;
			this.close();
			this.onSubmit(name);
		};
		new Setting(this.contentEl).setName(t('views.name')).addText((text) => {
			text.setValue(this.value).onChange((value) => (this.value = value));
			text.inputEl.addEventListener('keydown', (event) => {
				if (event.key !== 'Enter' || event.isComposing) return;
				event.preventDefault();
				submit();
			});
			text.inputEl.select();
		});
		new Setting(this.contentEl).addButton((button) => button.setButtonText(t('views.confirm')).setCta().onClick(submit));
	}
}

/** Picks one item from a list by typing part of its name. */
export class PickModal extends FuzzySuggestModal<string> {
	constructor(
		app: App,
		placeholder: string,
		private readonly options: string[],
		private readonly onPick: (option: string) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	override getItems(): string[] {
		return this.options;
	}

	override getItemText(item: string): string {
		return item;
	}

	override onChooseItem(item: string): void {
		this.onPick(item);
	}
}

/** Filters of the map on screen, which may be a saved view with filters of its own. */
export class FilterModal extends Modal {
	constructor(
		app: App,
		private readonly host: OnixHost,
		title: string,
	) {
		super(app);
		this.setTitle(title);
		this.modalEl.addClass('onix-filter-modal');
	}

	override onOpen(): void {
		this.render();
	}

	private render(): void {
		const { contentEl, host } = this;
		const { exclude } = host.settings;
		contentEl.empty();
		if (exclude.length === 0) contentEl.createEl('p', { text: t('settings.filters.empty') });
		exclude.forEach((rule, index) => {
			const setting = new Setting(contentEl);
			renderRule(this.app, setting, rule, () => host.applySettings('filters'));
			new ExtraButtonComponent(setting.settingEl)
				.setIcon('trash-2')
				.setTooltip(t('views.filters.remove'))
				.onClick(() => {
					exclude.splice(index, 1);
					host.applySettings('filters');
					this.render();
				});
		});
		new Setting(contentEl).addButton((button) =>
			button.setButtonText(t('settings.filters.add')).onClick(() => {
				exclude.push(createRule());
				this.render();
			}),
		);
	}
}

/** Which property, and which of its values, count as ready. */
export class ProgressModal extends Modal {
	private key: string;
	private ready: string;

	constructor(
		app: App,
		private readonly host: OnixHost,
	) {
		super(app);
		this.key = host.settings.progressKey;
		this.ready = host.settings.progressDone;
		this.setTitle(t('progress.title'));
	}

	override onOpen(): void {
		const { contentEl, host } = this;
		new Setting(contentEl)
			.setName(t('rule.key'))
			.addText((text) => {
				text.setValue(this.key).onChange((value) => (this.key = value));
				new TextSuggest(this.app, text.inputEl, () => getPropertyNames(this.app), (value) => (this.key = value));
			});
		new Setting(contentEl)
			.setName(t('settings.progress-done'))
			.setDesc(t('settings.progress-done.desc'))
			.addText((text) => {
				text.setValue(this.ready).onChange((value) => (this.ready = value));
				new TextSuggest(
					this.app,
					text.inputEl,
					() => (this.key ? getPropertyValues(this.app, this.key) : []),
					(value) => (this.ready = value),
				);
			});
		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText(t('views.confirm'))
				.setCta()
				.onClick(() => {
					const { settings } = host;
					settings.progress = 'property';
					settings.progressKey = this.key.trim();
					settings.progressDone = this.ready.trim();
					host.applySettings('filters');
					this.close();
				}),
		);
	}
}
