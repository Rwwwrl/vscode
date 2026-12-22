/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { sep } from '../../../../../../base/common/path.js';
import { URI } from '../../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../../base/test/common/utils.js';
import { CUSTOM_EDITOR_TYPE_ID, TERMINAL_EDITOR_TYPE_ID, WEBVIEW_EDITOR_TYPE_ID } from '../../../common/agentDock/agentDock.js';
import { toGitResource } from '../../../common/gitResource.js';
import { AgentDockDropTargetKind, createAgentDockSelection, createClaudeCodeInsertAtMentionMessage, createCodexAddContextFileMessage, createCodexInsertComposerTextMessage, formatAgentDockCommitReference, formatAgentDockCommits, formatAgentDockLinks, getAgentDockCommitPath, getAgentDockDropTargetKind, getAgentDockMention, getAgentDockRelativePath, getAgentDockSelectionMention, getAgentDockTerminalPath, IAgentDockCommit, IAgentDockDrag, IAgentDockSelection, isAgentDockFileDrag, locateAgentDockSelection, normalizeAgentDockDropResources, parseAgentDockCommits, parseAgentDockSelection, resolveAgentDockBrowserUrl, resolveAgentDockDropResources, serializeAgentDockCommits, serializeAgentDockSelection } from '../../../common/agentDock/agentDockDrop.js';

suite('Agent Dock Drop', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('takes files into terminals, Claude Code and Codex only', () => {
		assert.deepStrictEqual([
			getAgentDockDropTargetKind({ typeId: TERMINAL_EDITOR_TYPE_ID }),
			getAgentDockDropTargetKind({ typeId: WEBVIEW_EDITOR_TYPE_ID, viewType: 'mainThreadWebview-claudeVSCodePanel' }),
			getAgentDockDropTargetKind({ typeId: CUSTOM_EDITOR_TYPE_ID, viewType: 'chatgpt.conversationEditor' }),
			getAgentDockDropTargetKind({ typeId: WEBVIEW_EDITOR_TYPE_ID, viewType: 'mainThreadWebview-otherAgentPanel' }),
			getAgentDockDropTargetKind({ typeId: 'workbench.editors.files.fileEditorInput' }),
			getAgentDockDropTargetKind(undefined),
		], ['terminal', 'claudeCode', 'codex', undefined, undefined, undefined]);
	});

	test('takes drags of files and selections, but not of groups, terminals or tabs of the dock', () => {
		const files: IAgentDockDrag = { carriesResources: true, carriesSelection: false, draggingGroup: false, draggingTerminals: false, draggingDockEditor: false };
		const selection: IAgentDockDrag = { ...files, carriesResources: false, carriesSelection: true };

		assert.deepStrictEqual([
			isAgentDockFileDrag(files),
			isAgentDockFileDrag({ ...files, carriesResources: false }),
			isAgentDockFileDrag({ ...files, draggingGroup: true }),
			isAgentDockFileDrag({ ...files, draggingTerminals: true }),
			isAgentDockFileDrag({ ...files, draggingDockEditor: true }),
			isAgentDockFileDrag(selection),
		], [true, false, false, false, false, true]);
	});

	test('drops files, the working tree file of a git resource, and each once', () => {
		const file = URI.file('/repo/src/a.ts');
		const staged = URI.from({ scheme: 'git', path: '/repo/src/b.ts.git', query: JSON.stringify({ path: '/repo/src/b.ts', ref: '' }) });

		const result = normalizeAgentDockDropResources([
			file,
			file.with({ fragment: 'L3-5' }),
			staged,
			URI.from({ scheme: 'git', path: '/repo/src/c.ts', query: 'not json' }),
			URI.from({ scheme: 'untitled', path: 'Untitled-1' }),
			URI.from({ scheme: 'vscode-terminal', path: '/1/2' }),
			URI.file('/repo/docs'),
		]);

		assert.deepStrictEqual(result.map(resource => resource.toString()), [
			'file:///repo/src/a.ts',
			'file:///repo/src/b.ts',
			'file:///repo/docs',
		]);
	});

	test('mentions paths as Claude Code writes them', () => {
		const folder = { uri: URI.file('/repo'), name: 'repo' };
		const file = URI.file('/repo/src/a.ts');

		assert.deepStrictEqual([
			getAgentDockRelativePath(file, folder, false),
			getAgentDockRelativePath(file, folder, true),
			getAgentDockRelativePath(URI.file('/elsewhere/b.ts'), undefined, false),
			getAgentDockRelativePath(folder.uri, folder, false),
			getAgentDockMention('src/a.ts'),
			getAgentDockMention('src/my file.ts'),
			getAgentDockMention('src/#1.ts'),
			getAgentDockMention('src/"a".ts'),
		], [
			'src/a.ts',
			'repo/src/a.ts',
			URI.file('/elsewhere/b.ts').fsPath,
			folder.uri.fsPath,
			'@src/a.ts',
			'@src/my file.ts',
			undefined,
			undefined,
		]);
	});

	test('drags the selected lines of a file or of a read-only version of one, without a last line that nothing of is selected', () => {
		const file = URI.file('/repo/src/a.ts');
		const staged = URI.from({ scheme: 'git', path: '/repo/src/a.ts', query: JSON.stringify({ path: '/repo/src/a.ts', ref: '' }) });
		const getLineContent = (lineNumber: number) => `line ${lineNumber}`;
		const summarize = (selection: IAgentDockSelection | undefined) => selection && [selection.resource.toString(), selection.startLineNumber, selection.endLineNumber, selection.lines];

		assert.deepStrictEqual([
			createAgentDockSelection(file, { startLineNumber: 3, startColumn: 5, endLineNumber: 5, endColumn: 2 }, 'text', getLineContent),
			createAgentDockSelection(file, { startLineNumber: 3, startColumn: 1, endLineNumber: 5, endColumn: 1 }, 'text', getLineContent),
			createAgentDockSelection(staged, { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 4 }, 'tex', getLineContent),
			createAgentDockSelection(URI.from({ scheme: 'untitled', path: 'Untitled-1' }), { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 4 }, 'tex', getLineContent),
		].map(summarize), [
			['file:///repo/src/a.ts', 3, 5, ['line 3', 'line 4', 'line 5']],
			['file:///repo/src/a.ts', 3, 4, ['line 3', 'line 4']],
			['file:///repo/src/a.ts', 3, 3, ['line 3']],
			undefined,
		]);
	});

	test('carries a selection on the data of a drag', () => {
		const selection = createAgentDockSelection(URI.file('/repo/src/my file.ts'), { startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 4 }, 'line\n\tli', lineNumber => lineNumber === 3 ? 'line' : '\tline')!;
		const parsed = parseAgentDockSelection(serializeAgentDockSelection(selection));

		assert.deepStrictEqual([
			parsed && { ...parsed, resource: parsed.resource.toString() },
			parseAgentDockSelection('not json'),
			parseAgentDockSelection(JSON.stringify({ resource: 'file:///a.ts', startLineNumber: '3', endLineNumber: 5, text: '', lines: [] })),
			parseAgentDockSelection(JSON.stringify({ resource: 'file:///a.ts', startLineNumber: 3, endLineNumber: 5, text: '' })),
		], [
			{ ...selection, resource: selection.resource.toString() },
			undefined,
			undefined,
			undefined,
		]);
	});

	test('finds the selected lines in the file on disk, nearest to where they were selected', () => {
		const selection = (startLineNumber: number, lines: string[]): IAgentDockSelection => ({ resource: URI.file('/repo/a.ts'), startLineNumber, endLineNumber: startLineNumber + lines.length - 1, text: '', lines });
		const content = ['a', 'b', 'c', 'x', 'b', 'c'].join('\r\n');

		assert.deepStrictEqual([
			locateAgentDockSelection(content, selection(2, ['b', 'c'])),
			locateAgentDockSelection(content, selection(4, ['b', 'c'])),
			locateAgentDockSelection(content, selection(1, ['x'])),
			locateAgentDockSelection(content, selection(1, ['gone'])),
		], [
			{ startLineNumber: 2, endLineNumber: 3 },
			{ startLineNumber: 5, endLineNumber: 6 },
			{ startLineNumber: 4, endLineNumber: 4 },
			undefined,
		]);
	});

	test('mentions selected lines as Claude Code writes them in its panel and on its command line', () => {
		const lines = { startLineNumber: 3, endLineNumber: 5 };
		const line = { startLineNumber: 7, endLineNumber: 7 };

		assert.deepStrictEqual([
			getAgentDockSelectionMention('src/a.ts', lines, AgentDockDropTargetKind.ClaudeCode),
			getAgentDockSelectionMention('src/a.ts', line, AgentDockDropTargetKind.ClaudeCode),
			getAgentDockSelectionMention('src/a.ts', lines, AgentDockDropTargetKind.Terminal),
			getAgentDockSelectionMention('src/a.ts', line, AgentDockDropTargetKind.Terminal),
			getAgentDockSelectionMention('src/#1.ts', lines, AgentDockDropTargetKind.Terminal),
		], ['@src/a.ts#3-5', '@src/a.ts#7', '@src/a.ts#L3-5', '@src/a.ts#L7', undefined]);
	});

	test('refers to a file from a terminal relative to its working directory', () => {
		const file = URI.file('/repo/src/a.ts');

		assert.deepStrictEqual([
			getAgentDockTerminalPath(file, URI.file('/repo')),
			getAgentDockTerminalPath(file, URI.file('/repo/src')),
			getAgentDockTerminalPath(file, URI.file('/elsewhere')),
			getAgentDockTerminalPath(file, undefined),
		], ['src/a.ts', 'a.ts', file.fsPath, file.fsPath]);
	});

	test('inserts a mention with the message of Claude Code\'s own command', () => {
		assert.deepStrictEqual(createClaudeCodeInsertAtMentionMessage('@src/a.ts'), {
			type: 'from-extension',
			message: { type: 'request', channelId: '', requestId: '', request: { type: 'insert_at_mention', text: '@src/a.ts' } },
		});
	});

	test('adds a file, its lines or a folder to Codex with the message of Codex\'s own commands', () => {
		const file = URI.file('/repo/src/a.ts');
		const folder = URI.file('/repo/src');
		assert.deepStrictEqual([
			createCodexAddContextFileMessage(file, { kind: 'file' }),
			createCodexAddContextFileMessage(file, { kind: 'lines', startLineNumber: 3, endLineNumber: 5 }),
			createCodexAddContextFileMessage(folder, { kind: 'folder' }),
		], [
			{ type: 'add-context-file', file: { label: 'a.ts', path: file.fsPath, fsPath: file.fsPath } },
			{ type: 'add-context-file', file: { label: 'a.ts', path: file.fsPath, fsPath: file.fsPath, startLine: 3, endLine: 5 } },
			{ type: 'add-context-file', file: { label: 'src', path: `${folder.fsPath}${sep}`, fsPath: `${folder.fsPath}${sep}` } },
		]);
	});

	test('inserts the link of a web page of the integrated browser, and the file of a local page', () => {
		assert.deepStrictEqual({
			web: resolveAgentDockBrowserUrl('https://example.com/a/b?q=1#top'),
			local: resolveAgentDockBrowserUrl('file:///work/site/index.html?q=1#top'),
			blank: resolveAgentDockBrowserUrl('about:blank'),
			empty: resolveAgentDockBrowserUrl(''),
			none: resolveAgentDockBrowserUrl(undefined),
			links: formatAgentDockLinks(['http://localhost:3000/', 'https://example.com/', 'http://localhost:3000/']),
		}, {
			web: { kind: 'link', link: 'https://example.com/a/b?q=1#top' },
			local: { kind: 'file', resource: URI.file('/work/site/index.html') },
			blank: undefined,
			empty: undefined,
			none: undefined,
			links: 'http://localhost:3000/ https://example.com/',
		});
	});

	suite('Commits', () => {

		const root = URI.file('/repo').fsPath;
		const file = URI.file('/repo/src/app/handlers.py');
		const newest = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
		const oldest = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
		const commit: IAgentDockCommit = { newest, root };
		const range: IAgentDockCommit = { newest, oldest, root };

		test('refers to a document of a commit as the file in that commit, and to any other as the file in the working tree', () => {
			const entries = resolveAgentDockDropResources([
				toGitResource(file, newest, { kind: 'commit', root }),
				toGitResource(file, newest, { kind: 'commit', root, oldest }),
				toGitResource(file, oldest, { kind: 'base', root }),
				toGitResource(file, ''),
				file,
			]);

			assert.deepStrictEqual(entries.map(entry => ({ ...entry, resource: entry.resource.toString() })), [
				{ resource: 'file:///repo/src/app/handlers.py', commit },
				{ resource: 'file:///repo/src/app/handlers.py', commit: range },
				{ resource: 'file:///repo/src/app/handlers.py' },
			]);
		});

		test('drops a file of a commit once, and the same file of another commit or of the working tree as another', () => {
			const entries = resolveAgentDockDropResources([
				toGitResource(file, newest, { kind: 'commit', root }),
				toGitResource(file, newest, { kind: 'commit', root }),
				toGitResource(file, oldest, { kind: 'commit', root }),
				file,
				file,
				URI.from({ scheme: 'untitled', path: 'Untitled-1' }),
			]);

			assert.deepStrictEqual(entries.map(entry => [entry.resource.toString(), entry.commit?.newest]), [
				['file:///repo/src/app/handlers.py', newest],
				['file:///repo/src/app/handlers.py', oldest],
				['file:///repo/src/app/handlers.py', undefined],
			]);
		});

		test('keeps a document of a commit among the files that normalize to their file in the working tree', () => {
			assert.deepStrictEqual(normalizeAgentDockDropResources([
				toGitResource(file, newest, { kind: 'commit', root }),
				file,
			]).map(resource => resource.toString()), ['file:///repo/src/app/handlers.py']);
		});

		test('writes the references to a commit, to a range of commits, to lines and to a line', () => {
			const path = 'src/app/handlers.py';

			assert.deepStrictEqual([
				formatAgentDockCommitReference(commit, path, { startLineNumber: 10, endLineNumber: 18 }),
				formatAgentDockCommitReference(commit, path, { startLineNumber: 10, endLineNumber: 10 }),
				formatAgentDockCommitReference(commit, path),
				formatAgentDockCommitReference(range, path, { startLineNumber: 10, endLineNumber: 18 }),
				formatAgentDockCommitReference(range, path),
				formatAgentDockCommitReference({ ...range, oldest: newest }, path),
			], [
				'commit: a1b2c3d4, file = src/app/handlers.py lines: 10-18',
				'commit: a1b2c3d4, file = src/app/handlers.py lines: 10',
				'commit: a1b2c3d4, file = src/app/handlers.py',
				'commits: 0f1e2d3c^..a1b2c3d4, file = src/app/handlers.py lines: 10-18',
				'commits: 0f1e2d3c^..a1b2c3d4, file = src/app/handlers.py',
				'commit: a1b2c3d4, file = src/app/handlers.py',
			]);
		});

		test('writes the path of a file relative to the root of the repository of the commit', () => {
			assert.deepStrictEqual([
				getAgentDockCommitPath(file, commit),
				getAgentDockCommitPath(URI.file('/repo/README.md'), commit),
				getAgentDockCommitPath(URI.file('/repo/src/my file.py'), commit),
				getAgentDockCommitPath(URI.file('/repo/src'), { ...commit, root: URI.file('/repo/src').fsPath }),
				getAgentDockCommitPath(URI.file('/elsewhere/b.py'), commit),
			], ['src/app/handlers.py', 'README.md', 'src/my file.py', URI.file('/repo/src').fsPath, URI.file('/elsewhere/b.py').fsPath]);
		});

		test('selects lines of a commit with the commit, in the numbers of its document', () => {
			const getLineContent = (lineNumber: number) => `line ${lineNumber}`;
			const select = (resource: URI) => createAgentDockSelection(resource, { startLineNumber: 10, startColumn: 1, endLineNumber: 12, endColumn: 4 }, 'text', getLineContent);
			const summarize = (selection: IAgentDockSelection | undefined) => selection && { resource: selection.resource.toString(), startLineNumber: selection.startLineNumber, endLineNumber: selection.endLineNumber, commit: selection.commit };

			assert.deepStrictEqual([
				select(toGitResource(file, newest, { kind: 'commit', root })),
				select(toGitResource(file, newest, { kind: 'commit', root, oldest })),
				select(toGitResource(file, oldest, { kind: 'base', root })),
				select(file),
			].map(summarize), [
				{ resource: 'file:///repo/src/app/handlers.py', startLineNumber: 10, endLineNumber: 12, commit },
				{ resource: 'file:///repo/src/app/handlers.py', startLineNumber: 10, endLineNumber: 12, commit: range },
				{ resource: 'file:///repo/src/app/handlers.py', startLineNumber: 10, endLineNumber: 12, commit: undefined },
				{ resource: 'file:///repo/src/app/handlers.py', startLineNumber: 10, endLineNumber: 12, commit: undefined },
			]);
		});

		test('carries the commit of a selection on the data of a drag', () => {
			const select = (resource: URI) => createAgentDockSelection(resource, { startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 4 }, 'a\nb', lineNumber => lineNumber === 3 ? 'a' : 'b')!;
			const roundTrip = (selection: IAgentDockSelection) => {
				const parsed = parseAgentDockSelection(serializeAgentDockSelection(selection))!;
				return { ...parsed, resource: parsed.resource.toString() };
			};
			const single = select(toGitResource(file, newest, { kind: 'commit', root }));
			const several = select(toGitResource(file, newest, { kind: 'commit', root, oldest }));
			const plain = select(file);

			assert.deepStrictEqual([roundTrip(single), roundTrip(several), roundTrip(plain)], [
				{ ...single, resource: single.resource.toString() },
				{ ...several, resource: several.resource.toString() },
				{ ...plain, resource: plain.resource.toString() },
			]);
			assert.deepStrictEqual([single.commit, several.commit, plain.commit], [commit, range, undefined]);
		});

		test('ignores a commit on the data of a drag that is not one', () => {
			const data = (commit: unknown) => JSON.stringify({ resource: 'file:///a.ts', startLineNumber: 3, endLineNumber: 3, text: '', lines: [''], commit });

			assert.deepStrictEqual([
				parseAgentDockSelection(data('a1b2c3d4'))?.commit,
				parseAgentDockSelection(data({ newest: 'a1b2c3d4' }))?.commit,
				parseAgentDockSelection(data({ newest: '', root }))?.commit,
				parseAgentDockSelection(data({ newest: 'a1b2c3d4', oldest: 3, root }))?.commit,
			], [undefined, undefined, undefined, { newest: 'a1b2c3d4', root }]);
		});

		test('inserts text into the message being written in Codex with the message of its composer', () => {
			assert.deepStrictEqual(createCodexInsertComposerTextMessage('commit: a1b2c3d4, file = src/a.ts '), {
				type: 'codex-micro-insert-composer-text',
				text: 'commit: a1b2c3d4, file = src/a.ts ',
			});
		});

		test('formats and round-trips dragged commits', () => {
			const newest = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0';
			const oldest = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c';
			assert.deepStrictEqual({
				one: formatAgentDockCommits({ newest }),
				range: formatAgentDockCommits({ newest, oldest }),
				sameEnds: formatAgentDockCommits({ newest, oldest: newest }),
				roundTrip: parseAgentDockCommits(serializeAgentDockCommits({ newest, oldest })),
				noOldest: parseAgentDockCommits(serializeAgentDockCommits({ newest })),
				malformed: [parseAgentDockCommits('not json'), parseAgentDockCommits('{"oldest":"x"}')],
			}, {
				one: 'commit: a1b2c3d4',
				range: 'commits: 0f1e2d3c^..a1b2c3d4',
				sameEnds: 'commit: a1b2c3d4',
				roundTrip: { newest, oldest },
				noOldest: { newest },
				malformed: [undefined, undefined],
			});
		});
	});
});
