import json
from pathlib import Path
import re
import unicodedata

CHAR_REPLACEMENTS = str.maketrans(
    {
        "’": "'",
        "‘": "'",
        "“": '"',
        "”": '"',
        "–": "-",
        "—": "-",
        "−": "-",
        "\u00a0": " ",
    }
)

VI_DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"]

_FALLBACK_MATH_LETTER_VI = {
    "a": "a", "b": "bê", "c": "xê", "d": "đê", "e": "e", "f": "ép", "g": "gờ",
    "h": "hát", "i": "i", "j": "di", "k": "ca", "l": "lờ", "m": "mờ", "n": "nờ",
    "o": "o", "ô": "ô", "ơ": "ơ", "p": "pê", "q": "quy", "r": "rờ", "s": "ét",
    "t": "tê", "u": "u", "v": "vê", "w": "đáp liu", "x": "ích", "y": "y", "z": "dét",
}
_FALLBACK_CODE_LETTER_VI = {
    "a": "ây", "b": "bi", "c": "xi", "d": "đi", "e": "i", "f": "ép", "g": "gi",
    "h": "ếch", "i": "ai", "j": "giây", "k": "cây", "l": "eo", "m": "em", "n": "en",
    "o": "ô", "p": "pi", "q": "kiu", "r": "a", "s": "ét", "t": "ti", "u": "iu",
    "v": "vi", "w": "đắp bồ iu", "x": "ích", "y": "oai", "z": "dét",
}


def _load_shared_spec() -> dict:
    for p in (
        Path(__file__).resolve().parent.parent / "lib" / "shared-math-speech-spec.json",
        Path(__file__).resolve().parent / "shared-math-speech-spec.json",
    ):
        if p.exists():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                pass
    return {"mathLetterVi": _FALLBACK_MATH_LETTER_VI, "codeLetterVi": _FALLBACK_CODE_LETTER_VI}


_SPEC = _load_shared_spec()
MATH_LETTER_VI: dict[str, str] = dict(_SPEC.get("mathLetterVi") or _FALLBACK_MATH_LETTER_VI)
CODE_LETTER_VI: dict[str, str] = dict(_SPEC.get("codeLetterVi") or _FALLBACK_CODE_LETTER_VI)

UPPER_ACRONYMS_VI = {
    "CLB": "câu lạc bộ",
    "CNTT": "công nghệ thông tin",
    "KHMT": "khoa học máy tính",
    "CTDL": "cấu trúc dữ liệu",
    "AI": "ây ai",
    "API": "ây pi ai",
    "GPU": "gi pi iu",
    "CPU": "xi pi iu",
    "SQL": "ét kiu eo",
    "URL": "iu a eo",
    "HTTP": "ếch ti ti pi",
    "HTTPS": "ếch ti ti pi ét",
    "PDF": "pi đi ép",
    "JWT": "giây đắp bồ iu ti",
    "PKCE": "pi cây xi i",
    "SSO": "ét ét ô",
    "LMS": "eo em ét",
    "USB": "iu ét bi",
    "LLM": "eo eo em",
    "TTS": "ti ti ét",
    "STT": "ét ti ti",
    "SVD": "ét vi đi",
    "PCA": "pi xi ây",
    "BFS": "bi ép ét",
    "DFS": "đi ép ét",
    "BST": "bi ét ti",
    "AVL": "ây vi eo",
    "DP": "đi pi",
}

VI_DIACRITIC_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]",
    re.IGNORECASE,
)
VI_FUNC_RE = re.compile(
    r"\b(của|và|là|trong|cho|với|các|những|không|khi|để|từ|theo|câu|bài|học|phần|môn|cộng|trừ|nhân|bằng)\b",
    re.IGNORECASE,
)
EN_STOP_RE = re.compile(
    r"\b(the|is|are|was|were|of|in|on|at|by|to|for|and|or|with|from|over|under|that|this|we|you|our|have|has|can|will|course|students)\b",
    re.IGNORECASE,
)


def _is_vi_context(text: str) -> bool:
    if VI_DIACRITIC_RE.search(text):
        return True
    if VI_FUNC_RE.search(text):
        return True
    if EN_STOP_RE.search(text):
        return False
    return True


def _read_two_vi(n: int) -> str:
    if n < 10:
        return VI_DIGITS[n]
    if n == 10:
        return "mười"
    if n < 20:
        u = n % 10
        return "mười lăm" if u == 5 else f"mười {VI_DIGITS[u]}"
    t, u = divmod(n, 10)
    if u == 0:
        return f"{VI_DIGITS[t]} mươi"
    if u == 1:
        return f"{VI_DIGITS[t]} mươi mốt"
    if u == 4:
        return f"{VI_DIGITS[t]} mươi tư"
    if u == 5:
        return f"{VI_DIGITS[t]} mươi lăm"
    return f"{VI_DIGITS[t]} mươi {VI_DIGITS[u]}"


def _read_three_vi(n: int, leading_zero: bool) -> str:
    h, rem = divmod(n, 100)
    if not leading_zero and h == 0:
        return _read_two_vi(rem)
    head = f"{VI_DIGITS[h]} trăm"
    if rem == 0:
        return head
    if rem < 10:
        return f"{head} linh {VI_DIGITS[rem]}"
    return f"{head} {_read_two_vi(rem)}"


def _int_to_vi(raw: str) -> str:
    if not raw.isdigit():
        return raw
    if len(raw) > 1 and raw.startswith("0"):
        return " ".join(VI_DIGITS[int(c)] for c in raw)
    if len(raw) >= 7 and not raw.endswith("000"):
        return " ".join(VI_DIGITS[int(c)] for c in raw)
    if len(raw) > 12:
        return " ".join(VI_DIGITS[int(c)] for c in raw)
    n = int(raw)
    if n < 100:
        return _read_two_vi(n)
    if n < 1000:
        return _read_three_vi(n, False)
    b, rem = divmod(n, 1_000_000_000)
    m, rem = divmod(rem, 1_000_000)
    k, u = divmod(rem, 1_000)
    parts: list[str] = []
    started = False
    if b:
        parts.append(f"{_read_three_vi(b, False)} tỷ")
        started = True
    if m:
        parts.append(f"{_read_three_vi(m, started)} triệu")
        started = True
    if k:
        parts.append(f"{_read_three_vi(k, started)} nghìn")
        started = True
    if u:
        parts.append(_read_three_vi(u, started))
    return " ".join(parts)


def _math_vi(ch: str) -> str:
    return " ".join(MATH_LETTER_VI.get(c.lower(), c.lower()) for c in ch)


SUBSCRIPT_MAP = str.maketrans("₀₁₂₃₄₅₆₇₈₉ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ", "0123456789aehijklmnoprstuvx")
SUPERSCRIPT_MAP = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ", "0123456789ni")


def _normalize_unicode_math(s: str, vi: bool) -> str:
    s = re.sub(r"([A-Za-z0-9)])\s*(?:⁻¹|\^\{\s*-1\s*\}|\^-1\b)", lambda m: f"{m.group(1)} {'nghịch đảo' if vi else 'inverse'} ", s)
    s = re.sub(r"ℝ(?=\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]))", "R", s)
    s = re.sub(r"ℂ(?=\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]))", "C", s)
    s = s.replace("ℝ", " rờ " if vi else " R ").replace("ℕ", " nờ " if vi else " N ")
    s = s.replace("ℤ", " dét " if vi else " Z ").replace("ℚ", " quy " if vi else " Q ").replace("ℂ", " xê " if vi else " C ")
    s = re.sub(r"([A-Za-z)])([₀₁₂₃₄₅₆₇₈₉ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]+)", lambda m: f"{m.group(1)}_{m.group(2).translate(SUBSCRIPT_MAP)}", s)
    s = s.translate(SUBSCRIPT_MAP)
    s = re.sub(r"_\{([A-Za-z0-9]{1,3})\}", r"_\1", s)
    s = re.sub(r"\^\{([A-Za-z0-9]{1,3})\}", r"^\1", s)
    s = re.sub(r"([A-Za-z0-9_)])([⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ]+)", lambda m: f"{m.group(1)}^{m.group(2).translate(SUPERSCRIPT_MAP)}", s)
    s = re.sub(r"[•✓✔✗✘★☆]", " ", s)
    return s


_KNOWN_MATH_FUNCS = {
    "sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "exp", "lim",
    "det", "dim", "ker", "min", "max", "sup", "inf", "gcd", "lcm", "mod",
    "arg", "deg", "sgn", "rank", "span", "diag", "len",
}
_NON_UNIT_EXCLUSIONS = {
    "ms", "cm", "km", "kg", "hz", "gb", "mb", "kb", "db", "px", "pt",
    "em", "vh", "vw", "ns", "us", "mm", "ml", "mg", "am", "pm",
}
_DU_VI_TAIL_RE = re.compile(
    r"^\s+(?:lịch|học|nhập|kích|hành|dương|xuân|khách|sinh|ngoạn|thuyền|ca|côn|đãng|mục|nhiên|thực|cư|tử)\b",
    re.IGNORECASE,
)
_MATH_CTX_RE = re.compile(
    r"(?:đạo hàm|vi phân|tích phân|nguyên hàm|hàm số|hàm|biến|phương trình|công thức|bằng|cộng|trừ|nhân|chia|trên|mũ|căn|\bsin\b|\bcos\b|\btan\b|\bcot\b|\bln\b|\blog\b|[=+\-*/^∫∂])",
    re.IGNORECASE,
)
_INSERTED_SPOKEN_VI = {
    "đê", "bê", "xê", "ép", "gờ", "di", "lờ", "mờ", "nờ", "pê", "rờ", "ét", "tê", "vê",
    "sin", "len", "min", "mắc", "cốt", "lốc", "phi", "của", "từ", "đến", "cho", "với",
    "mọi", "hợp", "giao", "và", "mũ", "tập", "số", "nhân", "cộng", "trừ", "chia", "bằng",
    "khác", "theo", "khi", "tích", "đạo", "hàm", "giá", "trị", "hay", "là", "căn", "bậc",
    "hai", "ba", "quy", "ích", "đáp", "liu", "hát", "tổng", "âm",
    "ca", "dét", "tổ", "chập", "ma", "trận", "gồm", "hàng", "cấp", "các", "tất", "cả", "sau",
}


def _skip_ws(s: str, pos: int) -> int:
    while pos < len(s) and s[pos].isspace():
        pos += 1
    return pos


def _extract_group(s: str, pos: int, open_ch: str = "{", close_ch: str = "}") -> tuple[str, int] | None:
    start = _skip_ws(s, pos)
    if start >= len(s) or s[start] != open_ch:
        return None
    depth = 0
    i = start
    while i < len(s):
        ch = s[i]
        if ch == "\\" and i + 1 < len(s):
            i += 2
            continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return s[start + 1 : i], i + 1
        i += 1
    return None


def _read_single_or_brace(s: str, pos: int) -> tuple[str, int] | None:
    i = _skip_ws(s, pos)
    if i >= len(s):
        return None
    if s[i] == "{":
        return _extract_group(s, i, "{", "}")
    if s[i] == "\\":
        m = re.match(r"^\\[A-Za-z]+", s[i:])
        if m:
            return m.group(0), i + len(m.group(0))
    return s[i], i + 1


def _expand_latex_ast(expr: str, vi: bool, depth: int = 0) -> str:
    if not expr or depth > 6:
        return expr
    out: list[str] = []
    i = 0
    n = len(expr)
    while i < n:
        # 1. Matrices & determinants
        if expr.startswith("\\begin{", i):
            m_env = re.match(r"^\\begin\{(bmatrix|pmatrix|vmatrix|matrix)\}", expr[i:])
            if m_env:
                env = m_env.group(1)
                end_tag = f"\\end{{{env}}}"
                body_start = i + m_env.end()
                body_end = expr.find(end_tag, body_start)
                if body_end >= 0:
                    rows = [r.strip() for r in expr[body_start:body_end].split("\\\\") if r.strip()]
                    row_texts = []
                    for r_idx, row in enumerate(rows):
                        cols = [_expand_latex_ast(c.strip(), vi, depth + 1) for c in row.split("&") if c.strip()]
                        row_texts.append(
                            f"hàng {r_idx + 1}: {', '.join(cols)}" if vi else f"row {r_idx + 1}: {', '.join(cols)}"
                        )
                    lbl = (f"định thức cấp {len(rows)}" if env == "vmatrix" else "ma trận") if vi else (
                        f"determinant of size {len(rows)}" if env == "vmatrix" else "matrix"
                    )
                    out.append(f" {lbl} {'gồm' if vi else 'with'} {'; '.join(row_texts)} ")
                    i = body_end + len(end_tag)
                    continue

        # 2. Nested \frac / \dfrac / \tfrac + derivatives
        frac_handled = False
        for cmd in ("\\frac", "\\dfrac", "\\tfrac"):
            if expr.startswith(cmd, i) and (i + len(cmd) >= n or not expr[i + len(cmd)].isalpha()):
                g_num = _extract_group(expr, i + len(cmd))
                g_den = _extract_group(expr, g_num[1]) if g_num else None
                if g_num and g_den:
                    nr, dr = g_num[0].strip(), g_den[0].strip()
                    d2n = re.match(r"^d\^\{?2\}?\s*([A-Za-z])$", nr)
                    d2d = re.match(r"^d\s*([A-Za-z])\^\{?2\}?$", dr)
                    if d2n and d2d:
                        out.append(
                            f" đê bình phương {_math_vi(d2n.group(1))} trên đê {_math_vi(d2d.group(1))} bình phương "
                            if vi else f" d squared {d2n.group(1)} over d {d2d.group(1)} squared "
                        )
                    elif (dun := re.match(r"^d\s*([A-Za-z])$", nr)) and (dvd := re.match(r"^d\s*([A-Za-z])$", dr)):
                        out.append(
                            f" đê {_math_vi(dun.group(1))} trên đê {_math_vi(dvd.group(1))} "
                            if vi else f" d {dun.group(1)} over d {dvd.group(1)} "
                        )
                    elif nr == "d" and (dvd2 := re.match(r"^d\s*([A-Za-z])$", dr)):
                        out.append(
                            f" đê trên đê {_math_vi(dvd2.group(1))} " if vi else f" d over d {dvd2.group(1)} "
                        )
                    elif (pn := re.match(r"^\\partial\s*([A-Za-z])$", nr)) and (pd := re.match(r"^\\partial\s*([A-Za-z])$", dr)):
                        out.append(
                            f" đạo hàm riêng của {_math_vi(pn.group(1))} theo {_math_vi(pd.group(1))} "
                            if vi else f" partial {pn.group(1)} over partial {pd.group(1)} "
                        )
                    else:
                        ne = _expand_latex_ast(nr, vi, depth + 1).strip()
                        de = _expand_latex_ast(dr, vi, depth + 1).strip()
                        nested = bool(re.search(r"\\d?frac\b", nr))
                        if vi:
                            out.append(f" {ne}, tất cả trên {de} " if nested else f" {ne} trên {de} ")
                        else:
                            out.append(f" {ne}, all over {de} " if nested else f" {ne} over {de} ")
                    i = g_den[1]
                    frac_handled = True
                    break
        if frac_handled:
            continue

        # 3. \sqrt[n]{A} / \sqrt{A}
        if expr.startswith("\\sqrt", i) and (i + 5 >= n or not expr[i + 5].isalpha()):
            g_deg = _extract_group(expr, i + 5, "[", "]")
            g_rad = _extract_group(expr, g_deg[1] if g_deg else i + 5)
            if g_rad:
                re_exp = _expand_latex_ast(g_rad[0].strip(), vi, depth + 1).strip()
                if g_deg:
                    dg_exp = _expand_latex_ast(g_deg[0].strip(), vi, depth + 1).strip()
                    out.append(f" căn bậc {dg_exp} của {re_exp} " if vi else f" {dg_exp} root of {re_exp} ")
                else:
                    out.append(f" căn bậc hai của {re_exp} " if vi else f" square root of {re_exp} ")
                i = g_rad[1]
                continue

        # 4. \binom{n}{k}
        if expr.startswith("\\binom", i) and (i + 6 >= n or not expr[i + 6].isalpha()):
            gn = _extract_group(expr, i + 6)
            gk = _extract_group(expr, gn[1]) if gn else None
            if gn and gk:
                ne = _expand_latex_ast(gn[0].strip(), vi, depth + 1).strip()
                ke = _expand_latex_ast(gk[0].strip(), vi, depth + 1).strip()
                out.append(f" tổ hợp chập {ke} của {ne} " if vi else f" {ne} choose {ke} ")
                i = gk[1]
                continue

        # 5. Combinatorics C_n^k / A_n^k
        if expr[i] in ("C", "A") and (i == 0 or not (expr[i - 1].isalpha() or expr[i - 1] == "\\")):
            if i + 1 < n and expr[i + 1] in ("_", "^"):
                op1 = expr[i + 1]
                g1 = _read_single_or_brace(expr, i + 2)
                p2 = _skip_ws(expr, g1[1]) if g1 else n
                if g1 and p2 < n and expr[p2] in ("_", "^") and expr[p2] != op1:
                    g2 = _read_single_or_brace(expr, p2 + 1)
                    if g2:
                        nraw = g1[0].strip() if op1 == "_" else g2[0].strip()
                        kraw = g1[0].strip() if op1 == "^" else g2[0].strip()
                        ne = _expand_latex_ast(nraw, vi, depth + 1).strip()
                        ke = _expand_latex_ast(kraw, vi, depth + 1).strip()
                        if expr[i] == "C":
                            out.append(f" tổ hợp chập {ke} của {ne} " if vi else f" combination of {ke} from {ne} ")
                        else:
                            out.append(f" chỉnh hợp chập {ke} của {ne} " if vi else f" permutation of {ke} from {ne} ")
                        i = g2[1]
                        continue

        # 6. \int_{a}^{b}, \sum_{a}^{b}, \lim_{x \to 0}
        if (expr.startswith("\\int", i) or expr.startswith("\\sum", i)) and (i + 4 >= n or not expr[i + 4].isalpha()):
            is_int = expr.startswith("\\int", i)
            cur = _skip_ws(expr, i + 4)
            low = high = None
            for _ in range(2):
                cur = _skip_ws(expr, cur)
                if cur < n and expr[cur] == "_" and low is None:
                    g = _read_single_or_brace(expr, cur + 1)
                    if g:
                        low = _expand_latex_ast(g[0].strip(), vi, depth + 1).strip()
                        cur = g[1]
                elif cur < n and expr[cur] == "^" and high is None:
                    g = _read_single_or_brace(expr, cur + 1)
                    if g:
                        high = _expand_latex_ast(g[0].strip(), vi, depth + 1).strip()
                        cur = g[1]
            if low is not None and high is not None:
                kw = "tích phân" if is_int else "tổng sigma"
                out.append(f" {kw} từ {low} đến {high} của " if vi else f" {'integral' if is_int else 'sum'} from {low} to {high} of ")
                i = cur
                continue

        if expr.startswith("\\lim", i) and (i + 4 >= n or not expr[i + 4].isalpha()):
            cur = _skip_ws(expr, i + 4)
            if cur < n and expr[cur] == "_":
                g = _extract_group(expr, cur + 1)
                if g:
                    parts = re.split(r"\\to|\\rightarrow|→", g[0], maxsplit=1)
                    if len(parts) == 2:
                        lhs = _expand_latex_ast(parts[0].strip(), vi, depth + 1).strip()
                        rhs = _expand_latex_ast(parts[1].strip(), vi, depth + 1).strip()
                        out.append(f" giới hạn khi {lhs} tiến tới {rhs} của " if vi else f" limit as {lhs} approaches {rhs} of ")
                        i = g[1]
                        continue

        # 7. Braced multi-token superscripts & subscripts
        if expr[i] == "^" and _skip_ws(expr, i + 1) < n and expr[_skip_ws(expr, i + 1)] == "{":
            g = _extract_group(expr, i + 1)
            if g:
                raw = g[0].strip()
                if raw == "-1":
                    out.append(" nghịch đảo " if vi else " inverse ")
                elif raw == "2":
                    out.append(" bình phương " if vi else " squared ")
                elif raw == "3":
                    out.append(" lập phương " if vi else " cubed ")
                else:
                    inner = _expand_latex_ast(raw, vi, depth + 1).strip()
                    out.append(f" mũ {inner} " if vi else f" to the power of {inner} ")
                i = g[1]
                continue

        if expr[i] == "_" and _skip_ws(expr, i + 1) < n and expr[_skip_ws(expr, i + 1)] == "{":
            g = _extract_group(expr, i + 1)
            if g:
                raw = g[0].strip()
                if re.search(r"[+\-*/]", raw):
                    out.append(f" {_expand_latex_ast(raw, vi, depth + 1).strip()} ")
                elif len(raw) <= 3 and re.fullmatch(r"[A-Za-z0-9]+", raw):
                    out.append(f"_{raw}")
                else:
                    out.append(f" {_expand_latex_ast(raw, vi, depth + 1).strip()} ")
                i = g[1]
                continue

        out.append(expr[i])
        i += 1
    return "".join(out)


def _verbalize_latex_span(expr: str, vi: bool) -> str:
    slots: list[str] = []

    def _save_text(m: re.Match) -> str:
        idx = len(slots)
        slots.append(m.group(1))
        return f" \x00TXT{idx}\x00 "

    s = re.sub(r"\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}", _save_text, expr)
    s = re.sub(r"\\(?:left|right|big|Big|bigg|Bigg)\b", " ", s)
    s = re.sub(r"\\(?:quad|qquad|,|;|!)", " ", s)
    s = re.sub(r"\\\{|\\}", " ", s)
    s = _expand_latex_ast(s, vi)
    if vi:
        s = re.sub(r"\\partial\b", " đạo hàm riêng ", s)
        s = re.sub(r"\\int\b", " tích phân của ", s)
        s = re.sub(r"\\sum\b", " tổng sigma ", s)
        s = re.sub(r"\\prod\b", " tích ", s)
        for pat, rep in [
            (r"\\sin\b", " sin "), (r"\\cos\b", " cốt "), (r"\\tan\b", " tang "), (r"\\cot\b", " cô tang "),
            (r"\\ln\b", " len "), (r"\\log\b", " lốc "), (r"\\exp\b", " e mũ "), (r"\\lim\b", " giới hạn "),
            (r"\\det\b", " định thức "), (r"\\rank\b", " hạng "), (r"\\dim\b", " số chiều "), (r"\\ker\b", " hạt nhân "),
            (r"\\max\b", " mắc "), (r"\\min\b", " min "),
        ]:
            s = re.sub(pat, rep, s)
        s = re.sub(r"\\mathbb\{([A-Z])\}", lambda m: f" {_math_vi(m.group(1))} ", s)
        s = re.sub(r"\\[A-Za-z]+", " ", s)
        s = _normalize_unicode_math(s, True)
        s = re.sub(
            r"\b(\d+)([A-Za-z]{1,3})\b",
            lambda m: m.group(0) if m.group(2).lower() in (_KNOWN_MATH_FUNCS | _NON_UNIT_EXCLUSIONS) else f" {_int_to_vi(m.group(1))} {_math_vi(m.group(2))} ",
            s,
        )
        s = re.sub(r"\b([A-Za-z])'(?![A-Za-z])", lambda m: f" {_math_vi(m.group(1))} phẩy ", s)
        s = re.sub(
            r"(?<![A-Za-zÀ-ỹ\x00])([A-Za-z]{2,3})(?![A-Za-zÀ-ỹ\x00])",
            lambda m: m.group(0) if m.group(1).lower() in (_KNOWN_MATH_FUNCS | _INSERTED_SPOKEN_VI) else f" {_math_vi(m.group(1))} ",
            s,
        )
    else:
        s = re.sub(r"\\partial\b", " partial ", s)
        s = re.sub(r"\\int\b", " integral of ", s)
        s = re.sub(r"\\sum\b", " sum of ", s)
        s = re.sub(r"\\prod\b", " product of ", s)
        s = re.sub(r"\\[A-Za-z]+", " ", s)
    s = re.sub(r"\x00TXT(\d+)\x00", lambda m: slots[int(m.group(1))], s)
    return f" {s} "


def _verbalize_bilingual(s: str) -> str:
    raw_orig = s
    vi = _is_vi_context(s)
    # Explicit LaTeX math spans (`$$...$$`, `\[...\]`, `\(...\)`, `$...$`) FIRST
    s = re.sub(r"\$\$([\s\S]+?)\$\$", lambda m: _verbalize_latex_span(m.group(1), vi), s)
    s = re.sub(r"\\\[([\s\S]+?)\\\]", lambda m: _verbalize_latex_span(m.group(1), vi), s)
    s = re.sub(r"\\\(([\s\S]+?)\\\)", lambda m: _verbalize_latex_span(m.group(1), vi), s)
    s = re.sub(r"\$([^$\n]+?)\$", lambda m: _verbalize_latex_span(m.group(1), vi), s)
    s = _normalize_unicode_math(s, vi)
    if not vi:
        s = re.sub(
            r"\b(?:SoDiTEC|SoDiTech|SolidTech)\s*(?:×|[xX])\s*RoleFlip\b",
            " SoDiTEC and Role Flip ",
            s,
            flags=re.IGNORECASE,
        )
        s = re.sub(r"\bRoleFlip\b", " Role Flip ", s, flags=re.IGNORECASE)
        return s

    # Brand & Co-brand tokens FIRST (never read "SoDiTEC × RoleFlip" as "nhân" or "ích"!)
    s = re.sub(
        r"\b(?:SoDiTEC|SoDiTech|SolidTech)\s*(?:×|[xX])\s*RoleFlip\b",
        " sô đi tếch kết hợp cùng role flip ",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"\bRoleFlip\s*(?:×|[xX])\s*(?:SoDiTEC|SoDiTech|SolidTech)\b",
        " role flip kết hợp cùng sô đi tếch ",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"\b(?:SoDiTEC|SoDiTech|SolidTech)\b", " sô đi tếch ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bRoleFlip\b", " role flip ", s, flags=re.IGNORECASE)

    # Tech & hardware tokens first
    s = re.sub(r"\bC\+\+", " xi cộng cộng ", s)
    s = re.sub(r"\bF5-?TTS\b", " ép năm ti ti ét ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bPD200X\b", " pi đi hai trăm ích ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bL4\b", " eo bốn ", s)
    s = re.sub(r"\bL(1|2)\s+(?=regularization|norm|loss\b)", lambda m: f" eo {_int_to_vi(m.group(1))} ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bR2\b", " a hai ", s)
    s = re.sub(r"\bMP3\b", " em pi ba ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bMP4\b", " em pi bốn ", s, flags=re.IGNORECASE)
    s = re.sub(r"\b2D\b", " hai đê ", s, flags=re.IGNORECASE)
    s = re.sub(r"\b3D\b", " ba đê ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bbf16\b", " bi ép mười sáu ", s, flags=re.IGNORECASE)
    s = re.sub(r"\bfp16\b", " ép pi mười sáu ", s, flags=re.IGNORECASE)

    # University course codes (MI1144E, MI1111, IT3011...)
    def _code_repl(m: re.Match) -> str:
        pfx, digs, sfx = m.group(1), m.group(2), m.group(3)
        if not (pfx.isupper() or pfx.lower() in {"mi", "it", "et", "ph", "ee", "me", "ch", "em", "ssh", "fl", "cs", "dsa"}):
            return m.group(0)
        lp = " ".join(CODE_LETTER_VI.get(c.lower(), c.lower()) for c in pfx)
        dg = " ".join(VI_DIGITS[int(c)] for c in digs)
        sf = (" " + " ".join(CODE_LETTER_VI.get(c.lower(), c.lower()) for c in sfx)) if sfx else ""
        return f" {lp} {dg}{sf} "

    s = re.sub(r"\b([A-Za-z]{2,4})[- ]?(\d{2,6})([A-Za-z]{0,2})\b", _code_repl, s)

    # Vietnamese mathematical functions, subscripts, and monomials ("ax + b" -> "a ích cộng bê", "X1, X2" -> "ích một, ích hai")
    s = re.sub(r"\bdet\(\s*([A-Za-z])\s*\)", lambda m: f" định thức của {_math_vi(m.group(1))} ", s)
    s = re.sub(r"\brank\(\s*([A-Za-z])\s*\)", lambda m: f" hạng của {_math_vi(m.group(1))} ", s)
    s = re.sub(
        r"\b([fghFGHPT])(\s+nghịch đảo)?\(\s*([a-zA-Z])(?:_?(\d{1,2}))?\s*\)",
        lambda m: f" {_math_vi(m.group(1))}{m.group(2) or ''} {_math_vi(m.group(3))}{(' ' + _int_to_vi(m.group(4))) if m.group(4) else ''} ",
        s,
    )
    s = re.sub(r"\b([A-Za-z])'(?![A-Za-z])", lambda m: f" {_math_vi(m.group(1))} phẩy ", s)
    # Plain-text derivatives & differentials ("du/dx" -> "đê u trên đê ích", "dx" -> "đê ích", "du" -> "đê u")
    has_math_ctx = bool(_MATH_CTX_RE.search(raw_orig))
    s = re.sub(r"\bd([a-zA-Z])\s*/\s*d([a-zA-Z])\b", lambda m: f" đê {_math_vi(m.group(1))} trên đê {_math_vi(m.group(2))} ", s)
    s = re.sub(r"\bd\s*/\s*d([a-zA-Z])\b", lambda m: f" đê trên đê {_math_vi(m.group(1))} ", s)
    s = re.sub(r"\bd([xyzvtfsgh])\b", lambda m: f" đê {_math_vi(m.group(1))} ", s)

    def _du_repl(m: re.Match) -> str:
        if not has_math_ctx:
            return m.group(0)
        if _DU_VI_TAIL_RE.search(m.string[m.end() :]):
            return m.group(0)
        return " đê u "

    s = re.sub(r"\bdu\b", _du_repl, s)
    if has_math_ctx:
        s = re.sub(
            r"\b(\d+)([a-zA-Z]{2})\b",
            lambda m: m.group(0) if m.group(2).lower() in _NON_UNIT_EXCLUSIONS else f" {_int_to_vi(m.group(1))} {_math_vi(m.group(2))} ",
            s,
        )
    s = re.sub(r"\b(\d+)([a-zA-Z])(?=(?:_\d{1,2}|\d{1,2})(?:\^\w+)?\b)", r"\1 \2", s)
    s = re.sub(r"\b([a-zA-Z])_?(\d{1,2})\^2\b", lambda m: f" {_math_vi(m.group(1))} {_int_to_vi(m.group(2))} bình phương ", s)
    s = re.sub(r"\b([a-zA-Z])_?(\d{1,2})\^3\b", lambda m: f" {_math_vi(m.group(1))} {_int_to_vi(m.group(2))} lập phương ", s)
    s = re.sub(
        r"\b([a-zA-Z])_(\d{1,2})\b",
        lambda m: f" {_math_vi(m.group(1))} {' '.join(VI_DIGITS[int(c)] for c in m.group(2)) if len(m.group(2)) == 2 and '0' not in m.group(2) and m.group(1).lower() in 'abcmd' else _int_to_vi(m.group(2))} ",
        s,
    )
    s = re.sub(r"\b([a-zA-Z])_([ijknmt]{1,2})\b", lambda m: f" {_math_vi(m.group(1))} {_math_vi(m.group(2))} ", s)
    s = re.sub(r"\b([a-zA-Z])(\d{1,2})\b", lambda m: f" {_math_vi(m.group(1))} {_int_to_vi(m.group(2))} ", s)

    def _mono_repl(m: re.Match) -> str:
        full = m.group(0)
        if full.lower() in {"by", "my"}:
            return full
        return f" {_math_vi(m.group(1))} {m.group(2)}"

    s = re.sub(r"\b([abcdfkmnABCDFKMN])([xyzXYZ])(?=(?:\^\d+|²|³)?\b)", _mono_repl, s)
    s = re.sub(r"\b(\d+)\s*([xyzXYZ])(?=(?:\^\d+|²|³)?\b)", lambda m: f" {_int_to_vi(m.group(1))} {m.group(2)}", s)
    s = re.sub(r"\b([a-zA-Z])(?:\^2|²)\b", lambda m: f" {_math_vi(m.group(1))} bình phương ", s)
    s = re.sub(r"\b([a-zA-Z])(?:\^3|³)\b", lambda m: f" {_math_vi(m.group(1))} lập phương ", s)
    s = re.sub(r"\b(\d+)\^(\d+)\b", lambda m: f" {_int_to_vi(m.group(1))} mũ {_int_to_vi(m.group(2))} ", s)

    # Units & numbers
    s = re.sub(r"\b([1-9]\d{0,2}(?:,\d{3})+)\b", lambda m: f" {_int_to_vi(m.group(1).replace(',', ''))} ", s)
    s = re.sub(r"\b([1-9]\d{0,2})\.(\d00)\b", lambda m: f" {_int_to_vi(m.group(1) + m.group(2))} ", s)
    s = re.sub(r"\b(\d+)\s*kHz\b", lambda m: f" {_int_to_vi(m.group(1))} ki lô héc ", s, flags=re.IGNORECASE)
    s = re.sub(r"\b(\d+)\s*Hz\b", lambda m: f" {_int_to_vi(m.group(1))} héc ", s, flags=re.IGNORECASE)
    s = re.sub(r"\b(\d+)\s*fps\b", lambda m: f" {_int_to_vi(m.group(1))} ép pi ét ", s, flags=re.IGNORECASE)
    s = re.sub(r"\b(\d+)\s*ms\b", lambda m: f" {_int_to_vi(m.group(1))} mi li giây ", s)
    s = re.sub(r"\b(\d+)\s*(?:GB|GiB|Gi)\b", lambda m: f" {_int_to_vi(m.group(1))} ghi ga bai ", s)

    # Math operators (+, -, *, =, ×)
    s = s.replace("+", " cộng ").replace("×", " nhân ").replace("=", " bằng ")
    s = re.sub(r"(?<=\w)\s*\*\s*(?=\w)", " nhân ", s)
    s = re.sub(r"(?<=\w)\s+-\s+(?=\w)", " trừ ", s)
    s = re.sub(r"\b([a-zA-Z])-(\d+)\b", lambda m: f" {_math_vi(m.group(1))} trừ {_int_to_vi(m.group(2))} ", s)

    s = re.sub(r"\b(\d+)[.,](\d+)\s*%", lambda m: f" {_int_to_vi(m.group(1))} phẩy {_int_to_vi(m.group(2))} phần trăm ", s)
    s = re.sub(r"\b(\d+)\s*%", lambda m: f" {_int_to_vi(m.group(1))} phần trăm ", s)
    s = re.sub(
        r"\b(\d+)[.,](\d+)\b",
        lambda m: f" {_int_to_vi(m.group(1))} phẩy {' '.join(VI_DIGITS[int(c)] for c in m.group(2)) if m.group(2).startswith('0') else _int_to_vi(m.group(2))} ",
        s,
    )
    s = re.sub(r"\b\d+\b", lambda m: f" {_int_to_vi(m.group(0))} ", s)

    for acr, rep in UPPER_ACRONYMS_VI.items():
        s = re.sub(rf"\b{acr}\b", f" {rep} ", s)

    # Standalone 1-letter math variables ("a + b" -> "a cộng bê", "Ax = b" -> "a ích bằng bê")
    def _single_var(m: re.Match) -> str:
        ch = m.group(1)
        start, end = m.span(1)
        after = s[end:]
        before = s[max(0, start - 10) : start]
        if ch.lower() == "o" and re.match(r"^\s+of\b", after, re.IGNORECASE):
            return ch
        if ch.lower() == "n" and (
            re.search(r"\b(?:of|log|the)\s+$", before, re.IGNORECASE)
            or re.match(r"^\s+(?:squared|cubed|log)\b", after, re.IGNORECASE)
        ):
            return ch
        if re.match(r"^[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZAEIOUYôÔơƠ]$", ch):
            return MATH_LETTER_VI.get(ch.lower(), ch)
        return ch

    s = re.sub(r"(?<![A-Za-zÀ-ỹ0-9-])([A-Za-zôÔơƠ])(?![A-Za-zÀ-ỹ0-9-])", _single_var, s)
    s = re.sub(r"\(\s*", ", ", s)
    s = re.sub(r"\s*\)", ", ", s)
    # A comparison is part of the sentence. A bare bracket, as in a tag, is not.
    s = re.sub(r"(?<=[\w)\]%])\s*<\s*(?=[\w(+-])", " nhỏ hơn " if vi else " less than ", s)
    s = re.sub(r"(?<=[\w)\]%])\s*>\s*(?=[\w(+-])", " lớn hơn " if vi else " greater than ", s)
    s = re.sub(r"[*#_~`|\\<>]", " ", s)
    return s


def normalize_bilingual_tts_text(text: str) -> str:
    """
    Normalizes Vietnamese + English code-switching text & math expressions to exact NFC lowercase format
    expected by `hynt/F5-TTS-Vietnamese-ViVoice` (`config_6000h.json`), achieving 0.0% UNK tokens.
    """
    s = unicodedata.normalize("NFC", str(text or ""))
    s = s.translate(CHAR_REPLACEMENTS).replace("…", "...")
    s = _verbalize_bilingual(s)
    s = s.lower()
    s = re.sub(r"\s+([,.;:?!])", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    if s and s[-1] not in ".?!,;":
        s += "."
    return s


def split_bilingual_clauses(text: str, max_words: int = 22) -> list[str]:
    norm = normalize_bilingual_tts_text(text)
    if not norm:
        return []

    raw_sentences = [s.strip() for s in re.split(r"(?<=[.?!;])\s+", norm) if s.strip()]
    merged: list[str] = []
    for sent in raw_sentences:
        if merged and len(merged[-1].split()) < 5:
            merged[-1] = f"{merged[-1]} {sent}"
        else:
            merged.append(sent)

    clauses: list[str] = []
    for sent in merged:
        if len(sent.split()) <= max_words:
            clauses.append(sent if sent[-1] in ".?!,;" else sent + ".")
            continue
        subparts = [p.strip() for p in sent.split(",") if p.strip()]
        buf: list[str] = []
        for part in subparts:
            buf.append(part)
            if sum(len(x.split()) for x in buf) >= 16:
                joined = ", ".join(buf)
                clauses.append(joined if joined[-1] in ".?!,;" else joined + ",")
                buf = []
        if buf:
            tail = ", ".join(buf)
            clauses.append(tail if tail[-1] in ".?!,;" else tail + ".")

    return [c for c in clauses if c.strip()]
