/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Schemas } from '../../../../base/common/network.js';
import { URI } from '../../../../base/common/uri.js';

/**
 * What a `git:` document opened by the fork's Branch Changes view stands for. The git extension
 * reads only `path`, `ref` and `submoduleOf` from the query, so it ignores this extra key.
 */
export interface IGitResourceContext {
	/**
	 * `commit`: a side of a diff of selected commits, the content of the file at {@link IGitResource.ref}.
	 * `base`: the original side of a diff of all the changes of a branch, the file at its merge base.
	 */
	readonly kind: 'commit' | 'base';
	/** The file system path of the root of the repository. */
	readonly root: string;
	/** For the newest side of a range of commits: the oldest commit of the range. */
	readonly oldest?: string;
}

/** A document of the git extension: the content of a file at a ref (`''` or `'~'` is the index). */
export interface IGitResource {
	/** The file in the working tree. */
	readonly file: URI;
	readonly ref: string;
	/** Set when the document is the diff of a submodule rather than the content of a file. */
	readonly submoduleOf?: string;
	/** Set when the document was opened by the Branch Changes view. */
	readonly context?: IGitResourceContext;
}

/**
 * Parses a `git:` resource of the git extension, which keeps the path of the file in the query
 * because its own path can carry a suffix.
 */
export function parseGitResource(resource: URI): IGitResource | undefined {
	if (resource.scheme !== Schemas.git) {
		return undefined;
	}

	let query: { path?: unknown; ref?: unknown; submoduleOf?: unknown; vsade?: unknown };
	try {
		query = JSON.parse(resource.query);
	} catch {
		return undefined; // not a resource of the git extension
	}

	if (!query || typeof query.path !== 'string' || !query.path) {
		return undefined;
	}

	const context = parseGitResourceContext(query.vsade);
	return {
		file: URI.file(query.path),
		ref: typeof query.ref === 'string' ? query.ref : '',
		...(typeof query.submoduleOf === 'string' ? { submoduleOf: query.submoduleOf } : {}),
		...(context ? { context } : {}),
	};
}

function parseGitResourceContext(value: unknown): IGitResourceContext | undefined {
	if (!value || typeof value !== 'object') {
		return undefined;
	}

	const { kind, root, oldest } = value as { kind?: unknown; root?: unknown; oldest?: unknown };
	if ((kind !== 'commit' && kind !== 'base') || typeof root !== 'string' || !root) {
		return undefined;
	}

	return {
		kind,
		root,
		...(typeof oldest === 'string' && oldest ? { oldest } : {}),
	};
}

/**
 * The `git:` document of the content of `file` at `ref`, in the form the git extension's
 * `toGitUri` creates, with the fork's {@link IGitResourceContext} when one is given.
 */
export function toGitResource(file: URI, ref: string, context?: IGitResourceContext): URI {
	// `vsade` is the fork's key next to those of the git extension
	const query: { path: string; ref: string; vsade?: IGitResourceContext } = context ? { path: file.fsPath, ref, vsade: context } : { path: file.fsPath, ref };
	return file.with({ scheme: Schemas.git, query: JSON.stringify(query) });
}

/**
 * Whether `resource` is the original side of a diff of all the changes of a branch, which the
 * Branch Changes view opens from the file at the merge base of the branch to the working tree file.
 */
export function isBranchChangesBaseResource(resource: URI): boolean {
	return parseGitResource(resource)?.context?.kind === 'base';
}
