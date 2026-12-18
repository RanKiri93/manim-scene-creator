"""Turn a failed TeX run into one sentence a person can act on.

Manim raises ``ValueError("xelatex error converting to xdv. See log output above or the log
file: <path>.log")`` when TeX fails; the reason is only in that log. :func:`summarize_tex_failure`
reads the log and returns e.g. ``LaTeX error: unknown command \\fracc. Check its spelling.``,
or ``None`` when the exception is not a TeX failure or the log cannot be read.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

_LOG_PATH = re.compile(r"log file:\s*(.+?\.log)\s*$", re.MULTILINE)
_CONTROL_SEQ = re.compile(r"\\[A-Za-z@]+")
# Wrappers HebrewMathLine adds around the user's text (segment tag colours, phantoms).
_WRAPPERS = re.compile(r"\\leavevmode|\}?\{\\color\[RGB\]\{\d+,\d+,\d+\}\{\}")
# What is left of a colour wrapper when TeX cut the start of the line ("...37,91}{}text").
_CUT_WRAPPER = re.compile(r"^[\\{}\[\]colrRGB\d,]*\{\}")
_PHANTOM = "\\phantom{"
_NEAR_CHARS = 24


@dataclass(frozen=True)
class TexLogError:
    message: str
    """TeX's own message without the leading ``!`` and trailing period."""
    command: str | None = None
    """The undefined control sequence, for "Undefined control sequence"."""
    near: str | None = None
    """The end of the source line up to where TeX stopped, wrappers removed."""


def parse_tex_log(log: str) -> TexLogError | None:
    """The first error in a TeX log, or ``None`` when the log has none."""
    lines = log.splitlines()
    start = next((i for i, ln in enumerate(lines) if ln.startswith("!")), None)
    if start is None:
        return None
    message = lines[start][1:].strip()
    # Package errors continue on lines like "(fontspec)   The font ... cannot be found".
    for ln in lines[start + 1 : start + 8]:
        cont = re.match(r"^\([A-Za-z@-]+\)\s+(.*)$", ln)
        if not cont:
            break
        message = f"{message} {cont.group(1).strip()}"
    message = message.rstrip(".")
    command: str | None = None
    near: str | None = None
    for ln in lines[start + 1 : start + 12]:
        m = re.match(r"^(?:<[^>]+>|l\.\d+)\s?(.*)$", ln)
        if not m:
            continue
        text = m.group(1)
        if command is None and message == "Undefined control sequence":
            found = _CONTROL_SEQ.findall(text)
            if found:
                command = found[-1]
        if ln.startswith("l."):
            near = _near_text(text)
            break
    return TexLogError(message=message, command=command, near=near)


def _near_text(before: str) -> str | None:
    text = before
    if text.startswith("..."):
        text = _CUT_WRAPPER.sub("", text[3:])
    text = _drop_phantoms(_WRAPPERS.sub("", text)).strip()
    if not text:
        return None
    if len(text) > _NEAR_CHARS:
        text = "…" + text[-_NEAR_CHARS:]
    return text


def _drop_phantoms(text: str) -> str:
    """``\\phantom{x}`` -> ``x`` (the closing brace too, when the line has it)."""
    out: list[str] = []
    i = 0
    open_depths: list[int] = []
    depth = 0
    while i < len(text):
        if text.startswith(_PHANTOM, i):
            open_depths.append(depth)
            depth += 1
            i += len(_PHANTOM)
            continue
        ch = text[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if open_depths and open_depths[-1] == depth:
                open_depths.pop()
                i += 1
                continue
        out.append(ch)
        i += 1
    return "".join(out)


_FONT_MISSING = re.compile(r'The font "([^"]+)" cannot be found')
_UNKNOWN_ENV = re.compile(r"Environment (\S+) undefined")


def explain(err: TexLogError) -> str:
    """One line: what is wrong and how to fix it, in plain words."""
    msg = err.message
    if msg == "Undefined control sequence":
        what = f"unknown command {err.command}" if err.command else "unknown command"
        return f"LaTeX error: {what}. Check its spelling."
    if m := _FONT_MISSING.search(msg):
        return f'LaTeX error: the font "{m.group(1)}" is not installed on this computer.'
    if m := _UNKNOWN_ENV.search(msg):
        return f"LaTeX error: unknown environment {m.group(1)}."
    hint = _HINTS.get(msg)
    if hint is None:
        for prefix, text in _PREFIX_HINTS:
            if msg.startswith(prefix):
                hint = text
                break
    where = f' Near "{err.near}".' if err.near else ""
    if hint is None:
        return f"LaTeX error: {msg}.{where}"
    return f"LaTeX error: {hint}{where}"


_HINTS: dict[str, str] = {
    "Double superscript": "two ^ on one symbol. Use braces, e.g. x^{2^3}.",
    "Double subscript": "two _ on one symbol. Use braces, e.g. x_{i_1}.",
    "Missing $ inserted": "math (such as ^, _ or \\alpha) outside $…$. Put the math between $ signs.",
    "Extra }, or forgotten $": "a } without a matching {, or a missing $.",
    "Missing } inserted": "a { that is never closed. Add the missing }.",
    "Missing { inserted": "a missing {. Commands like \\frac need braces: \\frac{a}{b}.",
    "Extra alignment tab has been changed to \\cr": "too many & in a row of a matrix or table.",
    "Misplaced alignment tab character &": "& is only allowed inside a matrix or aligned block.",
    "Display math should end with $$": "an unclosed $$.",
    "Missing \\right. inserted": "a \\left without a matching \\right.",
    "Extra \\right": "a \\right without a matching \\left.",
}

_PREFIX_HINTS: tuple[tuple[str, str], ...] = (
    ("File ended while scanning use of", "a { that is never closed. Add the missing }."),
    ("Paragraph ended before", "a { that is never closed. Add the missing }."),
)


def summarize_tex_failure(exc: BaseException) -> str | None:
    """A plain-words line for a failed TeX run, or ``None`` when there is nothing to say."""
    path = _log_path(exc)
    if path is None:
        return None
    try:
        log = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    err = parse_tex_log(log)
    return explain(err) if err else None


def _log_path(exc: BaseException) -> Path | None:
    m = _LOG_PATH.search(str(exc))
    if m:
        return Path(m.group(1))
    # Manim's own error printer can fail (IndexError when the log has no "l.<n>" line, as for an
    # unclosed brace) before it raises the error naming the log; its frame still holds the path.
    tb = exc.__traceback__
    while tb is not None:
        found = tb.tb_frame.f_locals.get("log_file")
        if isinstance(found, (str, Path)) and str(found).endswith(".log"):
            return Path(found)
        tb = tb.tb_next
    return None
