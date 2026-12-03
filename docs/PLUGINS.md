# Paper plugins and AI templates

A plugin is any program that reads text on stdin and writes text to stdout.
Paper lists installed plugins at the top of the ⌘P palette; picking one runs
it on the selection (or the current line, or the whole document) and puts
the result back into the editor.

## Install

```
~/.paper/plugins/<id>/plugin.json    manifest
~/.paper/plugins/<id>/<script>       the program (any language, chmod +x)
```

`$PAPER_HOME` overrides `~/.paper`. After adding or editing a plugin, run
**⌘P → Reload Plugins & Templates** (saving a plugin file from
Paper reloads automatically). **⌘P → Open Plugins Folder**
opens the folder.

## plugin.json

```json
{
  "title": "Change Case",
  "description": "Upper- or lower-case the selection",
  "run": "case.sh",
  "args": [],
  "input": "selection",
  "output": "insertAfter",
  "options": [
    { "title": "UPPER", "args": ["upper"], "output": "replace" },
    { "title": "lower", "args": ["lower"] }
  ],
  "timeout": 30
}
```

| field | meaning |
|---|---|
| `title` | name in the palette |
| `run` | program: a file in the plugin folder, an absolute path, or a command on `PATH` |
| `args` | arguments always passed |
| `input` | `selection` (default; falls back to the current line when nothing is selected), `document`, or `none` |
| `output` | `insertAfter` (default; on a new line after the input), `replace` (replace the input), `notify` (show as a message), or `none` |
| `options` | optional; picking the plugin then shows these as a second list; the chosen option's `args` are appended and its `output`, if given, overrides the plugin's |
| `timeout` | seconds, default 120 |
| `prompt` | optional label; the plugin then also accepts a typed instruction (passed as `PAPER_PROMPT`) |
| `role` | `"ai"` marks the engine used by AI templates and Ask AI |
| `hidden` | not listed in the palette itself (e.g. an engine) |

## Runtime contract

- **stdin**: the input text. **stdout**: the result (trailing whitespace is trimmed).
- **Colours**: ANSI colour codes in stdout (basic, 256-colour and 24-bit
  `\x1b[38;2;r;g;bm`, plus bold) are stripped from the inserted text and
  shown as coloured text in the editor. Display only: the file keeps plain
  text, so colours are gone after reopening. Honour `NO_COLOR` if you like.
- **Exit status ≠ 0** = failure; the first line of stderr is shown and the
  document is left untouched. stderr is never inserted.
- **Environment**: `PAPER_FILE` (path of the edited file, may be empty),
  `PAPER_OPTION` (title of the chosen option), `PAPER_PROMPT` (instruction,
  for AI / free-text runs), `PAPER_PLUGIN_DIR`,
  `PAPER_HOME`. The working directory is the plugin folder.
- The program runs through your login shell, so `PATH` from your profile
  applies, and `~/.paper/env` is sourced first. Put secrets there, e.g.
  `export ANTHROPIC_API_KEY=...` (apps started from Finder don't see
  variables exported in `.zshrc`).
- Plugins run asynchronously. You can keep editing; the result goes where
  the input was, even if text above it changed. The input is shaded while
  the plugin runs and the status line (bottom right) shows its name.

## AI config — `~/.paper/ai.json`

One file for AI provider, keys and templates: ⌘P → **Edit AI Config** opens it in Paper
(created from the bundled default on first use, mode 600 since it holds
keys); saving it applies it immediately.

```json
{
  "provider": "auto",
  "providers": {
    "openai":    { "apiKey": "sk-…", "model": "gpt-4.1-mini", "baseUrl": "https://api.openai.com/v1" },
    "anthropic": { "apiKey": "", "model": "claude-opus-5-5" },
    "claude-cli": {}
  },
  "templates": [
    { "id": "translate-zh", "title": "Translate → 中文", "prompt": "Translate the text into Simplified Chinese." },
    { "id": "fix", "title": "Fix Grammar", "prompt": "Fix grammar and spelling only.", "output": "replace" }
  ]
}
```

**provider**: `auto` tries each configured provider in order (openai,
anthropic, claude-cli) until one succeeds; any other value uses only that
one. Keys are read only by the `ai` plugin; the editor page receives the
templates and the provider *name*, never a key. Values in the
file win over environment variables (`OPENAI_API_KEY`, …).

**templates**: an instruction for the AI engine (the plugin with
`"role": "ai"`); the selected text is sent separately. Fields: `id`,
`title`, `prompt` (`{{file}}` becomes the file name), optional `output` and
`input` as for plugins. They appear in ⌘P under **AI**, next to **Ask AI…**
(type any instruction). In vim: `:ai <instruction>` or `:ai <template id>`,
on a visual range (`:'<,'>ai …`) or the current line.

While a template or plugin runs, a spinner shows in the text where the
result will go and in the status line.

## Bundled plugins

`plugins/` in the repo; `build.sh --install` copies them to
`~/.paper/plugins` without overwriting existing ones.

- **ai** (`role: ai`, hidden) — the LLM engine behind templates and Ask AI: applies `$PAPER_PROMPT` to stdin, using the provider
  settings in the AI config (`$PAPER_AI_CONFIG`). Replace it by giving
  another plugin `"role": "ai"`.
- **sort-lines** — `/usr/bin/sort`, replaces the selection.
- **word-count** — counts the document, shows a message.
- **bonsai** — an example of a no-input plugin with options: grows a random
  ASCII bonsai (in the spirit of cbonsai) at the cursor, Small / Medium /
  Large, coloured with ANSI codes; in a `.md` file it is fenced as a code block (reads `$PAPER_FILE`).
  `plugins/bonsai/bonsai.py`, standard-library Python.

## Security

Plugins are programs you install; Paper runs them with your user's
permissions, like any script. The page never sees a plugin's command or
path — only its id, title and options — and plugin output is inserted as
plain text.
