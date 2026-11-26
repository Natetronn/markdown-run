# Markdown Run

VS Code's own Markdown preview (same engine, same stylesheet, same look), with a **Run** button on shell code blocks. A click runs the block in a VS Code terminal of its own, from the workspace folder.

- **Open it:** choose **Markdown Run Preview** where you'd choose VS Code's Markdown Preview: the editor-type menu at the top right of a Markdown file, or **Reopen Editor With…**. It opens in the same tab, and updates as you type. To always open `.md` files this way, pick **Set Default for '*.md'** in that menu. **Markdown Run: Open Preview with Run Buttons** in the Command Palette does the same.
- **From other extensions:** if you set the preview as the default for `*.md`, files other tools open as text (Claude Code's file links) open in the preview too. Show Source and Reopen Editor With… Text Editor still give you the text.
- **Back to the text:** the same menu, or double-click the preview to open the source in that tab at that line.
- **External viewer:** the **Open in External Viewer** button in the editor title bar (also in the Explorer's context menu and the Command Palette) opens the file outside VS Code: in the system's default app for Markdown, or in the command `markdownRun.externalViewer` sets (`typora`, `firefox ${file}`; the file is appended unless the command has `${file}`). Over SSH, WSL or a dev container there's no desktop app on the remote side, so with no command set it serves the rendered page on a local port that VS Code forwards, and opens that in your browser.
- **Like the built-in preview:** it loads what other extensions give that preview (math with KaTeX, Mermaid diagrams, their styles), and every other code block has the built-in copy button.
- **Task lists:** `- [ ]` and `- [x]` items get checkboxes; ticking one edits that line of the file.
- **In the editor too:** a **Run | Copy** CodeLens above each block (`markdownRun.codeLens` turns it off), and **Markdown Run: Run Code Block at Cursor**.
- **Long-running commands:** each block gets its own terminal, named after its command. While it runs, the block shows **Running** (click to show the terminal), **Restart** and **Stop** (Ctrl+C). Running a block that's still running restarts it, so you never type into a running server. Running state comes from VS Code's shell integration (on by default for bash, zsh, fish and PowerShell).

Which blocks: those fenced as `sh`, `bash`, `zsh`, `shell`, `shellscript` or `console` (`markdownRun.languages`). In `console` blocks only the `$ ` lines run. Attributes after the language:

````md
```sh {name="Docs" cwd=docs}
npm run dev
```

```sh {run=false}
rm -rf node_modules
```
````

- `name`: the terminal's name (default: the command's first line).
- `cwd`: where it runs, relative to the workspace folder (`markdownRun.cwd` picks the workspace folder or the file's own folder as the base).
- `run=false`: no Run button.

## Build and install

No dependencies, no build step.

```sh
npm test                    # the block parser's tests
npm run install-extension   # packs dist/markdown-run-<version>.vsix and installs it with `code`
npm run install-extension -- --profile Minimal   # into a profile: a window on another profile won't see it otherwise
```

Then run **Developer: Reload Window** in VS Code.
