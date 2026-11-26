// @ts-check
// The preview page: puts Run controls on runnable code blocks, a copy button on the
// others, checkboxes on task-list items, and passes clicks to the extension.

(() => {
	// @ts-expect-error: provided by VS Code in webviews
	const vscode = acquireVsCodeApi();
	// The API can be acquired once per page: hand the same one to any other preview script.
	Object.assign(window, { acquireVsCodeApi: () => vscode });

	const content = /** @type {HTMLElement} */ (document.querySelector('.markdown-body'));
	const stateNode = /** @type {HTMLElement | null} */ (document.getElementById('markdown-run-state'));
	const initial = JSON.parse(stateNode?.dataset.state ?? '{}');

	// Copy and check are the built-in preview's own icons.
	const ICONS = {
		play: '<svg viewBox="0 0 16 16" aria-hidden="true" class="run-icon-play"><path fill="currentColor" d="M4.5 2.9v10.2a.5.5 0 0 0 .77.42l7.9-5.1a.5.5 0 0 0 0-.84l-7.9-5.1a.5.5 0 0 0-.77.42Z"/></svg>',
		copy: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 4H2V14H11V12H4V4Z"/><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M5 2H14V11H5V2ZM6 3H13V10H6V3Z"/></svg>',
		check: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M6.27 10.87L3.63 8.23L2.56 9.3L6.27 13.01L14.07 5.21L13 4.14L6.27 10.87Z"/></svg>',
		restart: '<svg viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.46-3.54"/><path d="M8.7 4.46h2.84V1.62"/></g></svg>',
		stop: '<svg viewBox="0 0 16 16" aria-hidden="true" class="run-icon-stop"><rect fill="currentColor" x="4" y="4" width="8" height="8" rx="1"/></svg>',
	};
	const TASK_MARK = /^(\s*)\[([ xX])\](?=\s|$)\s?/;

	let running = new Set(initial.running ?? []);
	decorate(initial.blocks ?? []);

	window.addEventListener('message', ({ data: message }) => {
		if (message.type === 'update') {
			content.innerHTML = message.html;
			running = new Set(message.running);
			decorate(message.blocks);
			// What the built-in preview fires after new content: Mermaid and the like redraw on it.
			window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'));
		} else if (message.type === 'state') {
			running = new Set(message.running);
			paint();
		}
	});

	document.addEventListener('click', (event) => {
		const target = event.target;
		if (!(target instanceof Element)) return;

		const button = target.closest('.run-bar button');
		if (button instanceof HTMLButtonElement) {
			event.preventDefault();
			const key = /** @type {HTMLElement} */ (button.closest('.run-bar')).dataset.key;
			vscode.postMessage({ type: button.dataset.action, key });
			if (button.dataset.action === 'copy') showCopied(button, 'is-copied', 1200);
			return;
		}

		const copy = target.closest('.code-block-copy-button');
		if (copy instanceof HTMLButtonElement) {
			event.preventDefault();
			const text = copy.parentElement?.querySelector('code')?.textContent ?? '';
			vscode.postMessage({ type: 'copyText', text: text.replace(/\n$/, '') });
			showCopied(copy, 'copied', 2000);
			return;
		}

		const link = target.closest('a[href]');
		if (!link) return;
		event.preventDefault();
		const href = link.getAttribute('href') ?? '';
		if (href.startsWith('#')) scrollToFragment(href.slice(1));
		else vscode.postMessage({ type: 'link', href });
	});

	document.addEventListener('change', (event) => {
		const box = event.target;
		if (!(box instanceof HTMLInputElement) || !box.classList.contains('task-list-item-checkbox')) return;
		vscode.postMessage({ type: 'toggleTask', line: Number(box.dataset.line) });
	});

	// Double-click opens the source at that line, as in the built-in preview.
	document.addEventListener('dblclick', (event) => {
		const target = event.target;
		if (!(target instanceof Element) || target.closest('.run-bar, .code-block-copy-button, a, input')) return;
		const line = target.closest('[data-line]')?.getAttribute('data-line');
		if (line != null) vscode.postMessage({ type: 'reveal', line: Number(line) });
	});

	vscode.postMessage({ type: 'ready' });

	/** Run bars on the blocks the extension can run (matched by their code), copy buttons on the rest, task boxes. */
	function decorate(blocks) {
		const unclaimed = [...blocks];
		for (const pre of content.querySelectorAll('pre')) {
			const text = (pre.textContent ?? '').trim();
			const index = unclaimed.findIndex((block) => block.code.trim() === text);
			if (index < 0) continue;
			const [block] = unclaimed.splice(index, 1);
			const bar = document.createElement('div');
			bar.className = 'run-bar';
			bar.dataset.key = block.key;
			pre.classList.add('run-block');
			pre.append(bar);
		}
		for (const code of content.querySelectorAll('pre > code')) {
			const pre = /** @type {HTMLElement} */ (code.parentElement);
			if (pre.classList.contains('run-block') || pre.querySelector('.code-block-copy-button')) continue;
			const copy = document.createElement('button');
			copy.type = 'button';
			copy.className = 'code-block-copy-button';
			copy.setAttribute('aria-label', 'Copy code block');
			copy.innerHTML = ICONS.copy;
			pre.append(copy);
		}
		for (const item of content.querySelectorAll('li')) addTaskBox(/** @type {HTMLElement} */ (item));
		paint();
	}

	/** Turns a list item that starts `[ ]` or `[x]` into one with a checkbox, tied to its source line. */
	function addTaskBox(item) {
		const line = item.dataset.line;
		const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
		let node = /** @type {Text | null} */ (walker.nextNode());
		while (node && !node.data.trim()) node = /** @type {Text | null} */ (walker.nextNode());
		if (!node || line == null || node.parentElement?.closest('li') !== item) return;
		const match = TASK_MARK.exec(node.data);
		if (!match) return;

		node.data = node.data.slice(match[0].length);
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.className = 'task-list-item-checkbox';
		box.checked = match[2] !== ' ';
		box.dataset.line = line;
		box.setAttribute('aria-label', (item.textContent ?? '').trim().slice(0, 120) || 'Task');
		node.before(box);
		item.classList.add('task-list-item');
		item.parentElement?.classList.add('contains-task-list');
	}

	/** Draws each bar for its block's state: Run and Copy, or Running, Restart and Stop. */
	function paint() {
		for (const bar of /** @type {NodeListOf<HTMLElement>} */ (content.querySelectorAll('.run-bar'))) {
			const isRunning = running.has(bar.dataset.key);
			if (bar.dataset.running === String(isRunning)) continue;
			const hadFocus = bar.contains(document.activeElement);
			bar.dataset.running = String(isRunning);
			bar.closest('pre')?.classList.toggle('is-running', isRunning);
			bar.replaceChildren(
				...(isRunning
					? [
							button('show', 'Running', 'Show Terminal', '<span class="run-dot" aria-hidden="true"></span>'),
							button('run', '', 'Restart', ICONS.restart),
							button('stop', '', 'Stop', ICONS.stop),
						]
					: [button('run', 'Run', 'Run in Terminal', ICONS.play), button('copy', '', 'Copy', ICONS.copy)]),
			);
			if (hadFocus) bar.querySelector('button')?.focus();
		}
	}

	/** A bar button: an icon, with a visible label or else an accessible one. */
	function button(action, label, title, icon) {
		const element = document.createElement('button');
		element.type = 'button';
		element.className = label ? 'run-button run-button--label' : 'run-button';
		element.dataset.action = action;
		element.title = title;
		element.innerHTML = icon; // a constant from this file, never page content
		if (label) element.append(label);
		else element.setAttribute('aria-label', title);
		return element;
	}

	function showCopied(button, className, duration) {
		button.classList.add(className);
		button.innerHTML = ICONS.check;
		setTimeout(() => {
			button.classList.remove(className);
			button.innerHTML = ICONS.copy;
		}, duration);
	}

	function scrollToFragment(fragment) {
		let id = fragment;
		try {
			id = decodeURIComponent(fragment);
		} catch {
			// keep it as written
		}
		(document.getElementById(id) ?? document.getElementById(id.toLowerCase()))?.scrollIntoView();
	}
})();
