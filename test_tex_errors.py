"""Plain-words TeX errors (``tex_errors.py``); log excerpts are from real xelatex runs."""

from tex_errors import TexLogError, explain, parse_tex_log, summarize_tex_failure

UNDEFINED_TAGGED = r"""
File: umsb.fd 2013/01/14 v3.01 AMS symbols B
)
! Undefined control sequence.
<recently read> \fracc

l.11 ...,91}{}שלום }{\color[RGB]{2,37,91}{}$\fracc
                                                  {1}{2}$}
The control sequence at the end of the top line
of your error message was never \def'ed.
"""

UNDEFINED_PHANTOM = r"""
! Undefined control sequence.
<argument> \fracc
                  {1}{2}
l.11 שלום $\phantom{\fracc{1}{2}}
"""

DOUBLE_SUPERSCRIPT_PHANTOM = r"""
! Double superscript.
<argument> x^2^
               3
l.11 שלום $\phantom{x^2^3}
                          $
"""

DOUBLE_SUPERSCRIPT = r"""
! Double superscript.
l.11 ...37,91}{}שלום }{\color[RGB]{2,37,91}{}$x^2^
                                                  3$}
I treat `x^1^2' essentially like `x^1{}^2'.
"""

MISSING_DOLLAR = r"""
! Missing $ inserted.
<inserted text>
                $
l.11 שלום x_
            1
"""

RUNAWAY = r"""
Runaway argument?
{\frac {1}{2}$ \end {center} \end {document}
! File ended while scanning use of \mathpalette.
<inserted text>
                \par
<*> ...p.ih3RCQGWyz/media/Tex/861ac168b8477fa6.tex

I suspect you have forgotten a `}', causing me
"""

FONT = r"""
! Package fontspec Error: 
(fontspec)                The font "Davidd" cannot be found; this may be but
(fontspec)                usually is not a fontspec bug. Either there is a

For immediate help type H <return>.
 ...

l.5 \newfontfamily\hebrewfont{Davidd}
"""


def test_undefined_command_names_the_command():
    err = parse_tex_log(UNDEFINED_TAGGED)
    assert err is not None
    assert err.message == "Undefined control sequence"
    assert err.command == r"\fracc"
    assert explain(err) == r"LaTeX error: unknown command \fracc. Check its spelling."


def test_undefined_command_in_phantom_compile():
    err = parse_tex_log(UNDEFINED_PHANTOM)
    assert err is not None and err.command == r"\fracc"


def test_near_text_drops_segment_wrappers():
    err = parse_tex_log(DOUBLE_SUPERSCRIPT)
    assert err is not None
    assert err.near == "שלום $x^2^"
    assert explain(err) == 'LaTeX error: two ^ on one symbol. Use braces, e.g. x^{2^3}. Near "שלום $x^2^".'


def test_math_outside_dollars():
    err = parse_tex_log(MISSING_DOLLAR)
    assert err is not None
    assert explain(err).startswith("LaTeX error: math (such as ^, _ or \\alpha) outside $…$.")
    assert err.near == "שלום x_"


def test_unclosed_brace():
    err = parse_tex_log(RUNAWAY)
    assert err is not None
    assert explain(err) == "LaTeX error: a { that is never closed. Add the missing }."


def test_missing_font():
    err = parse_tex_log(FONT)
    assert err is not None
    assert explain(err) == 'LaTeX error: the font "Davidd" is not installed on this computer.'


def test_unknown_message_is_passed_through():
    assert explain(TexLogError(message="Something odd", near="abc")) == 'LaTeX error: Something odd. Near "abc".'


def test_long_near_text_keeps_the_end():
    err = parse_tex_log("! Double subscript.\nl.3 " + "a" * 40 + "x_1_\n")
    assert err is not None and err.near == "…" + ("a" * 40 + "x_1_")[-24:]


def test_log_without_error():
    assert parse_tex_log("This is XeTeX\nOutput written\n") is None


def test_summarize_reads_the_log_named_in_manims_error(tmp_path):
    log = tmp_path / "abc.log"
    log.write_text(UNDEFINED_TAGGED, encoding="utf-8")
    exc = ValueError(f"xelatex error converting to xdv. See log output above or the log file: {log}")
    assert summarize_tex_failure(exc) == r"LaTeX error: unknown command \fracc. Check its spelling."


def test_summarize_other_errors_and_missing_logs(tmp_path):
    assert summarize_tex_failure(RuntimeError("boom")) is None
    missing = tmp_path / "gone.log"
    assert summarize_tex_failure(ValueError(f"See the log file: {missing}")) is None


def test_near_text_unwraps_phantoms():
    err = parse_tex_log(DOUBLE_SUPERSCRIPT_PHANTOM)
    assert err is not None and err.near == "שלום $x^2^3"


def test_summarize_finds_the_log_when_manims_printer_crashes(tmp_path):
    log = tmp_path / "runaway.log"
    log.write_text(RUNAWAY, encoding="utf-8")

    def compile_tex(log_file):
        [][0]  # what Manim's print_tex_error does when the log has no "l.<n>" line

    try:
        compile_tex(log)
    except IndexError as exc:
        assert summarize_tex_failure(exc) == "LaTeX error: a { that is never closed. Add the missing }."
    else:
        raise AssertionError("expected IndexError")
