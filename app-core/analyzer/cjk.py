"""CJK (Japanese / Chinese / Korean) tokenization, romanization, and
char-timing reattribution helpers.

The wav2vec2 alignment models sabia uses for ja/zh
(``jonatasgrosman/wav2vec2-large-xlsr-53-{japanese,chinese-zh-cn}``) are
character-level CTC checkpoints whose vocabs hold only kana+kanji / hanzi —
no punctuation, no romaji. ``clean_for_alignment`` mirrors their
training-time ``CHARS_TO_IGNORE`` so the aligner only sees in-vocab chars.
Per-character timing from those aligners is mapped onto fugashi (ja) or
jieba (zh) tokens for display.

Cantonese ("yue") shares written Han characters with Mandarin, so it rides
the same char-level path as ``zh``: jieba tokenization for display and the
Chinese wav2vec2 CTC checkpoint for alignment (WhisperX ships no ``yue``
default). Only its reading differs — Jyutping instead of pinyin.

Korean ("ko") uses ``kresnik/wav2vec2-large-xlsr-korean`` and is *not* in
WhisperX's ``LANGUAGES_WITHOUT_SPACES`` list, so its alignment output is
already per-eojeol (whitespace chunks) and bypasses the char-level
retokenization path entirely; only :func:`reading` is involved for ko.

Reading systems used: pykakasi Hepburn (ja), pypinyin tone-mark pinyin
(zh), ToJyutping Jyutping (yue), Revised Romanization by pronunciation (ko,
:func:`_romanize_korean`). All heavy modules are imported lazily on first use
so non-CJK songs don't pay the fugashi/pykakasi/jieba/ToJyutping startup cost.
"""

import itertools
import re

# Punctuation / symbols / whitespace not present in the wav2vec2 ja/zh
# vocabs. Concatenates the CHARS_TO_IGNORE lists from both model cards plus
# common kaomoji/lyric punctuation we've seen in LRClib payloads.
_NOISE_CHARS = (
    ",?¿.!¡;:\"%~`_+<>=…–—°´«»„“”'’/\\^"
    "。、，、；：！？「」『』【】〝〟〜〽‧～｛｝（）［］〈〉《》"
    "♪♫♬·・…‥─━‐‑‒–—―•※"
)
_NOISE_CHARS_SET = set(_NOISE_CHARS) | {" ", "\t", "\n", "\r", "\u3000"}

# Hiragana-output wav2vec2 CTC model (vocab is ~80 hiragana chars + specials).
# We feed it fugashi-derived hiragana readings, which sidesteps the dense
# kanji vocabulary of the default jonatasgrosman checkpoint and matches the
# acoustic prior of natural Japanese speech much better.
JA_ALIGN_MODEL = "vumichien/wav2vec2-large-xlsr-japanese-hiragana"

# Han-character CTC checkpoint used for zh; also reused for yue since Cantonese
# lyrics are written in the same Han characters and WhisperX has no yue default.
ZH_ALIGN_MODEL = "jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn"

_fugashi_tagger = None
_pykakasi_instance = None
_jieba_inited = False
_pypinyin = None


def is_cjk(lang) -> bool:
    """Languages that go through the char-level alignment + retokenize path."""
    return lang in ("ja", "zh", "yue")


def qwen_kept_len(text: str) -> int:
    """Count characters the Qwen forced aligner keeps when it tokenizes.

    Mirrors transformers' ``_is_kept_char`` for ``Qwen3ASRProcessor`` (letters,
    numbers, apostrophes, CJK; punctuation and whitespace dropped). Used to slice
    Qwen's flat token stream back onto lyric lines by cumulative kept-char count,
    which works uniformly whether a line tokenizes per-character (zh) or per-word
    (ja/ko/latin) since token surfaces concatenate to the line's kept content.
    """
    import unicodedata

    count = 0
    for ch in text:
        if ch == "'":
            count += 1
            continue
        category = unicodedata.category(ch)
        if category.startswith("L") or category.startswith("N"):
            count += 1
    return count


def is_korean(lang) -> bool:
    return lang == "ko"


def is_supported_lang(lang) -> bool:
    """Any language for which we attach a romanized reading per token."""
    return is_cjk(lang) or is_korean(lang)


def _has_hangul(text: str) -> bool:
    for ch in text:
        c = ord(ch)
        if 0xAC00 <= c <= 0xD7AF:
            return True
        if 0x1100 <= c <= 0x11FF:
            return True
        if 0x3130 <= c <= 0x318F:
            return True
    return False


def clean_for_alignment(text: str) -> str:
    """Drop chars outside the wav2vec2 ja/zh model vocabulary."""
    if not text:
        return ""
    return "".join(ch for ch in text if ch not in _NOISE_CHARS_SET)


def _get_fugashi():
    global _fugashi_tagger
    if _fugashi_tagger is None:
        import fugashi
        _fugashi_tagger = fugashi.Tagger()
    return _fugashi_tagger


def _get_pykakasi():
    global _pykakasi_instance
    if _pykakasi_instance is None:
        import pykakasi
        _pykakasi_instance = pykakasi.kakasi()
    return _pykakasi_instance


def _ensure_jieba():
    global _jieba_inited
    if not _jieba_inited:
        import jieba
        jieba.initialize()
        _jieba_inited = True


# Characters whose usual reading in lyrics is not the one pypinyin falls back to,
# most of them traditional ones its phrase list does not cover (看著, 漫長).
_ZH_CHAR_READINGS = {
    "著": "zhe", "長": "cháng", "长": "cháng", "得": "de", "似": "sì", "落": "luò", "乾": "gān", "彈": "tán", "弹": "tán",
    "麽": "me",
}
# The phrases where those characters, and a few others, are read differently.
_ZH_PHRASE_READINGS = {
    "著名": "zhù míng", "著作": "zhù zuò", "顯著": "xiǎn zhù", "睡著": "shuì zháo", "著火": "zháo huǒ",
    "著急": "zháo jí", "著迷": "zháo mí", "著涼": "zháo liáng", "成長": "chéng zhǎng", "長大": "zhǎng dà",
    "生長": "shēng zhǎng", "長出": "zhǎng chū", "長成": "zhǎng chéng", "班長": "bān zhǎng", "隊長": "duì zhǎng",
    "長滿": "zhǎng mǎn", "长满": "zhǎng mǎn", "子彈": "zǐ dàn", "炸彈": "zhà dàn", "似的": "shì de",
    "落下": "luò xià", "飄落": "piāo luò", "乾坤": "qián kūn", "彷彿": "fǎng fú", "甚麽": "shén me",
    "音樂": "yīn yuè", "樂隊": "yuè duì", "樂團": "yuè tuán", "樂器": "yuè qì", "樂曲": "yuè qǔ", "樂章": "yuè zhāng",
    "樂譜": "yuè pǔ", "搖滾樂": "yáo gǔn yuè", "重來": "chóng lái", "重来": "chóng lái",
    "重頭": "chóng tóu", "睡覺": "shuì jiào", "不得": "bù dé", "只得": "zhǐ dé", "難得": "nán dé", "贏得": "yíng dé",
    "睡得著": "shuì de zháo", "睡得着": "shuì de zháo", "睡不著": "shuì bù zháo", "都會": "dōu huì", "都会": "dōu huì",
    "重圓": "chóng yuán", "重溫": "chóng wēn", "重複": "chóng fù", "重覆": "chóng fù", "重圍": "chóng wéi",
    "重遊": "chóng yóu", "重游": "chóng yóu", "還給": "huán gěi", "還原": "huán yuán",
    "獲得": "huò dé", "得到": "dé dào", "得不到": "dé bú dào", "得意": "dé yì", "得失": "dé shī",
}


def _get_pypinyin():
    global _pypinyin
    if _pypinyin is None:
        import pypinyin
        pypinyin.load_single_dict({ord(ch): r for ch, r in _ZH_CHAR_READINGS.items()})
        pypinyin.load_phrases_dict({p: [[s] for s in r.split()] for p, r in _ZH_PHRASE_READINGS.items()})
        _pypinyin = pypinyin
    return _pypinyin


def _get_tojyutping():
    import ToJyutping
    return ToJyutping


def tokenize_japanese(text: str) -> list[str]:
    tagger = _get_fugashi()
    out: list[str] = []
    for t in tagger(text):
        s = getattr(t, "surface", None) or str(t)
        if s:
            out.append(s)
    return out


def _katakana_to_hiragana(text: str) -> str:
    """Lossless katakana→hiragana conversion. Long-mark ー and non-kana chars
    pass through unchanged."""
    out_chars: list[str] = []
    for ch in text:
        c = ord(ch)
        if 0x30A1 <= c <= 0x30F6:
            out_chars.append(chr(c - 0x60))
        else:
            out_chars.append(ch)
    return "".join(out_chars)


def _morpheme_kana(t) -> str:
    """Best-effort UniDic kana reading for a fugashi morpheme (or empty)."""
    feature = getattr(t, "feature", None)
    if feature is None:
        return ""
    for attr in ("kana", "pron", "kanaBase", "pronBase"):
        v = getattr(feature, attr, None)
        if v and v != "*":
            return v
    return ""


def _tag_japanese(text: str):
    """Yield ``(start, morpheme)`` for each fugashi morpheme of ``text``.

    MeCab skips ASCII spaces, which glues the words around them together
    (街 家 -> 街家, with 家 read as the suffix か), so they are tagged as
    full-width spaces. Both are one char, so ``start`` still indexes ``text``;
    it is -1 when a surface can't be located.
    """
    tagged = text.replace(" ", "　")
    pos = 0
    for m in _get_fugashi()(tagged):
        surface = getattr(m, "surface", None) or str(m)
        if not surface:
            continue
        start = tagged.find(surface, pos)
        if start >= 0:
            pos = start + len(surface)
        yield start, m


def japanese_words(text: str) -> list[str]:
    """The words of ``text`` without punctuation; a Latin word stays whole (don't, not don + t)."""
    words: list[str] = []
    end = -1
    for start, m in _tag_japanese(text):
        surface = m.surface
        kept = "".join(ch for ch in surface if qwen_kept_len(ch))
        if start < 0 or not kept:
            continue
        between = text[end:start] if end >= 0 else " "
        if kept.isascii() and words and words[-1].isascii() and between in ("", "'", "’"):
            words[-1] += kept
        else:
            words.append(kept)
        end = start + len(surface)
    return words


def tokenize_japanese_with_reading(text: str, spans=()) -> list[tuple[str, str]]:
    """Return ``[(surface, hiragana_reading), ...]`` per fugashi morpheme.

    The hiragana reading is the chars to feed the slplab hiragana CTC model;
    concatenating it across all tokens yields the alignment-text for the
    whole input. Tokens with no kana representation (ASCII, numerals,
    symbols) get an empty reading and are subsequently treated as punct by
    :func:`attribute_chars_to_tokens` / :func:`merge_punct`. Words listed in
    :data:`_JA_COMPOUND_READINGS` use their fixed reading.

    ``spans`` are user notes from :func:`parse_reading_markup`; kana ones
    replace the reading of the morphemes they cover (romaji ones can't be fed
    to the hiragana aligner and only affect display).
    """
    if not text:
        return []
    kana_spans = [span for span in spans if all(_is_kana(ch) for ch in span[2])]
    frags = _japanese_char_kana(text, kana_spans)
    out: list[tuple[str, str]] = []
    for start, t in _tag_japanese(text):
        surface = getattr(t, "surface", None) or str(t)
        if not surface:
            continue
        if start < 0:
            out.append((surface, ""))
            continue
        surface = text[start:start + len(surface)]
        kana = "".join(frags[start:start + len(surface)])
        if not kana:
            out.append((surface, ""))
            continue
        hira = _katakana_to_hiragana(kana)
        # Keep hiragana + long-mark only; slplab vocab is hiragana-based and
        # anything else (kanji that slipped through, latin, digits) would be
        # a wildcard that destabilises CTC alignment.
        hira_only = "".join(
            ch for ch in hira
            if 0x3040 <= ord(ch) <= 0x309F or ch == "ー"
        )
        out.append((surface, hira_only))
    return out


# Words unidic-lite misreads: it splits them into several morphemes (三日+月 =
# みっか+つき), lacks them (literary 駆ける, tagged as 駆 (かける) + く) or gives
# a reading that is not the one sung (明日 あす, 身体 しんたい). Readings are per
# character so any token split stays correct. Words sung in more than one way
# (理由, 闇夜, 金...) are deliberately absent: the dictionary reading stands.
_JA_COMPOUND_READINGS = {
    "三日月": ("み", "か", "づき"),
    "駆く": ("か", "く"),
    "明日": ("あし", "た"),
    "身体": ("から", "だ"),
    "美しく": ("うつく", "し", "く"),
    "違く": ("ちが", "く"),
    "紅色": ("べに", "いろ"),
    "隙間風": ("すき", "ま", "かぜ"),
    "上目遣い": ("うわ", "め", "づか", "い"),
    "宝物": ("たから", "もの"),
    "前世": ("ぜん", "せ"),
    "常世": ("とこ", "よ"),
    "海月": ("くら", "げ"),
    "一途": ("いち", "ず"),
    "四つ": ("よっ", "つ"),
    "六つ": ("むっ", "つ"),
    "八つ": ("やっ", "つ"),
    "四月": ("し", "がつ"),
    "七月": ("しち", "がつ"),
    "九月": ("く", "がつ"),
    "一歩": ("いっ", "ぽ"),
    "一晩": ("ひと", "ばん"),
    "明後日": ("あ", "さっ", "て"),
    "貴女": ("あな", "た"),
    "見覚え": ("み", "おぼ", "え"),
    "蒼白き": ("あお", "じろ", "き"),
    "吠き": ("な", "き"),
    "照せ": ("てら", "せ"),
    "宇宙": ("う", "ちゅう"),
    **{
        digit + unit: (reading, end)
        for digits, reading in (("1１", "ひと"), ("2２", "ふた"))
        for digit in digits
        for unit, end in (("人", "り"), ("つ", "つ"))
    },
    # Greetings end in the particle は.
    "こんにちは": ("こ", "ん", "に", "ち", "わ"),
    "こんばんは": ("こ", "ん", "ば", "ん", "わ"),
    # お母さん, 父ちゃん...: another reading than 母 and 父 alone.
    **{
        kin + title: (reading, *title)
        for kin, reading in (("母", "かあ"), ("父", "とう"), ("兄", "にい"), ("姉", "ねえ"))
        for title in ("さん", "ちゃん", "さま")
    },
}
# The same for words that are other words' characters too (私立, 宴会): only as a word of their own.
_JA_WORD_READINGS = {"私": "わたし", "宴": "うたげ", "塵": "ちり", "上手": "じょうず", "言う": "いう", "下": "した", "種": "たね", "昨夜": "ゆうべ"}
# unidic-lite always reads 何 as ナン, which only holds before these and before counters (何度, 何億).
_JA_NAN_FOLLOWERS = ("の", "で", "だ", "だっ", "だろ", "です", "でし", "じゃ", "じゃっ", "と", "て", "な", "なん", "なら", "人")
# A reading the lyrics spell out themselves: 舗道(みち).
_JA_FURIGANA_RE = re.compile(r"([\u4e00-\u9fff々]+)[(（]([ぁ-ゖー]+)[)）]")
# Topic/direction particles romanize by pronunciation, not spelling.
_JA_PARTICLE_READINGS = {"は": "わ", "へ": "え"}
_JA_SOKUON = ("っ", "ッ")

# Note typed in the lyrics editor and shown above a word: {彷徨|さまよ},
# {君|kimi}, {行|háng}, {colour|kʌlər}.
_READING_MARKUP_RE = re.compile(r"\{([^{}|]+)\|([^{}|]*)\}")


def parse_reading_markup(line: str) -> tuple[str, list[tuple[int, int, str]]]:
    """Strip ``{base|note}`` markup from a lyric line.

    Returns the plain line (what is displayed and aligned) and
    ``(start, end, note)`` spans indexing into it. In any language the note is
    shown above the word instead of its automatic reading; for Japanese a kana
    note also replaces the kana fed to the aligner. Markup with an empty note
    is just unwrapped.
    """
    plain: list[str] = []
    spans: list[tuple[int, int, str]] = []
    plain_len = 0
    last = 0
    for m in _READING_MARKUP_RE.finditer(line):
        before = line[last:m.start()]
        base, note = m.group(1), m.group(2).strip()
        plain.append(before)
        plain_len += len(before)
        if note:
            spans.append((plain_len, plain_len + len(base), note))
        plain.append(base)
        plain_len += len(base)
        last = m.end()
    plain.append(line[last:])
    return "".join(plain), spans

def _compound_spans(text: str) -> list[tuple[int, int, str]]:
    """Reading spans for :data:`_JA_COMPOUND_READINGS` (per character) and for
    readings written in ``text`` itself."""
    spans = [(m.start(), m.end(), m[2]) for m in _JA_FURIGANA_RE.finditer(text)]
    for word, readings in _JA_COMPOUND_READINGS.items():
        start = text.find(word)
        while start >= 0:
            if not (start and text[start - 1].isdecimal()):  # 2人, but not in 12人
                spans.extend((start + j, start + j + 1, r) for j, r in enumerate(readings))
            start = text.find(word, start + len(word))
    return spans


def _is_kana_reading(reading: str) -> bool:
    return all(_is_kana(ch) for ch in reading)


def _apply_reading_spans(frags: list[str], spans) -> list[str]:
    """Put each span's reading on its first char and blank the rest, so any
    token covering the span's start carries the whole reading."""
    for start, end, rd in spans:
        if start >= len(frags):
            continue
        frags[start] = rd
        for j in range(start + 1, min(end, len(frags))):
            frags[j] = ""
    return frags


def _is_kanji(ch: str) -> bool:
    c = ord(ch)
    return (
        0x4E00 <= c <= 0x9FFF
        or 0x3400 <= c <= 0x4DBF
        or 0xF900 <= c <= 0xFAFF
        or ch == "々"
    )


def _is_kana(ch: str) -> bool:
    return 0x3040 <= ord(ch) <= 0x30FF


def _japanese_char_kana(text: str, spans=()) -> list[str]:
    """Per-character kana for ``text``, using fugashi/UniDic readings so that
    kanji are read in sentence context (彷徨っ=さまよっ, 君=きみ) rather than
    by context-free dictionary default (ほうこう, くん).

    Returns a list parallel to ``text``. Kana/latin/punct chars map to
    themselves; a kanji morpheme's reading goes on its first kanji char (other
    kanji get "") while its kana prefix/okurigana stay on their own chars, so
    any slice of the list lines up with the same slice of ``text`` even when
    display tokens split a morpheme. User ``spans`` (see
    :func:`parse_reading_markup`) are applied last and win.
    """
    frags = list(text)
    tagged = list(_tag_japanese(text))
    morphemes = [m for _, m in tagged]
    for i, (start, m) in enumerate(tagged):
        surface = getattr(m, "surface", None) or str(m)
        if start < 0:
            continue

        if not any(_is_kanji(ch) for ch in surface):
            particle = _JA_PARTICLE_READINGS.get(surface)
            if particle and getattr(m.feature, "pos1", None) == "助詞":
                frags[start] = particle
            continue

        prev = morphemes[i - 1].surface if i > 0 else ""
        if surface == "何":
            kana = "なん" if _reads_nan(morphemes[i + 1:i + 2]) else "なに"
        elif surface == "君" and not (i and morphemes[i - 1].feature.pos2 == "固有名詞"):
            # くん only after a name; the dictionary says so after any noun or verb (今君に).
            kana = "きみ"
        elif surface == "月" and prev.isdecimal():
            kana = "がつ"
        else:
            kana = _JA_WORD_READINGS.get(surface)
        if kana is None and surface == "色" and prev and getattr(m.feature, "pos1", None) == "接尾辞":
            # Colour after a kana word (ハッカ色, オレンジ色) is いろ, not しょく.
            if not any(_is_kanji(ch) for ch in prev):
                kana = "いろ"
        if kana is None:
            kana = _katakana_to_hiragana(_morpheme_kana(m))
        if not kana:
            continue

        # Split the reading across the surface's kanji/kana runs (立ち尽くし
        # = たち|つく|し) so a token boundary inside the morpheme still gets
        # the right share; if the kana runs don't match, the whole reading
        # goes on the first char.
        runs = [
            (r_start, "".join(g))
            for r_start, g in _char_runs(surface, _is_kana)
        ]
        pattern = "".join(
            re.escape(_katakana_to_hiragana(r)) if _is_kana(r[0]) else "(.+?)"
            for _, r in runs
        )
        match = re.fullmatch(pattern, kana)
        for j in range(start, start + len(surface)):
            frags[j] = ""
        if match is None:
            frags[start] = kana
            continue
        groups = iter(match.groups())
        for r_start, r in runs:
            if _is_kana(r[0]):
                for j, ch in enumerate(r):
                    frags[start + r_start + j] = ch
            else:
                frags[start + r_start] = next(groups)
    return _apply_reading_spans(frags, _compound_spans(text) + list(spans))


def _reads_nan(following) -> bool:
    """Whether 何 is なん before the morpheme in ``following`` (empty at the end of the line)."""
    for m in following:
        if m.feature.pos2 == "数詞":
            return m.surface not in ("一", "ひと")
        return m.surface in _JA_NAN_FOLLOWERS or (m.feature.pos3 or "").startswith("助数詞")
    return False


# Pairs the dictionary splits and romaji writes as one word.
_JA_JOINED = {
    *((q, p) for q in ("何", "誰", "いつ", "どこ") for p in ("か", "も")),
    *((q, "でも") for q in ("それ", "これ", "何", "誰", "いつ", "どこ")),
    *((q, "だけ") for q in ("それ", "これ", "あれ")),
    ("じゃ", "ない"), ("じゃ", "なかっ"), ("だ", "けど"), ("だ", "って"), ("だ", "から"),
    ("か", "い"), ("だ", "い"), ("で", "も"),
}


def _japanese_word_starts(text: str, spans=()) -> set[int]:
    """Where a new romaji word starts in ``text``.

    Particles and the copula stand alone (kimi no uta, hito da); what inflects
    the word before it does not (omotteru, shiranai, janai), nor do the pieces
    of a fixed word (nanika, soredemo).
    """
    starts: set[int] = set()
    prev = None
    for start, m in _tag_japanese(text):
        if start < 0:
            prev = None
            continue
        f, before = m.feature, prev.feature if prev else None
        attached = before is not None and (
            (f.pos1 == "接尾辞" and m.surface != "君")
            or before.pos1 == "接頭辞"
            or before.pos2 == "括弧開"
            or (f.pos1 == "補助記号" and f.pos2 != "括弧開")
            or (prev.surface, m.surface) in _JA_JOINED
            or (before.pos1 == "動詞" and f.pos1 == "動詞" and f.pos2 == "非自立可能")
            or m.surface == "ん"
            or (f.pos1 == "助動詞" and f.lemma not in ("だ", "です"))
            or (f.pos2 == "接続助詞" and m.surface in ("て", "で", "ば", "ちゃ"))
            or ((before.pos1 == "名詞" or prev.surface == "何") and (f.pos3 or "").startswith("助数詞") and m.surface != "手")
            or text[start - 1] in _JA_SOKUON
        )
        if not attached:
            starts.add(start)
        prev = m
    whole = [(m.start(), m.end()) for m in _JA_FURIGANA_RE.finditer(text)]
    whole += [(start, end) for start, end, _ in spans]
    whole += [(m.start(), m.end()) for word in _JA_COMPOUND_READINGS for m in re.finditer(word, text)]
    return starts - {at for start, end in whole for at in range(start + 1, end)}


def _char_runs(text: str, pred):
    """Yield ``(offset, chars)`` for maximal runs of ``text`` sharing ``pred``."""
    offset = 0
    for _, group in itertools.groupby(text, key=pred):
        chars = list(group)
        yield offset, chars
        offset += len(chars)


# Katakana for foreign sounds, which pykakasi spells out (ティ tei, デュ deyu).
_FOREIGN_KANA = {
    "ティ": "ti", "テュ": "tyu", "デュ": "dyu", "トゥ": "tu", "ドゥ": "du", "ウィ": "wi", "ウェ": "we",
    "ウォ": "wo", "シェ": "she", "ジェ": "je", "ツァ": "tsa", "ツェ": "tse", "ツォ": "tso", "フュ": "fyu", "イェ": "ye",
}


def _kana_to_romaji(kana: str) -> str:
    for foreign, romaji in _FOREIGN_KANA.items():
        kana = kana.replace(foreign, romaji)
    kana = re.sub(r"[っッ]([a-z])", r"\1\1", kana)
    # pykakasi only doubles the consonant within one script (ギュッと gyutsuto).
    kana = re.sub(r"ッ(?=[ぁ-ん])", "っ", kana)
    chunks = _get_pykakasi().convert(kana)
    return " ".join("".join(c.get("hepburn", "") for c in chunks).split())


def _japanese_readings(words: list[str], line: str | None = None, spans=()) -> list:
    """Hepburn romaji for consecutive display tokens of one line.

    The tokens are analysed within ``line`` (or, without it, joined) so
    fugashi sees the full sentence; each token then gets the romaji of its
    own slice. ``spans`` index into ``line`` and override readings. A token
    ending in a sokuon (彷徨っ|て) gets the next token's doubled consonant
    (samayot|te) instead of pykakasi's standalone "tsu". A token of several
    words (a whole line, when only lines are timed) has them spaced.
    """
    text = line if line is not None else "".join(words)
    try:
        frags = _japanese_char_kana(text, spans)
        for at in _japanese_word_starts(text, spans):
            frags[at] = " " + frags[at]
    except Exception:
        frags = _apply_reading_spans(list(text), spans)

    kanas: list[str] = []
    sokuon: list[bool] = []
    pos = 0
    for w in words:
        at = text.find(w, pos) if w else -1
        if at >= 0:
            k = "".join(frags[at:at + len(w)]).strip()
            pos = at + len(w)
        else:
            # Token text not found in the line (aligner normalised it): read
            # it standalone rather than misattributing a neighbour's slice.
            try:
                k = "".join(_japanese_char_kana(w))
            except Exception:
                k = w
        body = k.rstrip("".join(_NOISE_CHARS_SET))
        tail = k[len(body):]
        if body.endswith(_JA_SOKUON):
            # Geminate only into a directly following token; before punct
            # or at line end (あっ！) the sokuon is just a glottal stop.
            kanas.append(body[:-1] + tail)
            sokuon.append(not tail)
        else:
            kanas.append(k)
            sokuon.append(False)

    out: list = []
    for w, k in zip(words, kanas):
        try:
            r = _kana_to_romaji(k) if clean_for_alignment(w) else ""
        except Exception:
            r = ""
        out.append(r)

    for i in range(len(out)):
        if not sokuon[i] or i + 1 >= len(out):
            continue
        nxt = out[i + 1]
        if nxt[:1].isalpha() and nxt[:1].lower() not in "aeiou":
            out[i] += "t" if nxt.lower().startswith("ch") else nxt[0].lower()
    return [r or None for r in out]


def tokenize_chinese(text: str) -> list[str]:
    _ensure_jieba()
    import jieba
    return [t for t in jieba.lcut(text, cut_all=False) if t]


_KO_ONSETS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_KO_CODAS = " ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(" ")
_KO_VOWELS = "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i".split()
_KO_ONSET_ROMAN = dict(zip(_KO_ONSETS, "g kk n d tt r m b pp s ss  j jj ch k t p h".split(" ")))
# How a coda sounds when it is not carried over: only k, n, t, l, m, p and ng exist there.
_KO_CODA_SOUND = {
    "": "", "ㄴ": "n", "ㄴㅈ": "n", "ㄴㅎ": "n", "ㅁ": "m", "ㄹㅁ": "m", "ㅇ": "ng",
    **dict.fromkeys(("ㄱ", "ㄲ", "ㅋ", "ㄱㅅ", "ㄹㄱ"), "k"),
    **dict.fromkeys(("ㄷ", "ㅅ", "ㅆ", "ㅈ", "ㅊ", "ㅌ", "ㅎ"), "t"),
    **dict.fromkeys(("ㅂ", "ㅍ", "ㅂㅅ", "ㄹㅍ"), "p"),
    **dict.fromkeys(("ㄹ", "ㄹㅂ", "ㄹㅅ", "ㄹㅌ", "ㄹㅎ"), "l"),
}
_KO_NASAL = {"k": "ng", "t": "n", "p": "m"}
_KO_ASPIRATED = {"ㄱ": "ㅋ", "ㄷ": "ㅌ", "ㅈ": "ㅊ"}
# Words that gain a sound no rule tells (꽃 + 잎 = 꼰닙).
_KO_WORDS = {"꽃잎": "꼰닙", "나뭇잎": "나문닙"}


def _join_korean(coda: str, onset: str, vowel: str) -> tuple[str, str]:
    """What a syllable's coda and the next one's onset sound like together:
    the coda in roman letters and the onset as a jamo."""
    if onset == "ㅇ" and coda not in ("", "ㅇ"):
        # The coda moves to the empty onset (사랑은 sarangeun, 없어 eopseo); ㅎ is lost (좋아 joa).
        kept, moved = coda[:-1], coda[-1]
        if moved == "ㅎ":
            kept, moved = "", kept or "ㅇ"
        elif vowel in ("i", "yeo"):
            moved = {"ㄷ": "ㅈ", "ㅌ": "ㅊ"}.get(moved, moved)  # 같이 gachi, 굳이 guji
        return _KO_CODA_SOUND[kept], moved
    if coda.endswith("ㅎ") and onset in _KO_ASPIRATED:
        return _KO_CODA_SOUND[coda[:-1]], _KO_ASPIRATED[onset]  # 좋다 jota, 많고 manko
    if coda == "ㅎ" and onset in "ㅅㄴ":
        return ("n" if onset == "ㄴ" else ""), onset  # 좋네 jonne, 좋습니다 joseumnida
    if onset == "ㅎ" and coda.endswith("ㅈ"):
        return _KO_CODA_SOUND[coda[:-1]], "ㅊ"  # 앉혀 anchyeo
    if onset == "ㅎ" and coda == "ㄷ" and vowel in ("i", "yeo"):
        return "", "ㅊ"  # 닫혀 dachyeo
    if coda == "ㄹㄱ" and onset == "ㄱ":
        return "l", onset  # 밝게 balge
    sound = _KO_CODA_SOUND[coda]
    if onset in "ㄴㅁㄹ":
        sound = _KO_NASAL.get(sound, sound)  # 합니다 hamnida, 있는 inneun
    if onset == "ㄹ" and sound in ("m", "ng") or onset == "ㄹ" and coda and sound == "n" and coda[0] != "ㄴ":
        return sound, "ㄴ"  # 음료 eumnyo, 독립 dongnip
    if sound == "n" and onset == "ㄹ" or sound == "l" and onset == "ㄴ":
        return "l", "ㄹ"  # 신라 silla, 설날 seollal
    return sound, onset


def _romanize_korean(text: str) -> str:
    """Revised Romanization of ``text`` as it is pronounced, sounds changing across
    the syllables of a word but not across spaces. Other characters stay as they are."""
    for word, sound in _KO_WORDS.items():
        text = text.replace(word, sound)
    out: list[str] = []
    coda = ""  # still unwritten: it depends on what follows
    for ch in text:
        index = ord(ch) - 0xAC00
        if not 0 <= index < 11172:
            out += [_KO_CODA_SOUND[coda], ch]
            coda = ""
            continue
        onset, vowel = _KO_ONSETS[index // 588], _KO_VOWELS[index % 588 // 28]
        sound, onset = _join_korean(coda, onset, vowel)
        out += [sound, "l" if onset == "ㄹ" and sound == "l" else _KO_ONSET_ROMAN[onset], vowel]
        coda = _KO_CODAS[index % 28]
    return "".join(out) + _KO_CODA_SOUND[coda]


def tokenize_korean(text: str) -> list[str]:
    return text.split()


def tokenize(text: str, lang: str) -> list[str]:
    """Word/morpheme tokenization. Token concatenation equals ``text`` for
    ja/zh; for ko it returns whitespace-separated eojeol (concatenation
    equals ``text`` only after collapsing inter-word spaces)."""
    if not text:
        return []
    if lang == "ja":
        return tokenize_japanese(text)
    if lang in ("zh", "yue"):
        return tokenize_chinese(text)
    if lang == "ko":
        return tokenize_korean(text)
    return [text]


def tokenize_for_alignment(text: str, lang: str, spans=()) -> list[tuple[str, str]]:
    """Per-token ``(display_surface, alignment_chars)`` pairs.

    Concatenating the second element of every pair yields the full string
    fed to the wav2vec2 aligner. The first element is what we want to show
    on screen and what :func:`reading` consumes for romanization.

    For ``ja`` the alignment chars are the hiragana reading of the morpheme
    (matches the slplab hiragana CTC vocab). For ``zh`` they are the token
    with ja/zh-vocab punctuation stripped (matches the kanji/hanzi CTC
    vocab). For other languages we fall back to a single (text, cleaned)
    pair so callers stay uniform.
    """
    if not text:
        return []
    if lang == "ja":
        return tokenize_japanese_with_reading(text, spans)
    if lang in ("zh", "yue"):
        return [(t, clean_for_alignment(t)) for t in tokenize_chinese(text)]
    return [(text, clean_for_alignment(text))]


def to_alignment_text(text: str, lang: str) -> str:
    """Concatenate :func:`tokenize_for_alignment` outputs into a single
    string suitable for the wav2vec2 aligner. For ``ja`` this is the all-
    hiragana version of ``text``; for ``zh`` it strips out-of-vocab punct."""
    if lang == "ja":
        return "".join(r for _, r in tokenize_japanese_with_reading(text))
    return clean_for_alignment(text)


def align_model_for(lang: str):
    """Override wav2vec2 align model for languages where the WhisperX
    default is poorly suited. Returns ``None`` to mean 'use default'."""
    if lang == "ja":
        return JA_ALIGN_MODEL
    if lang == "yue":
        return ZH_ALIGN_MODEL
    return None


def align_lang_code(lang: str) -> str:
    """WhisperX ``language_code`` for the wav2vec2 aligner.

    Cantonese reuses the Chinese code so WhisperX applies its no-space
    (per-character) word grouping and Han-character alignment path — the same
    treatment ``zh`` gets. WhisperX only uses this code to pick the word-split
    behaviour and (when no ``model_name`` is given) the default model, so the
    app keeps tracking ``yue`` separately for jieba tokenization and Jyutping
    readings."""
    return "zh" if lang == "yue" else lang


def reading(text: str, lang: str):
    """Romanized reading: pykakasi Hepburn (ja), tone-mark pinyin (zh),
    Jyutping (yue), Revised Romanization (ko)."""
    if not text:
        return None
    if not clean_for_alignment(text):
        return None
    if lang == "yue":
        try:
            pairs = _get_tojyutping().get_jyutping_list(text)
            # Drop Jyutping tone digits — bare numbers read poorly as karaoke
            # syllables (e.g. "hoi2 fut3" -> "hoi fut").
            parts = ["".join(ch for ch in jp if not ch.isdigit()) for _, jp in pairs if jp]
            r = " ".join(p for p in parts if p).strip()
            return r or None
        except Exception:
            return None
    if lang == "ja":
        return _japanese_readings([text])[0]
    if lang == "zh":
        try:
            pypinyin = _get_pypinyin()
            chunks = pypinyin.pinyin(text, style=pypinyin.Style.TONE, heteronym=False, errors="ignore")
            parts = [c[0] for c in chunks if c and c[0]]
            r = " ".join(parts).strip()
            return r or None
        except Exception:
            return None
    if lang == "ko":
        if not _has_hangul(text):
            return None
        return _romanize_korean(text).strip() or None
    return None


def attribute_chars_to_tokens(
    tokens: list[str],
    chars_with_ts: list[dict],
    fallback_start=None,
    fallback_end=None,
    cleaned_lengths: list[int] | None = None,
) -> list[dict]:
    """Map per-character timestamps onto tokens.

    ``chars_with_ts`` is the WhisperX char-level alignment output for the
    text obtained by ``clean_for_alignment("".join(tokens))`` — or, when
    ``cleaned_lengths`` is supplied, by some caller-provided transformation
    (e.g. fugashi's hiragana reading per morpheme) whose per-token char
    counts are passed explicitly. Each token's timing window is taken from
    the first/last char it contains; tokens with zero alignment-chars are
    emitted with ``_punct: True`` and no timestamps so the caller can fold
    them into a neighbour via :func:`merge_punct`.
    """
    if cleaned_lengths is None:
        cleaned_lengths = [len(clean_for_alignment(t)) for t in tokens]
    expected = sum(cleaned_lengths)
    actual = len(chars_with_ts)

    if expected != actual:
        ts_starts = [c.get("start") for c in chars_with_ts if c.get("start") is not None]
        ts_ends = [c.get("end") for c in chars_with_ts if c.get("end") is not None]
        seg_start = ts_starts[0] if ts_starts else fallback_start
        seg_end = ts_ends[-1] if ts_ends else fallback_end
        if seg_start is None:
            seg_start = 0.0
        if seg_end is None or seg_end <= seg_start:
            seg_end = seg_start + 0.1
        timed_tokens = max(1, sum(1 for length in cleaned_lengths if length > 0))
        step = (seg_end - seg_start) / timed_tokens
        out: list[dict] = []
        idx = 0
        for tok, length in zip(tokens, cleaned_lengths):
            if length == 0:
                out.append({"word": tok, "_punct": True})
                continue
            s = seg_start + idx * step
            e = seg_start + (idx + 1) * step
            out.append({"word": tok, "start": s, "end": e, "estimated": True})
            idx += 1
        return out

    out: list[dict] = []
    cursor = 0
    for tok, length in zip(tokens, cleaned_lengths):
        if length == 0:
            out.append({"word": tok, "_punct": True})
            continue
        slice_chars = chars_with_ts[cursor:cursor + length]
        cursor += length
        ts_starts = [c.get("start") for c in slice_chars if c.get("start") is not None]
        ts_ends = [c.get("end") for c in slice_chars if c.get("end") is not None]
        scores = [c.get("score") for c in slice_chars if c.get("score") is not None]

        entry: dict = {"word": tok}
        if ts_starts and ts_ends:
            entry["start"] = ts_starts[0]
            entry["end"] = ts_ends[-1]
            if scores:
                entry["score"] = sum(scores) / len(scores)
        else:
            entry["estimated"] = True
        out.append(entry)
    return out


def merge_punct(entries: list[dict]) -> list[dict]:
    """Fold punctuation-only tokens into the adjacent timed token's text.

    Glues trailing punctuation onto the previous word, leading punctuation
    onto the following word. The displayable on-screen ``word`` keeps the
    original punctuation; timing/reading stay with the timed token.
    """
    out: list[dict] = []
    pending_prefix: list[str] = []
    for e in entries:
        if e.get("_punct"):
            if out:
                out[-1]["word"] = out[-1]["word"] + e["word"]
            else:
                pending_prefix.append(e["word"])
            continue
        cleaned = {k: v for k, v in e.items() if k != "_punct"}
        if pending_prefix:
            cleaned["word"] = "".join(pending_prefix) + cleaned["word"]
            pending_prefix = []
        out.append(cleaned)
    if pending_prefix and out:
        out[-1]["word"] = out[-1]["word"] + "".join(pending_prefix)
    return out


def attach_reading(entries: list[dict], lang: str, line: str | None = None, spans=()) -> None:
    """Attach a ``reading`` field to each entry that has displayable text.

    Japanese entries are read together (within ``line`` when given) so each
    token's kanji reading comes from its sentence context (see
    :func:`_japanese_readings`), and so does Chinese pinyin. Other supported
    languages get a per-token reading. In every language, ``spans`` from :func:`parse_reading_markup`
    (indexing into ``line``) put the user's note above the words they cover."""
    words = [e for e in entries if "word" in e]
    if lang == "ja":
        for e, r in zip(words, _japanese_readings([e["word"] for e in words], line, spans)):
            if r:
                e["reading"] = r
        return
    if is_supported_lang(lang):
        by_char = _line_pinyin(line) if lang == "zh" and line else None
        pos = 0
        for e in words:
            at = line.find(e["word"], pos) if by_char and line else -1
            if by_char and at >= 0:
                pos = at + len(e["word"])
                r = " ".join(p for p in by_char[at:pos] if p)
            else:
                r = reading(e["word"], lang)
            if r:
                e["reading"] = r
    if spans and line is not None:
        _apply_notes(words, line, spans, lang)


def _line_pinyin(line: str) -> list[str] | None:
    """Pinyin of each character of ``line`` ("" where there is none), read by phrase
    so characters with several readings get the right one (音乐 yīn yuè, 快乐 kuài lè)."""
    pypinyin = _get_pypinyin()
    chunks = pypinyin.pinyin(line, style=pypinyin.Style.TONE, errors=lambda run: [[""]] * len(run))
    if len(chunks) != len(line):
        return None
    out = [c[0] for c in chunks]
    if "都" in line or "地" in line:
        pos, before = 0, ""
        for token in tokenize_chinese(line):
            end = pos + len(token)
            after = line[end:end + 1].strip()
            if token == "都":
                out[pos] = "dōu"  # dū is only part of a word: 都市, 首都
            elif token.endswith("地"):
                # After an adverb 地 is the particle de (慢慢地走), not the ground (dì).
                adverb = token[:-1] or before
                doubled = len(adverb) > 1 and adverb[-1] == adverb[-2]
                if doubled or (token == "地" and len(adverb) > 1 and after and after not in "老久"):
                    out[end - 1] = "de"
            pos, before = end, token.strip()
    return out


def _apply_notes(words: list[dict], line: str, spans, lang: str) -> None:
    """Show ``{base|note}`` notes above the words they cover.

    A note replaces the automatic reading of the characters it covers and is
    shown once, on the word where it starts; the rest of a partly covered word
    keeps its own reading (``{行|háng}走`` inside the token 行走 -> "háng zǒu").
    """
    pos = 0
    for e in words:
        at = line.find(e["word"], pos) if e["word"] else -1
        if at < 0:
            continue
        word_start, word_end = at, at + len(e["word"])
        pos = word_end
        hits = sorted(span for span in spans if span[0] < word_end and word_start < span[1])
        if not hits:
            continue
        parts: list[str] = []
        cursor = word_start
        for start, end, note in hits:
            if start > cursor:
                parts.append(_default_reading(line[cursor:start], lang))
            if start >= word_start:
                parts.append(note)
            cursor = max(cursor, end)
        if cursor < word_end:
            parts.append(_default_reading(line[cursor:word_end], lang))
        text = " ".join(part for part in parts if part)
        if text:
            e["reading"] = text
        else:
            e.pop("reading", None)


def _default_reading(text: str, lang: str) -> str:
    return (reading(text, lang) or "") if is_supported_lang(lang) else ""
