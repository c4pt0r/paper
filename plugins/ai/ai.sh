#!/bin/sh
# Paper plugin (role "ai"): apply an instruction to the text on stdin.
#   instruction: $PAPER_PROMPT (or $1)      text: stdin      result: stdout
#   Empty stdin = write what the instruction asks for (e.g. "write a short story").
#
# Settings come from the AI config, ~/.paper/ai.json ($PAPER_AI_CONFIG, passed
# by Paper): "provider" (auto | openai | anthropic | claude-cli) and
# "providers": { openai: { apiKey, model, baseUrl }, anthropic: { apiKey, model } }.
# Values in the file win over environment variables (OPENAI_API_KEY, ...).
# "auto" tries each available provider in order until one succeeds:
#   1. OpenAI (default model gpt-4.1-mini)
#   2. Claude API (default claude-opus-5-5, low effort, server-side refusal fallback on)
#   3. the `claude` CLI (Claude Code), using its own login
set -eu

CFG="${PAPER_AI_CONFIG:-${PAPER_HOME:-$HOME/.paper}/ai.json}"
cfg() { [ -f "$CFG" ] && jq -r "$1 // empty" "$CFG" 2>/dev/null || true; }
v=$(cfg '.providers.openai.apiKey');    [ -n "$v" ] && OPENAI_API_KEY=$v
v=$(cfg '.providers.openai.model');     [ -n "$v" ] && PAPER_OPENAI_MODEL=$v
v=$(cfg '.providers.openai.baseUrl');   [ -n "$v" ] && OPENAI_BASE_URL=$v
v=$(cfg '.providers.anthropic.apiKey'); [ -n "$v" ] && ANTHROPIC_API_KEY=$v
v=$(cfg '.providers.anthropic.model');  [ -n "$v" ] && PAPER_ANTHROPIC_MODEL=$v
provider=$(cfg '.provider')
if [ -z "${PAPER_AI_BACKEND:-}" ] && [ -n "$provider" ] && [ "$provider" != "auto" ]; then
  PAPER_AI_BACKEND=$provider
fi

instruction="${PAPER_PROMPT:-${1:-}}"
[ -n "$instruction" ] || { echo "no instruction (PAPER_PROMPT is empty)" >&2; exit 1; }
text=$(cat)

cli_hint="The text is on stdin."
if [ -z "$(printf '%s' "$text" | tr -d '[:space:]')" ]; then
  # nothing selected: write what the instruction asks for
  prompt="You are a writing assistant inside a plain-text editor. Write what the user asks for. Reply with only the text to insert into their document: no preamble, no explanation, no surrounding quotes or code fences unless they ask for them. Answer in the language of the request unless it says otherwise."
  text=$instruction
  cli_hint="The request is on stdin."
else
  prompt="You are a writing assistant inside a plain-text editor. Apply the user's instruction to the text they give you. Reply with only the resulting text: no preamble, no explanation, no surrounding quotes or code fences unless the instruction asks for them. Keep line breaks and Markdown formatting. Unless the instruction says otherwise, answer in the language of the text.

Instruction: $instruction"
fi

# ---- backends: print the translation on success, error on stderr + non-zero

openai() {
  [ -n "${OPENAI_API_KEY:-}" ] || { echo "OPENAI_API_KEY is not set (set providers.openai.apiKey in ⌘P → Edit AI Config)" >&2; return 1; }
  base="${OPENAI_BASE_URL:-https://api.openai.com/v1}"
  body=$(jq -n --arg model "${PAPER_OPENAI_MODEL:-gpt-4.1-mini}" --arg sys "$prompt" --arg text "$text" '{
    model: $model,
    messages: [ { role: "system", content: $sys }, { role: "user", content: $text } ]
  }')
  resp=$(curl -sS "$base/chat/completions" \
    -H "content-type: application/json" \
    -H "authorization: Bearer $OPENAI_API_KEY" \
    -d "$body") || return 1
  err=$(printf '%s' "$resp" | jq -r '.error.message // empty' 2>/dev/null || echo "unreadable response")
  if [ -n "$err" ]; then echo "OpenAI: $err" >&2; return 1; fi
  refusal=$(printf '%s' "$resp" | jq -r '.choices[0].message.refusal // empty')
  if [ -n "$refusal" ]; then echo "OpenAI declined: $refusal" >&2; return 1; fi
  printf '%s' "$resp" | jq -r '.choices[0].message.content // empty'
}

anthropic() {
  [ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "ANTHROPIC_API_KEY is not set (set providers.anthropic.apiKey in ⌘P → Edit AI Config)" >&2; return 1; }
  model="${PAPER_ANTHROPIC_MODEL:-claude-opus-5-5}"
  body=$(jq -n --arg model "$model" --arg sys "$prompt" --arg text "$text" '{
    model: $model,
    max_tokens: 16000,
    output_config: { effort: "low" },
    fallbacks: "default",
    system: $sys,
    messages: [ { role: "user", content: $text } ]
  }')
  resp=$(curl -sS https://api.anthropic.com/v1/messages \
    -H "content-type: application/json" \
    -H "x-api-key: $ANTHROPIC_API_KEY" \
    -H "anthropic-version: 2026-10-21" \
    -H "anthropic-beta: server-side-fallback-2026-07-01" \
    -d "$body") || return 1
  err=$(printf '%s' "$resp" | jq -r '.error.message // empty' 2>/dev/null || echo "unreadable response")
  if [ -n "$err" ]; then echo "Claude API: $err" >&2; return 1; fi
  if [ "$(printf '%s' "$resp" | jq -r '.stop_reason')" = "refusal" ]; then
    echo "the model declined this request" >&2; return 1
  fi
  printf '%s' "$resp" | jq -r '[.content[] | select(.type == "text") | .text] | join("")'
}

claude_cli() {
  command -v claude >/dev/null 2>&1 || { echo "the claude CLI is not installed" >&2; return 1; }
  printf '%s' "$text" | claude -p "$prompt

$cli_hint"
}

# ---- choose: a forced backend runs alone; otherwise try each available one

if [ -n "${PAPER_AI_BACKEND:-}" ]; then
  case "$PAPER_AI_BACKEND" in
    openai) openai ;;
    anthropic) anthropic ;;
    claude-cli) claude_cli ;;
    *) echo "unknown provider: $PAPER_AI_BACKEND (use auto, openai, anthropic or claude-cli)" >&2; exit 1 ;;
  esac
  exit $?
fi

candidates=""
[ -n "${OPENAI_API_KEY:-}" ] && candidates="$candidates openai"
[ -n "${ANTHROPIC_API_KEY:-}" ] && candidates="$candidates anthropic"
command -v claude >/dev/null 2>&1 && candidates="$candidates claude_cli"
if [ -z "$candidates" ]; then
  echo "no AI provider: add an API key in ⌘P → Edit AI Config, or install the claude CLI" >&2
  exit 1
fi

errors=""
for b in $candidates; do
  errfile=$(mktemp)
  if out=$($b 2>"$errfile") && [ -n "$out" ]; then
    rm -f "$errfile"
    printf '%s\n' "$out"
    exit 0
  fi
  errors="$errors${errors:+; }$(head -n 1 "$errfile")"
  rm -f "$errfile"
done
echo "$errors" >&2
exit 1
