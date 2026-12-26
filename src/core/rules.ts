/** Rules decide which items are hidden from the map, or which color they get. */

export type RuleField = 'property' | 'path' | 'name' | 'tag';
export type RuleOperator = 'is' | 'is-not' | 'contains' | 'exists' | 'missing';

export interface Rule {
	field: RuleField;
	/** Property name. Only used when `field` is `property`. */
	key: string;
	op: RuleOperator;
	value: string;
	enabled: boolean;
}

export interface ColorRule extends Rule {
	color: string;
}

export interface Facts {
	path: string;
	name: string;
	isFolder: boolean;
	tags: () => string[];
	frontmatter: () => Record<string, unknown> | null;
}

export const RULE_FIELDS: RuleField[] = ['property', 'path', 'name', 'tag'];
export const RULE_OPERATORS: Record<RuleField, RuleOperator[]> = {
	property: ['is', 'is-not', 'contains', 'exists', 'missing'],
	path: ['is', 'contains'],
	name: ['is', 'contains'],
	tag: ['is', 'exists', 'missing'],
};

export function operatorNeedsValue(op: RuleOperator): boolean {
	return op !== 'exists' && op !== 'missing';
}

export function stringify(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return JSON.stringify(value) ?? '';
}

/** Lowercases, trims and unwraps `[[Link|alias]]` so values compare the way people read them. */
export function normalizeValue(value: unknown): string {
	let text = stringify(value).trim();
	const link = /^\[\[([^\]|#]+)(?:[^\]]*)\]\]$/.exec(text);
	if (link?.[1]) text = link[1];
	return text.trim().toLowerCase().normalize('NFC');
}

function toList(value: unknown): string[] {
	const items: unknown[] = Array.isArray(value) ? value : [value];
	return items.map(normalizeValue);
}

function isEmpty(value: unknown): boolean {
	if (value === null || value === undefined || value === '') return true;
	return Array.isArray(value) && value.length === 0;
}

export function readProperty(frontmatter: Record<string, unknown> | null, key: string): unknown {
	if (!frontmatter) return undefined;
	if (key in frontmatter) return frontmatter[key];
	const wanted = key.toLowerCase();
	const match = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
	return match === undefined ? undefined : frontmatter[match];
}

function trimSlashes(path: string): string {
	return path.replace(/^\/+|\/+$/g, '');
}

/** A rule that is still being typed must never match everything. */
export function isRuleComplete(rule: Rule): boolean {
	if (rule.field === 'property' && !rule.key.trim()) return false;
	return !operatorNeedsValue(rule.op) || rule.value.trim() !== '';
}

export function matchesRule(rule: Rule, facts: Facts): boolean {
	if (!rule.enabled || !isRuleComplete(rule)) return false;
	const wanted = normalizeValue(rule.value);

	switch (rule.field) {
		case 'path': {
			const path = facts.path.toLowerCase().normalize('NFC');
			const target = trimSlashes(wanted);
			if (!target) return false;
			if (rule.op === 'contains') return path.includes(target);
			return path === target || path.startsWith(target + '/');
		}
		case 'name': {
			const name = facts.name.toLowerCase().normalize('NFC');
			return rule.op === 'contains' ? name.includes(wanted) : name === wanted;
		}
		case 'tag': {
			if (facts.isFolder) return false;
			const tags = facts.tags().map((tag) => tag.replace(/^#/, '').toLowerCase());
			if (rule.op === 'exists') return tags.length > 0;
			if (rule.op === 'missing') return tags.length === 0;
			const tag = wanted.replace(/^#/, '');
			return tags.some((item) => item === tag || item.startsWith(tag + '/'));
		}
		case 'property': {
			if (facts.isFolder) return false;
			const value = readProperty(facts.frontmatter(), rule.key.trim());
			switch (rule.op) {
				case 'exists':
					return value !== undefined;
				case 'missing':
					return value === undefined;
				case 'is':
					return !isEmpty(value) && toList(value).includes(wanted);
				case 'is-not':
					// Notes without the property are left alone: only an explicit different value matches.
					return !isEmpty(value) && !toList(value).includes(wanted);
				case 'contains':
					return !isEmpty(value) && toList(value).some((item) => item.includes(wanted));
			}
		}
	}
}

export function createRule(partial: Partial<Rule> = {}): Rule {
	return { field: 'property', key: '', op: 'is', value: '', enabled: true, ...partial };
}
