"""Build a SOFA dictionary (``word<TAB>phonemes``) for the words in a text file.

Runs inside the isolated SOFA environment, where ``g2p_en`` is installed. It looks
each word up in CMUdict and falls back to its neural model for out-of-vocabulary
words. Output is lowercase ARPAbet without stress, matching the SynthGT vocabulary.
Words that yield no phonemes are left out so the caller can drop them.
"""

import re
import sys

from g2p_en import G2p

VOCAB = frozenset(
    "aa ae ah ao aw ay b ch d dh eh er ey f g hh ih iy jh k l m n ng ow oy p r s sh t th uh uw v w y z zh".split()
)


def main(words_path: str, dict_path: str) -> None:
    g2p = G2p()
    with open(words_path, encoding="utf-8") as f:
        words = sorted({line.strip() for line in f if line.strip()})

    with open(dict_path, "w", encoding="utf-8") as out:
        for word in words:
            phones = [re.sub(r"\d", "", p).lower() for p in g2p(word)]
            phones = [p for p in phones if p in VOCAB]
            if phones:
                out.write(f"{word}\t{' '.join(phones)}\n")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
