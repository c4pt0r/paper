#!/bin/sh
# Paper plugin: word / character / line count of stdin.
t=$(cat)
words=$(printf '%s' "$t" | wc -w | tr -d ' ')
chars=$(printf '%s' "$t" | wc -m | tr -d ' ')
lines=$(printf '%s\n' "$t" | wc -l | tr -d ' ')
echo "$words words, $chars characters, $lines lines"
