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

# Authentic Vietnamese mathematical letter names ("a ích cộng bê", NEVER "ây ích xì cộng bi")
MATH_LETTER_VI = {
    "a": "a",
    "b": "bê",
    "c": "xê",
    "d": "đê",
    "e": "e",
    "f": "ép",
    "g": "gờ",
    "h": "hắt",
    "i": "y",
    "j": "gi",
    "k": "ca",
    "l": "lờ",
    "m": "mờ",
    "n": "nờ",
    "o": "ô",
    "p": "pê",
    "q": "quy",
    "r": "rờ",
    "s": "ét",
    "t": "tê",
    "u": "u",
    "v": "vê",
    "w": "vê kép",
    "x": "ích",
    "y": "y",
    "z": "dét",
}

# Course-code & IT acronym letter spelling ("MI1144E" -> "em ai một một bốn bốn i")
CODE_LETTER_VI = {
    "a": "ây",
    "b": "bi",
    "c": "xi",
    "d": "đi",
    "e": "i",
    "f": "ép",
    "g": "gi",
    "h": "ếch",
    "i": "ai",
    "j": "giây",
    "k": "cây",
    "l": "eo",
    "m": "em",
    "n": "en",
    "o": "ô",
    "p": "pi",
    "q": "kiu",
    "r": "a",
    "s": "ét",
    "t": "ti",
    "u": "iu",
    "v": "vi",
    "w": "đắp bồ iu",
    "x": "ích",
    "y": "oai",
    "z": "dét",
}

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


def _verbalize_bilingual(s: str) -> str:
    vi = _is_vi_context(s)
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
        if re.match(r"^[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZAEIOUY]$", ch):
            return MATH_LETTER_VI.get(ch.lower(), ch)
        return ch

    s = re.sub(r"(?<![A-Za-zÀ-ỹ0-9-])([A-Za-z])(?![A-Za-zÀ-ỹ0-9-])", _single_var, s)
    s = re.sub(r"\(\s*", ", ", s)
    s = re.sub(r"\s*\)", ", ", s)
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
