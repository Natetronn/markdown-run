'use strict';

const vscode = require('vscode');
const { blocksOf } = require('./documents');

/** Run (and, while it runs, Restart, Stop, Show Terminal) above each runnable block in the editor. */
class RunLenses {
	#changed = new vscode.EventEmitter();
	onDidChangeCodeLenses = this.#changed.event;

	/** @param {import('./runner').Runner} runner */
	constructor(runner) {
		this.runner = runner;
		this.disposables = [
			this.#changed,
			runner.onDidChange(() => this.#changed.fire()),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration('markdownRun')) this.#changed.fire();
			}),
		];
	}

	/** @param {vscode.TextDocument} document */
	provideCodeLenses(document) {
		if (!vscode.workspace.getConfiguration('markdownRun', document.uri).get('codeLens', true)) return [];
		return blocksOf(document).flatMap((block) => {
			const range = new vscode.Range(block.start, 0, block.start, 0);
			const lens = (title, command, tooltip) =>
				new vscode.CodeLens(range, { title, command, tooltip, arguments: [document.uri.toString(), block.key] });
			return this.runner.isRunning(block)
				? [
						lens('$(debug-restart) Restart', 'markdownRun.run', `Stop and run again: ${block.command}`),
						lens('$(debug-stop) Stop', 'markdownRun.stop', 'Send Ctrl+C'),
						lens('$(terminal) Show Terminal', 'markdownRun.showTerminal'),
					]
				: [lens('$(play) Run', 'markdownRun.run', `Run in a terminal: ${block.command}`), lens('$(copy) Copy', 'markdownRun.copy')];
		});
	}

	dispose() {
		for (const disposable of this.disposables) disposable.dispose();
	}
}

module.exports = { RunLenses };
