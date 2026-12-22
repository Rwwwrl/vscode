/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Schemas } from '../../../../../base/common/network.js';
import { sep } from '../../../../../base/common/path.js';
import { basename, isEqualOrParent, relativePath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IRange } from '../../../../../editor/common/core/range.js';
import { IGitResource, parseGitResource } from '../gitResource.js';
import { CLAUDE_CODE_WEBVIEW_VIEW_TYPE, CODEX_CUSTOM_EDITOR_VIEW_TYPE, IAgentDockEditorDescriptor, isAgentDockWebview, TERMINAL_EDITOR_TYPE_ID } from './agentDock.js';

/** The tabs of the Agent Dock that take dropped files. */
export const enum AgentDockDropTargetKind {
	/** Takes the paths, typed into the terminal. */
	Terminal = 'terminal',
	/** Takes an @-mention of each file, inserted into the chat input. */
	ClaudeCode = 'claudeCode',
	/** Takes each file as context of the message being written. */
	Codex = 'codex',
}

/** What a dropped file goes into when `editor` is the active tab of a group of the dock, if anything. */
export function getAgentDockDropTargetKind(editor: IAgentDockEditorDescriptor | undefined): AgentDockDropTargetKind | undefined {
	if (!editor) {
		return undefined;
	}

	if (editor.typeId === TERMINAL_EDITOR_TYPE_ID) {
		return AgentDockDropTargetKind.Terminal;
	}

	if (isAgentDockWebview(editor, [CLAUDE_CODE_WEBVIEW_VIEW_TYPE])) {
		return AgentDockDropTargetKind.ClaudeCode;
	}

	if (isAgentDockWebview(editor, [CODEX_CUSTOM_EDITOR_VIEW_TYPE])) {
		return AgentDockDropTargetKind.Codex;
	}

	return undefined;
}

/** What the dock needs to know of a drag to decide whether its files go into the tab under it. */
export interface IAgentDockDrag {
	/** Whether the drag carries resources, such as files from the Explorer or an editor tab. */
	readonly carriesResources: boolean;
	/** Whether the drag carries the selection of an editor, from its badge, or commits, from the History view of Branch Changes. */
	readonly carriesSelection: boolean;
	/** Whether an editor group is dragged. */
	readonly draggingGroup: boolean;
	/** Whether terminals are dragged, such as from the list of terminals. */
	readonly draggingTerminals: boolean;
	/** Whether a dragged editor is one the dock holds, such as a terminal or an agent panel. */
	readonly draggingDockEditor: boolean;
}

/**
 * Whether the files or the selection of a drag go into the tab under it. Groups, terminals and the dock's own editors keep
 * the workbench's handling: they move or split groups.
 */
export function isAgentDockFileDrag(drag: IAgentDockDrag): boolean {
	if (drag.carriesSelection) {
		return true;
	}

	return drag.carriesResources && !drag.draggingGroup && !drag.draggingTerminals && !drag.draggingDockEditor;
}

/**
 * The files to insert for the resources of a drop, in order and once each: a resource of the git extension, such as the
 * modified side of a diff of staged changes, stands for its file in the working tree, and everything else that is not a
 * file, such as an untitled editor or a terminal, is left out.
 */
export function normalizeAgentDockDropResources(resources: readonly URI[]): URI[] {
	const result: URI[] = [];
	const seen = new Set<string>();
	for (const resource of resources) {
		const file = toFile(resource);
		if (!file) {
			continue;
		}

		const key = file.toString();
		if (!seen.has(key)) {
			seen.add(key);
			result.push(file);
		}
	}

	return result;
}

function toFile(resource: URI): URI | undefined {
	if (resource.scheme === Schemas.file) {
		return resource.with({ query: '', fragment: '' }); // a selection, such as of a dragged editor
	}

	return parseGitResource(resource)?.file;
}

/**
 * The commit that a file is referred to in, instead of the file in the working tree: the document of a file in the diff of
 * a commit, or of a range of commits, that the Branch Changes view opens.
 */
export interface IAgentDockCommit {
	/** The commit the document shows, which is the newest commit of a range. */
	readonly newest: string;
	/** For a range of commits: its oldest commit. */
	readonly oldest?: string;
	/** The file system path of the root of the repository, which the paths of references are relative to. */
	readonly root: string;
}

/** A file to insert, with the commit it is referred to in when it is a document of a commit. */
export interface IAgentDockDropEntry {
	/** The file or folder on disk: for a commit, the file in the working tree, which has the path of the one in the commit. */
	readonly resource: URI;
	readonly commit?: IAgentDockCommit;
}

/** The commit that the `git:` document `git` shows, unless it does not belong to a commit (see {@link IAgentDockCommit}). */
function toCommit(git: IGitResource): IAgentDockCommit | undefined {
	const { context, ref } = git;
	if (context?.kind !== 'commit' || !ref || ref === '~') {
		return undefined;
	}

	return { newest: ref, ...(context.oldest ? { oldest: context.oldest } : {}), root: context.root };
}

/**
 * The entries to insert for the resources of a drop, in order and once each, as {@link normalizeAgentDockDropResources}
 * has them, except that a document of a commit stays with its commit, as a reference to the file in that commit: the same
 * file in two commits is two entries, and a file of the working tree is another.
 */
export function resolveAgentDockDropResources(resources: readonly URI[]): IAgentDockDropEntry[] {
	const result: IAgentDockDropEntry[] = [];
	const seen = new Set<string>();
	for (const resource of resources) {
		const git = parseGitResource(resource);
		const commit = git && toCommit(git);
		const file = git ? git.file : toFile(resource);
		if (!file) {
			continue;
		}

		const key = commit ? `${commit.root}\n${commit.oldest ?? ''}\n${commit.newest}\n${file.toString()}` : file.toString();
		if (!seen.has(key)) {
			seen.add(key);
			result.push(commit ? { resource: file, commit } : { resource: file });
		}
	}

	return result;
}

/**
 * The path of `file` in the references to `commit`: relative to the root of its repository, with `/` as separator on every
 * platform. The path of the file itself when it is not in the repository.
 */
export function getAgentDockCommitPath(file: URI, commit: IAgentDockCommit): string {
	const root = URI.file(commit.root);
	return (isEqualOrParent(file, root) ? relativePath(root, file) : undefined) || file.fsPath;
}

/** The length of the hashes of commits in references to them. */
const COMMIT_HASH_LENGTH = 8;

/**
 * The reference to a file in a commit, or in a range of commits, that is inserted instead of a path:
 * `commit: a1b2c3d4, file = src/app.py lines: 10-18`, and `commits: 0f1e2d3c^..a1b2c3d4, file = ...` for a range, from the
 * oldest to the newest commit. Without `range`, it refers to the whole file; a range of one line is the number of the line.
 */
export function formatAgentDockCommitReference(commit: IAgentDockCommit, path: string, range?: { readonly startLineNumber: number; readonly endLineNumber: number }): string {
	const lines = !range ? '' : range.startLineNumber === range.endLineNumber ? ` lines: ${range.startLineNumber}` : ` lines: ${range.startLineNumber}-${range.endLineNumber}`;
	return `${formatAgentDockCommits(commit)}, file = ${path}${lines}`;
}

/** The data type of a drag of commits into the dock, such as from the History view of Branch Changes. */
export const AGENT_DOCK_COMMITS_DATA_TRANSFER = 'application/vnd.code.vsade.commits';

/** Commits dragged into the dock: one, or the range from `oldest` to `newest`. */
export interface IAgentDockCommits {
	readonly newest: string;
	readonly oldest?: string;
}

/** The reference to commits: `commit: a1b2c3d4`, or `commits: 0f1e2d3c^..a1b2c3d4` for a range from the oldest to the newest. */
export function formatAgentDockCommits(commits: IAgentDockCommits): string {
	const newest = commits.newest.slice(0, COMMIT_HASH_LENGTH);
	const oldest = commits.oldest?.slice(0, COMMIT_HASH_LENGTH);
	return oldest && oldest !== newest ? `commits: ${oldest}^..${newest}` : `commit: ${newest}`;
}

/** The data of a drag of `commits`, for {@link AGENT_DOCK_COMMITS_DATA_TRANSFER}. */
export function serializeAgentDockCommits(commits: IAgentDockCommits): string {
	return JSON.stringify(commits);
}

export function parseAgentDockCommits(data: string): IAgentDockCommits | undefined {
	try {
		const { newest, oldest } = JSON.parse(data) as { newest?: unknown; oldest?: unknown };
		if (typeof newest === 'string' && newest) {
			return { newest, ...(typeof oldest === 'string' && oldest && oldest !== newest ? { oldest } : {}) };
		}
	} catch {
		// not commits
	}

	return undefined;
}

/** What the page of a dropped tab of the integrated browser goes in as: the link of a web page, or the file of a local one. */
export type AgentDockBrowserPage =
	| { readonly kind: 'link'; readonly link: string }
	| { readonly kind: 'file'; readonly resource: URI };

/**
 * What a dropped tab of the integrated browser that shows `url` goes in as: the URL of a web page, as the browser has it,
 * or the file of a local page, which goes in as a dropped file does. Nothing for any other page, such as `about:blank`.
 */
export function resolveAgentDockBrowserUrl(url: string | undefined): AgentDockBrowserPage | undefined {
	const parsed = url ? URL.parse(url) : null;
	if (!url || !parsed) {
		return undefined;
	}

	if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
		return { kind: 'link', link: url };
	}

	if (parsed.protocol === 'file:') {
		return { kind: 'file', resource: URI.parse(url).with({ query: '', fragment: '' }) };
	}

	return undefined;
}

/** The links of dropped tabs of the integrated browser, once each and in order, as the text to insert. */
export function formatAgentDockLinks(links: readonly string[]): string {
	return [...new Set(links)].join(' ');
}

/** A workspace folder, as {@link getAgentDockRelativePath} needs it. */
export interface IAgentDockWorkspaceFolder {
	readonly uri: URI;
	readonly name: string;
}

/**
 * The path of `resource` as the Claude Code extension writes it in an @-mention, which is what
 * `vscode.workspace.asRelativePath` gives: relative to `folder`, the workspace folder of the resource, and starting with
 * the folder's name when `includeFolderName`, as in a workspace of several folders; the absolute path otherwise.
 */
export function getAgentDockRelativePath(resource: URI, folder: IAgentDockWorkspaceFolder | undefined, includeFolderName: boolean): string {
	const relative = folder ? relativePath(folder.uri, resource) : undefined;
	if (!folder || !relative) {
		return resource.fsPath;
	}

	return includeFolderName ? `${folder.name}/${relative}` : relative;
}

/**
 * The @-mention of `path` for Claude Code, unless it cannot be one: Claude Code would read a `#` as the start of a range
 * of lines and a `"` as the end of a quoted path.
 */
export function getAgentDockMention(path: string): string | undefined {
	if (!path || path.includes('#') || path.includes('"')) {
		return undefined;
	}

	return `@${path}`;
}

/** The type of the data of a drag of the selection of an editor, which its badge starts. */
export const AGENT_DOCK_SELECTION_DATA_TRANSFER = 'application/vnd.code.vsade.selection';

/** The selection of an editor that is dragged into the dock. */
export interface IAgentDockSelection {
	/**
	 * The file on disk that the selection refers to: the file of the editor, or the file in the working tree that a
	 * read-only version of it stands for, such as the staged version in a diff of the Source Control view.
	 */
	readonly resource: URI;
	/** The first and the last line of the selection, from 1, in the editor it was made in. */
	readonly startLineNumber: number;
	readonly endLineNumber: number;
	/** The selected text. */
	readonly text: string;
	/** The whole of the lines of the selection, which find them in the file on disk when their numbers differ there. */
	readonly lines: readonly string[];
	/**
	 * Set when the editor shows the file in a commit (see {@link IAgentDockCommit}): the reference is to those lines of the
	 * commit, as numbered in the editor, and not to lines of the file on disk.
	 */
	readonly commit?: IAgentDockCommit;
}

/**
 * The selection `range` of the editor of `resource` with the `text` in it; `getLineContent` gives the text of a line of
 * the editor. A selection that ends at the start of a line ends with the line before: nothing of that last line is
 * selected. Nothing for an editor of anything but a file (see {@link normalizeAgentDockDropResources}). The selection in the
 * document of a commit carries the commit.
 */
export function createAgentDockSelection(resource: URI, range: IRange, text: string, getLineContent: (lineNumber: number) => string): IAgentDockSelection | undefined {
	const [entry] = resolveAgentDockDropResources([resource]);
	if (!entry) {
		return undefined;
	}

	const endsBeforeLine = range.endColumn === 1 && range.endLineNumber > range.startLineNumber;
	const endLineNumber = endsBeforeLine ? range.endLineNumber - 1 : range.endLineNumber;
	const lines: string[] = [];
	for (let lineNumber = range.startLineNumber; lineNumber <= endLineNumber; lineNumber++) {
		lines.push(getLineContent(lineNumber));
	}

	return { resource: entry.resource, startLineNumber: range.startLineNumber, endLineNumber, text, lines, ...(entry.commit ? { commit: entry.commit } : {}) };
}

/**
 * Where the lines of `selection` are in `content`, the text of its file on disk, for a reference to them: where they were
 * selected when they are still there, such as from the file itself, saved; else where they are nearest to that, such as
 * from the staged version of a file that changed since, or from an editor with unsaved changes. Nothing when they are not
 * in the file, as a reference would point at other lines.
 */
export function locateAgentDockSelection(content: string, selection: IAgentDockSelection): { readonly startLineNumber: number; readonly endLineNumber: number } | undefined {
	const fileLines = content.split(/\r\n|\r|\n/);
	const count = selection.lines.length;
	const matchesAt = (index: number) => {
		for (let offset = 0; offset < count; offset++) {
			if (fileLines[index + offset] !== selection.lines[offset]) {
				return false;
			}
		}
		return true;
	};

	const selectedIndex = selection.startLineNumber - 1;
	let bestIndex: number | undefined;
	for (let index = 0; index + count <= fileLines.length; index++) {
		if (matchesAt(index) && (bestIndex === undefined || Math.abs(index - selectedIndex) < Math.abs(bestIndex - selectedIndex))) {
			bestIndex = index;
		}
	}

	return bestIndex === undefined ? undefined : { startLineNumber: bestIndex + 1, endLineNumber: bestIndex + count };
}

/** The data of a drag of `selection`, for {@link AGENT_DOCK_SELECTION_DATA_TRANSFER}. */
export function serializeAgentDockSelection(selection: IAgentDockSelection): string {
	return JSON.stringify({ ...selection, resource: selection.resource.toString() });
}

/** The selection of the data of a drag, unless the data is not of a selection. */
export function parseAgentDockSelection(data: string): IAgentDockSelection | undefined {
	try {
		const { resource, startLineNumber, endLineNumber, text, lines, commit } = JSON.parse(data) as { [key: string]: unknown };
		if (typeof resource === 'string' && Number.isInteger(startLineNumber) && Number.isInteger(endLineNumber) && typeof text === 'string'
			&& Array.isArray(lines) && lines.every(line => typeof line === 'string')) {
			const parsedCommit = parseCommit(commit);
			return { resource: URI.parse(resource), startLineNumber: startLineNumber as number, endLineNumber: endLineNumber as number, text, lines, ...(parsedCommit ? { commit: parsedCommit } : {}) };
		}
	} catch {
		// not a selection
	}

	return undefined;
}

function parseCommit(value: unknown): IAgentDockCommit | undefined {
	if (!value || typeof value !== 'object') {
		return undefined;
	}

	const { newest, oldest, root } = value as { newest?: unknown; oldest?: unknown; root?: unknown };
	if (typeof newest !== 'string' || !newest || typeof root !== 'string' || !root) {
		return undefined;
	}

	return { newest, ...(typeof oldest === 'string' && oldest ? { oldest } : {}), root };
}

/**
 * The path of `resource` for the command line of Claude Code in a terminal: relative to `cwd`, the working directory of
 * the terminal, when the resource is in it; the absolute path otherwise.
 */
export function getAgentDockTerminalPath(resource: URI, cwd: URI | undefined): string {
	const relative = cwd && isEqualOrParent(resource, cwd) ? relativePath(cwd, resource) : undefined;
	return relative || resource.fsPath;
}

/**
 * The @-mention of the lines `range` in the file at `path` as Claude Code writes it, unless the path cannot be
 * mentioned (see {@link getAgentDockMention}): `@path#3-5` in the chat input of its panel, where its "Insert @-Mention"
 * command writes it, and `@path#L3-5` on its command line, in a terminal.
 */
export function getAgentDockSelectionMention(path: string, range: { readonly startLineNumber: number; readonly endLineNumber: number }, target: AgentDockDropTargetKind): string | undefined {
	const mention = getAgentDockMention(path);
	if (!mention) {
		return undefined;
	}

	const lines = range.startLineNumber === range.endLineNumber ? `${range.startLineNumber}` : `${range.startLineNumber}-${range.endLineNumber}`;
	return `${mention}#${target === AgentDockDropTargetKind.Terminal ? 'L' : ''}${lines}`;
}

/**
 * The message the Claude Code extension posts to its panel for its "Insert @-Mention" command. The message is private to
 * the extension: this is its shape in version 2.1.325. The panel inserts text that does not start with `@` as it is, which
 * is how references to commits go in (checked in versions 2.1.325 and 2.1.337).
 */
export interface IClaudeCodeInsertAtMentionMessage {
	readonly type: 'from-extension';
	readonly message: {
		readonly type: 'request';
		readonly channelId: '';
		readonly requestId: '';
		readonly request: { readonly type: 'insert_at_mention'; readonly text: string };
	};
}

/** The message that inserts `text` into the chat input of a Claude Code panel and focuses it. */
export function createClaudeCodeInsertAtMentionMessage(text: string): IClaudeCodeInsertAtMentionMessage {
	return {
		type: 'from-extension',
		message: {
			type: 'request',
			channelId: '',
			requestId: '',
			request: { type: 'insert_at_mention', text },
		},
	};
}

/**
 * The message the Codex extension posts to a conversation for its "Add File to Codex Chat" and "Add to Codex Chat"
 * commands. The message is private to the extension: this is its shape in version 26.1120.50957.
 */
export interface ICodexAddContextFileMessage {
	readonly type: 'add-context-file';
	readonly file: {
		readonly label: string;
		readonly path: string;
		readonly fsPath: string;
		readonly startLine?: number;
		readonly endLine?: number;
	};
}

/** What {@link createCodexAddContextFileMessage} adds: a folder, or the lines of a file, from 1. */
export type CodexContextTarget =
	| { readonly kind: 'file' }
	| { readonly kind: 'folder' }
	| { readonly kind: 'lines'; readonly startLineNumber: number; readonly endLineNumber: number };

/**
 * The message that adds `resource` to the context of the message being written in a Codex conversation, as `target`
 * says. Codex tells a folder by the separator its path ends with.
 */
export function createCodexAddContextFileMessage(resource: URI, target: CodexContextTarget): ICodexAddContextFileMessage {
	const path = target.kind === 'folder' && !resource.fsPath.endsWith(sep) ? `${resource.fsPath}${sep}` : resource.fsPath;
	const file = { label: basename(resource), path, fsPath: path };
	return { type: 'add-context-file', file: target.kind === 'lines' ? { ...file, startLine: target.startLineNumber, endLine: target.endLineNumber } : file };
}

/**
 * The message the Codex extension's webview takes to insert text into the message being written (`insertTextAtSelection` of
 * its composer), which Codex posts to itself for a hardware controller: `add-context-file` cannot carry free text. The
 * message is private to the extension: this is its shape in versions 26.1120.50957 and 26.1123.92249, and it reaches the
 * webview like {@link ICodexAddContextFileMessage}.
 */
export interface ICodexInsertComposerTextMessage {
	readonly type: 'codex-micro-insert-composer-text';
	readonly text: string;
}

/** The message that inserts `text` into the message being written in a Codex conversation, and focuses it. */
export function createCodexInsertComposerTextMessage(text: string): ICodexInsertComposerTextMessage {
	return { type: 'codex-micro-insert-composer-text', text };
}
