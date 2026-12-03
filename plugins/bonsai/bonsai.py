#!/usr/bin/env python3
"""Paper plugin: grow an ASCII bonsai in a pot, in the spirit of cbonsai.

Usage: bonsai.py [small|medium|large] [seed]       (prints to stdout)
In a .md file ($PAPER_FILE) the tree is wrapped in a code fence.
Coloured with ANSI codes (Paper renders them); NO_COLOR=1 for plain text.

Growth model: every branch has a life that counts down as it grows one step
at a time. The trunk climbs and now and then throws a shoot, alternating
left and right; as a trunk or shoot runs out of life it turns into "dying"
branches that wander and drop leaves, which split into finer "dead" twigs.
That gives a thick trunk, sideways limbs and a dense crown. Standard library
only; an independent implementation of the idea, not cbonsai's code.
"""
import os
import random
import sys

SIZES = {"small": (22, 4), "medium": (32, 5), "large": (46, 6)}   # life, multiplier
size = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] in SIZES else "medium"
if len(sys.argv) > 2:
    random.seed(sys.argv[2])
LIFE, MULT = SIZES[size]

cells = {}   # (y, x) -> (char, colour); y grows downward, the pot rim is at y = 1

# 24-bit colours: bark browns, leaf greens, a grey pot. Set NO_COLOR to turn
# them off. Paper shows ANSI colours from plugin output as coloured text.
COLOR = os.environ.get("NO_COLOR") is None
BARK = [(139, 94, 60), (120, 80, 50)]
LEAF = [(46, 125, 50), (67, 160, 71), (124, 179, 66), (85, 139, 47)]
POT = (140, 140, 140)


def draw(y, x, text, colour=None):
    for i, ch in enumerate(text):
        cells[(y, x + i)] = (ch, colour)


def roll(n):
    return random.randrange(n)


def step(kind, life, age):
    """(dx, dy) for one step of a branch of this kind."""
    if kind == "trunk":
        if age <= 2 or life < 4:
            return roll(3) - 1, 0
        if age < MULT * 3:
            dy = -1 if age % max(1, MULT // 2) == 0 else 0
            dx = [-2, -1, -1, -1, 0, 0, 1, 1, 1, 2][roll(10)]
            return dx, dy
        return roll(3) - 1, (-1 if roll(10) > 2 else 0)
    if kind in ("left", "right"):
        dy = [-1, -1, 0, 0, 0, 0, 0, 0, 1, 1][roll(10)]
        dx = [-2, -2, -1, -1, -1, -1, 0, 0, 0, 1][roll(10)]
        return (dx if kind == "left" else -dx), dy
    if kind == "dying":
        dy = [-1, -1, 0, 0, 0, 0, 0, 0, 0, 1][roll(10)]
        dx = [-3, -2, -2, -1, -1, -1, 0, 0, 0, 1, 1, 1, 2, 2, 3][roll(15)]
        return dx, dy
    return roll(3) - 1, [-1, -1, -1, 0, 0, 0, 0, 1, 1, 1][roll(10)]   # dead


def glyph(kind, dx, dy):
    if kind in ("dying", "dead"):
        return "&"
    if kind == "trunk":
        if dy == 0:
            return "/~"
        return "\\|" if dx < 0 else "/|\\" if dx == 0 else "|/"
    if dy > 0:
        return "\\" if kind == "left" else "/"
    if dy == 0:
        return "\\_" if kind == "left" else "_/"
    return "\\|" if dx < 0 else "/|\\" if dx == 0 else "/"


shoots = 0


def grow(y, x, kind, life):
    global shoots
    start, cooldown = life, MULT
    while life > 0:
        life -= 1
        age = start - life
        dx, dy = step(kind, life, age)
        if dy > 0 and y >= -1:          # never grow down into the pot
            dy = 0
        if life < 3:
            grow(y, x, "dead", life)
        elif kind == "dying" and roll(3) == 0:      # thicken the crown
            grow(y, x, "dead", 2 + roll(3))
        elif kind in ("trunk", "left", "right") and life < MULT + 2:
            grow(y, x, "dying", life)
        elif kind == "trunk" and (roll(3) == 0 or life % MULT == 0):
            if roll(8) == 0 and life > 7:
                cooldown = MULT * 2
                grow(y, x, "trunk", life + roll(5) - 2)
            elif cooldown <= 0:
                cooldown = MULT * 2
                shoots += 1
                grow(y, x, "left" if shoots % 2 else "right", life + MULT)
        cooldown -= 1
        x += dx
        y += dy
        g = glyph(kind, dx, dy)
        colour = random.choice(LEAF) if kind in ("dying", "dead") else BARK[kind != "trunk"]
        draw(y, x - (len(g) // 2 if kind == "trunk" else 0), g, colour)


grow(0, 0, "trunk", LIFE)

# pot, centred under the trunk (x = 0)
rim = ":___________./~~~\\.___________:"
half = len(rim) // 2
pot = [(1, -half, rim), (2, -half + 1, "\\" + " " * (len(rim) - 4) + "/"),
       (3, -half + 2, "\\" + "_" * (len(rim) - 6) + "/"),
       (4, -half + 2, "(_)" + " " * (len(rim) - 10) + "(_)")]
for y, x, text in pot:
    draw(y, x, text, POT)

ys = [y for y, _ in cells]
xs = [x for _, x in cells]
x0 = min(xs)
def paint(text, colour):
    if not COLOR or colour is None or not text.strip():
        return text
    return "\x1b[38;2;%d;%d;%dm%s\x1b[0m" % (*colour, text)


out = []
for y in range(min(ys), max(ys) + 1):
    row = [(" ", None)] * (max(xs) - x0 + 1)
    for (cy, cx), cell in cells.items():
        if cy == y:
            row[cx - x0] = cell
    while row and row[-1][0] == " ":
        row.pop()
    # one escape per run of the same colour
    line, run, run_colour = "", "", None
    for ch, colour in row:
        if ch == " ":
            colour = run_colour            # spaces join the current run
        if colour != run_colour:
            line += paint(run, run_colour)
            run, run_colour = "", colour
        run += ch
    out.append(line + paint(run, run_colour))
tree = "\n".join(out)
# in a markdown file, fence it so the preview keeps the shape ($PAPER_FILE is
# the file being edited — set by Paper for every plugin)
if os.environ.get("PAPER_FILE", "").lower().endswith((".md", ".markdown", ".mdx")):
    tree = "```\n" + tree + "\n```"
print(tree)
