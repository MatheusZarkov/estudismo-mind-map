import { type App, debounce, type Setting, TFile, TFolder } from 'obsidian';
import {
	type ColorRule,
	isRuleComplete,
	matchesRule,
	operatorNeedsValue,
	type Rule,
	RULE_FIELDS,
	RULE_OPERATORS,
	type RuleField,
	type RuleOperator,
} from '../core/rules';
import { factsFor } from '../core/vault-index';
import { t } from '../i18n';
import { getPropertyNames, getPropertyValues } from '../integrations/internals';
import { TextSuggest } from './suggest';

function countMatches(app: App, rule: Rule): number {
	let count = 0;
	for (const file of app.vault.getAllLoadedFiles()) {
		if (file instanceof TFolder && file.isRoot()) continue;
		if (matchesRule({ ...rule, enabled: true }, factsFor(app, file))) count++;
	}
	return count;
}

function valueOptions(app: App, rule: Rule): string[] {
	switch (rule.field) {
		case 'property':
			return rule.key ? getPropertyValues(app, rule.key) : [];
		case 'path':
			return app.vault
				.getAllFolders()
				.map((folder) => folder.path)
				.sort((a, b) => a.localeCompare(b));
		case 'tag': {
			const tags = new Set<string>();
			for (const file of app.vault.getMarkdownFiles()) {
				for (const tag of factsFor(app, file).tags()) tags.add(tag);
			}
			return [...tags].sort((a, b) => a.localeCompare(b));
		}
		case 'name':
			return app.vault
				.getAllLoadedFiles()
				.filter((file) => file instanceof TFile)
				.map((file) => file.basename);
	}
}

/** One editable line: property, condition, value and how many items it reaches. */
export function renderRule(app: App, setting: Setting, rule: Rule | ColorRule, onChange: () => void): void {
	setting.settingEl.addClass('onix-rule');
	setting.infoEl.remove();
	const { controlEl } = setting;
	const status = createDiv({ cls: 'onix-rule-status' });

	const refreshStatus = () => {
		const isReady = isRuleComplete(rule);
		setting.settingEl.toggleClass('is-incomplete', !isReady);
		status.setText(isReady ? t('rule.matches', { count: countMatches(app, rule) }) : t('rule.incomplete'));
	};
	const commit = debounce(
		() => {
			refreshStatus();
			onChange();
		},
		350,
		true,
	);

	const draw = () => {
		controlEl.empty();
		setting.components = [];
		if ('color' in rule) {
			setting.addColorPicker((picker) =>
				picker.setValue(rule.color).onChange((value) => {
					rule.color = value;
					commit();
				}),
			);
		}
		setting.addDropdown((dropdown) => {
			for (const field of RULE_FIELDS) dropdown.addOption(field, t(`rule.field.${field}`));
			dropdown.selectEl.setAttr('aria-label', t('rule.field'));
			dropdown.setValue(rule.field).onChange((value) => {
				rule.field = value as RuleField;
				if (!RULE_OPERATORS[rule.field].includes(rule.op)) rule.op = 'is';
				rule.value = '';
				draw();
				commit();
			});
		});
		if (rule.field === 'property') {
			setting.addText((text) => {
				text.setPlaceholder(t('rule.key')).setValue(rule.key);
				text.inputEl.setAttr('aria-label', t('rule.key'));
				const update = (value: string) => {
					rule.key = value;
					commit();
				};
				text.onChange(update);
				new TextSuggest(app, text.inputEl, () => getPropertyNames(app), update);
			});
		}
		setting.addDropdown((dropdown) => {
			for (const op of RULE_OPERATORS[rule.field]) dropdown.addOption(op, t(`rule.op.${op}`));
			dropdown.selectEl.setAttr('aria-label', t('rule.operator'));
			dropdown.setValue(rule.op).onChange((value) => {
				rule.op = value as RuleOperator;
				draw();
				commit();
			});
		});
		if (operatorNeedsValue(rule.op)) {
			setting.addText((text) => {
				text.setPlaceholder(t('rule.value')).setValue(rule.value);
				text.inputEl.setAttr('aria-label', t('rule.value'));
				const update = (value: string) => {
					rule.value = value;
					commit();
				};
				text.onChange(update);
				new TextSuggest(app, text.inputEl, () => valueOptions(app, rule), update);
			});
		}
		setting.addToggle((toggle) =>
			toggle
				.setTooltip(t('rule.enabled'))
				.setValue(rule.enabled)
				.onChange((value) => {
					rule.enabled = value;
					commit();
				}),
		);
		controlEl.append(status);
	};
	draw();
	refreshStatus();
}
