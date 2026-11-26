'use strict';

const vscode = require('vscode');

/**
 * Runs code blocks in terminals: one terminal per block (by working folder and key),
 * so a server keeps its own terminal and running it again restarts it, never
 * typing into the running process. Running state comes from shell integration.
 */
class Runner {
	/** @type {Map<string, vscode.Terminal>} */
	#terminals = new Map();
	/** @type {Set<vscode.Terminal>} */
	#busy = new Set();
	#noIntegration = false;
	#changed = new vscode.EventEmitter();
	onDidChange = this.#changed.event;

	constructor() {
		this.disposables = [
			this.#changed,
			vscode.window.onDidStartTerminalShellExecution(({ terminal }) => {
				if (!this.#owns(terminal)) return;
				this.#busy.add(terminal);
				this.#changed.fire();
			}),
			vscode.window.onDidEndTerminalShellExecution(({ terminal }) => {
				if (this.#busy.delete(terminal)) this.#changed.fire();
			}),
			vscode.window.onDidCloseTerminal((terminal) => {
				for (const [id, owned] of this.#terminals) if (owned === terminal) this.#terminals.delete(id);
				this.#busy.delete(terminal);
				this.#changed.fire();
			}),
		];
	}

	/** Runs the block in its terminal; if it's still running, stops it first (a restart). */
	async run(block) {
		const id = idOf(block);
		let terminal = this.#terminals.get(id);

		if (terminal && this.#busy.has(terminal)) await this.#interrupt(terminal);
		// Still busy, or no shell integration to say whether it is: start afresh.
		if (terminal && (this.#busy.has(terminal) || !terminal.shellIntegration)) {
			terminal.dispose();
			terminal = undefined;
		}

		if (!terminal) {
			terminal = vscode.window.createTerminal({
				name: block.key,
				cwd: block.cwd,
				iconPath: new vscode.ThemeIcon('play'),
			});
			this.#terminals.set(id, terminal);
		}

		terminal.show();
		// Waits for a new terminal's shell integration, unless the shell has shown it has none.
		const integration = terminal.shellIntegration ?? (this.#noIntegration ? undefined : await waitForIntegration(terminal, 3000));
		this.#noIntegration = !integration;
		// executeCommand reports the run to shell integration; multi-line blocks go as typed lines.
		if (integration && !block.command.includes('\n')) integration.executeCommand(block.command);
		else terminal.sendText(block.command);
	}

	/** Sends Ctrl+C to the block's terminal. */
	stop(block) {
		const terminal = this.#terminals.get(idOf(block));
		if (terminal) terminal.sendText('\x03', false);
	}

	/** Shows the block's terminal, if it has one. */
	show(block) {
		const terminal = this.#terminals.get(idOf(block));
		if (terminal) terminal.show();
		return Boolean(terminal);
	}

	isRunning(block) {
		const terminal = this.#terminals.get(idOf(block));
		return Boolean(terminal && this.#busy.has(terminal));
	}

	dispose() {
		for (const disposable of this.disposables) disposable.dispose();
	}

	#owns(terminal) {
		return [...this.#terminals.values()].includes(terminal);
	}

	/** Ctrl+C, then waits (up to 5 s) for the command to end; true if it did. */
	#interrupt(terminal) {
		return new Promise((resolve) => {
			const finish = (ended) => {
				listener.dispose();
				clearTimeout(timer);
				resolve(ended);
			};
			const listener = vscode.window.onDidEndTerminalShellExecution((event) => {
				if (event.terminal === terminal) finish(true);
			});
			const timer = setTimeout(() => finish(false), 5000);
			terminal.sendText('\x03', false);
		});
	}
}

function idOf(block) {
	return `${block.cwd ?? ''}\n${block.key}`;
}

function waitForIntegration(terminal, timeout) {
	return new Promise((resolve) => {
		const finish = (integration) => {
			listener.dispose();
			clearTimeout(timer);
			resolve(integration);
		};
		const listener = vscode.window.onDidChangeTerminalShellIntegration((event) => {
			if (event.terminal === terminal) finish(event.shellIntegration);
		});
		const timer = setTimeout(() => finish(undefined), timeout);
	});
}

module.exports = { Runner };
