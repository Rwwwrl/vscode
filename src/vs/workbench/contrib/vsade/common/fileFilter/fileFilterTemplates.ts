/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IExpression, ParsedPattern, parse } from '../../../../../base/common/glob.js';

/** A named set of gitignore-style globs of `vsade.fileFilter.templates`, written `?name` in a file filter input. */
export interface IFileFilterTemplate {
	readonly name: string;
	/** Equal for two templates that match the same paths. */
	readonly id: string;
	/** Globs that list at least every file the template matches. */
	readonly searchIncludes: IExpression;
	/** Whether the template matches the file at the relative `path`. */
	matches(path: string): boolean;
	/** Whether the template matches every file below the folder at the relative `path`. */
	matchesFolder(path: string): boolean;
	/** Whether a pattern of the template spells out the folder at the relative `path`, or a folder below it. */
	namesFolder(path: string): boolean;
}

interface ITemplatePattern {
	/** Globs that match the files of the pattern. */
	readonly files: readonly string[];
	/** Matches the folders whose whole content belongs to the pattern. */
	readonly folder: string;
	/** The lowercase folders at the start of an anchored pattern, up to the first wildcard, with a trailing `/`. */
	readonly literalPath: string;
}

/**
 * Reads a pattern like a line of a `.gitignore`: without a `/` inside it matches at any depth, else from the root; a
 * folder stands for everything below it, and with a trailing `/` the pattern only matches folders.
 */
function parsePattern(pattern: string): ITemplatePattern | undefined {
	const path = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
	const isInside = /\/\*\*\/*$/.test(path);
	const trimmed = path.replace(/\/\*\*\/*$/, '').replace(/\/+$/, '');
	const isAnchored = isInside || trimmed.includes('/');
	const body = trimmed.replace(/^\/+/, '');
	if (!body) {
		return undefined;
	}

	const glob = isAnchored ? body : `**/${body}`;
	const below = `${glob}/**/*`;
	const segments = isAnchored ? body.toLowerCase().split('/') : [];
	const wildcard = segments.findIndex(segment => /[*?[{]/.test(segment));
	const literalSegments = wildcard === -1 ? segments : segments.slice(0, wildcard);
	return {
		files: isInside || path.endsWith('/') ? [below] : [glob, below],
		folder: `${glob}/**`,
		literalPath: literalSegments.length ? `${literalSegments.join('/')}/` : '',
	};
}

function createTemplate(name: string, patterns: readonly string[]): IFileFilterTemplate | undefined {
	const included: ITemplatePattern[] = [];
	const excepted: ITemplatePattern[] = [];
	for (const raw of patterns) {
		const isException = raw.startsWith('!');
		const pattern = parsePattern(isException ? raw.substring(1) : raw);
		if (pattern) {
			(isException ? excepted : included).push(pattern);
		}
	}
	if (!included.length) {
		return undefined;
	}

	const compile = (globs: readonly string[]): ParsedPattern[] => globs.map(glob => parse(glob, { ignoreCase: true }));
	const includedFiles = included.flatMap(pattern => pattern.files);
	const matchers = compile(includedFiles);
	const exceptionMatchers = compile(excepted.flatMap(pattern => pattern.files));
	const folderMatchers = compile(included.map(pattern => pattern.folder));
	return {
		name,
		id: JSON.stringify([name, ...patterns]),
		searchIncludes: Object.fromEntries(includedFiles.map(glob => [glob, true])),
		matches: path => matchers.some(matches => matches(path)) && !exceptionMatchers.some(matches => matches(path)),
		matchesFolder: path => !excepted.length && folderMatchers.some(matches => matches(path)),
		namesFolder: path => included.some(pattern => pattern.literalPath.startsWith(`${path.toLowerCase()}/`)),
	};
}

/**
 * Compiles the value of `vsade.fileFilter.templates`, by lowercase name. A template without a pattern that includes
 * files is left out, so a project can drop one of the user settings with an empty list.
 */
export function compileFileFilterTemplates(value: unknown): ReadonlyMap<string, IFileFilterTemplate> {
	const templates = new Map<string, IFileFilterTemplate>();
	if (value && typeof value === 'object' && !Array.isArray(value)) {
		for (const [key, raw] of Object.entries(value)) {
			const name = key.trim().replace(/^\?/, '').toLowerCase();
			const patterns = (Array.isArray(raw) ? raw : [raw]).filter(pattern => typeof pattern === 'string').map(pattern => pattern.trim());
			const template = name && createTemplate(name, patterns);
			if (template) {
				templates.set(name, template);
			}
		}
	}
	return templates;
}
