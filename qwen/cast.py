"""Works out who says each quotation in a book, then exits, so no model stays on the GPU.

Reads {"text", "quotes": [[start, end], ...]} as JSON on stdin. Writes {"characters", "speakers"}
to stdout: speakers holds a character id for each quotation, in order, or null when unsure. Runs in
its own environment (see manage.sh setup-cast). `--download` fetches the pinned models.
"""
import collections
import contextlib
import gc
import hashlib
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

# ModernBookNLP looks for its weights here. manage.sh and server.py point HOME at the cast folder.
MODELS = Path(os.environ["HOME"]) / "booknlp_models"
ENTITIES = "entities_google_bert_uncased_L-6_H-768_A-12-v1.0.model"
COREF = "coref_google_bert_uncased_L-12_H-768_A-12-v1.0.model"
BOOKNLP = "http://people.ischool.berkeley.edu/~dbamman/booknlp_models/"
SPEAKERS = "https://huggingface.co/gasmichel/ModernBookNLP/resolve/main/"
# Checked against these after download: BookNLP's own host has no HTTPS.
WEIGHTS = {
    ENTITIES: (BOOKNLP, "c67654ac10b3b49371544ccaf8ed76d224f0d274d23f7f7ea09e74f173ddbe06"),
    COREF: (BOOKNLP, "9b301a05eff4573d34ad2672f310110b716801759470044b07d1979a0dbb50d8"),
    "ModernBERT_T2000.safetensors": (
        SPEAKERS, "a32c85b99e6491f559e0c46c6257b18be0a39a06c15c281389ca0934c229cfb2"
    ),
}
BASES = {
    "answerdotai/ModernBERT-large": ("45bb4654a4d5aaff24dd11d4781fa46d39bf8c13", "model.safetensors"),
    "google/bert_uncased_L-6_H-768_A-12": ("c132ecc85d3d73b460b741cc50aa9ed18446c335", "pytorch_model.bin"),
    "google/bert_uncased_L-12_H-768_A-12": ("cc478efa3482fefe275eb2733363db9713d499ef", "pytorch_model.bin"),
}

# Below this the line is left to the dialogue voice. On three labelled novels it cut lines read in
# another character's voice from 7-15% to 3-10%, for 4-10% fewer lines in the right one.
SURE = 0.7

# The speech service shares this GPU.
MEMORY_GB = float(os.environ.get("CAST_MEMORY_GB", "6"))
# Without this, gaps between the models' leftovers waste about a gigabyte.
os.environ.setdefault("PYTORCH_ALLOC_CONF", "expandable_segments:True")
GENDERS = [["he", "him", "his"], ["she", "her"], ["they", "them", "their"]]


def download():
    from huggingface_hub import constants, snapshot_download

    MODELS.mkdir(parents=True, exist_ok=True)
    for name, (host, expected) in WEIGHTS.items():
        path = MODELS / name
        if not path.exists():
            partial = path.with_suffix(".partial")
            print("Downloading", name, flush=True)
            urllib.request.urlretrieve(host + name, partial)
            with partial.open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != expected:
                    partial.unlink()
                    raise SystemExit(f"{name} is not the expected file. Try again later.")
            partial.rename(path)
    for name, (revision, weights) in BASES.items():
        snapshot_download(name, revision=revision, allow_patterns=["*.json", "*.txt", weights])
        # ModernBookNLP asks for the default branch: make that the pinned revision.
        refs = Path(constants.HF_HUB_CACHE) / ("models--" + name.replace("/", "--")) / "refs"
        refs.mkdir(exist_ok=True)
        (refs / "main").write_text(revision)


def release():
    import torch

    gc.collect()
    torch.cuda.empty_cache()


def token_spans(tokens, quotes):
    """Token ranges covering each quotation; None when it has no tokens."""
    spans, i = [], 0
    for start, end in quotes:
        while i < len(tokens) and tokens[i].endByte <= start:
            i += 1
        j = i
        while j < len(tokens) and tokens[j].startByte < end:
            j += 1
        spans.append((i, j - 1) if j > i else None)
        i = j
    return spans


def attribute(ranges, entities, tokens):
    """The likeliest mention to speak each quotation, and the chance of every mention near it.

    The models are released when this returns.
    """
    import torch
    from booknlp.english.modern_qa import GraphQuotationAttribution

    attribution = GraphQuotationAttribution(batch_size=1)
    # It scores every quotation against every mention nearby: in talkative chapters, too many at once.
    score = attribution.model.proj.forward
    attribution.model.proj.forward = lambda pairs: torch.cat([score(part) for part in pairs.split(8192)])
    chances = [collections.Counter() for _ in ranges]
    seen = collections.Counter()
    whole = attribution.model.forward

    def keep_chances(graph, *rest):
        out = whole(graph, *rest)
        number = lambda ids: [int(name[0].split("_")[1]) for name in ids]
        for i, scores in enumerate(out):
            if not scores.numel():
                continue
            nearby = number(graph.mention_ids[i])
            for quote, row in zip(number(graph.quote_ids[i]), torch.softmax(scores.float(), dim=-1).tolist()):
                seen[quote] += 1
                for mention, chance in zip(nearby, row):
                    if chance > 0.001:
                        chances[quote][mention] += chance
        return out

    attribution.model.forward = keep_chances
    mentions = attribution.tag(ranges, entities, tokens)
    for quote, times in seen.items():  # Long passages overlap, so a quotation can be seen twice.
        for mention in chances[quote]:
            chances[quote][mention] /= times
    return mentions + [None] * (len(ranges) - len(mentions)), chances


def scan(text, quotes):
    import pkg_resources
    import spacy
    import torch
    from booknlp.common.pipelines import SpacyPipeline
    from booknlp.english.entity_tagger import LitBankEntityTagger
    from booknlp.english.gender_inference_model_1 import GenderEM
    from booknlp.english.litbank_coref import LitBankCoref
    from booknlp.english.name_coref import NameCoref

    data = lambda name: pkg_resources.resource_filename("booknlp.english", "data/" + name)
    clock = time.time()

    def lap(label):
        nonlocal clock
        memory = ""
        if torch.cuda.is_available():
            left, peak = (n / 2**30 for n in (torch.cuda.memory_allocated(), torch.cuda.max_memory_allocated()))
            memory = f", GPU peak {peak:.1f} GB, still held {left:.2f} GB"
            torch.cuda.reset_peak_memory_stats()
        print(f"{label}: {time.time() - clock:.1f}s{memory}", file=sys.stderr, flush=True)
        clock = time.time()

    tokens = SpacyPipeline(spacy.load("en_core_web_sm", disable=["ner"])).tag(text)
    lap("words")
    tagger = LitBankEntityTagger(str(MODELS / ENTITIES), data("entity_cat.tagset"))
    entities = sorted(tagger.tag(tokens, doEvent=False, doEntities=True, doSS=False)["entities"])
    del tagger
    release()
    lap("people")

    spans = token_spans(tokens, quotes)
    kept = [i for i, span in enumerate(spans) if span]
    ranges = [spans[i] for i in kept]
    for start, end in ranges:
        for token in tokens[start:end + 1]:
            token.inQuote = True
    mentions, chances = attribute(ranges, entities, tokens)
    release()
    lap("speakers")

    names = NameCoref(data("aliases.txt"))
    quoted = [int(tokens[s].inQuote or tokens[e].inQuote) for s, e, *_ in entities]
    refs = names.cluster_narrator(entities, quoted, tokens)
    refs = names.cluster_identical_propers(entities, refs)
    refs = names.cluster_only_nouns(entities, refs, tokens)
    guess = GenderEM(tokens=tokens, entities=entities, refs=refs, genders=GENDERS,
                     hyperparameterFile=data("gutenberg_prop_gender_terms.txt"))
    genders = guess.tag(entities, tokens, refs)
    coref = LitBankCoref(str(MODELS / COREF), GENDERS)
    who = coref.tag(tokens, entities, list(refs), genders, mentions, ranges)
    genders = guess.update_gender_from_coref(genders, entities, who)
    del coref
    release()
    lap("names")

    called = collections.defaultdict(collections.Counter)
    for (_, _, kind, phrase), person in zip(entities, who):
        called[int(person)][phrase] += {"PROP": 1000, "NOM": 1}.get(kind.split("_")[0], 0)

    def name(person):
        phrase, weight = called[person].most_common(1)[0]
        return phrase if weight else None

    # A person is mentioned many times nearby, so the chances of all their mentions count together.
    likely = []
    for chance in chances:
        people = collections.Counter()
        for mention, value in chance.items():
            people[int(who[mention])] += value
        likely.append(people.most_common(1)[0] if people else (None, 0))

    # The same name twice is the same person, unless one is a she and the other a he.
    same, known = {}, collections.defaultdict(list)
    for person, _ in collections.Counter(person for person, _ in likely if person is not None).most_common():
        gender = (genders.get(person) or {}).get("argmax")
        key = (name(person) or f"#{person}").lower()
        for other, theirs in known[key]:
            if not gender or not theirs or gender == theirs:
                same[person] = other
                break
        else:
            same[person] = person
            known[key].append((person, gender))

    speakers = [None] * len(quotes)
    for i, (person, chance) in zip(kept, likely):
        if chance >= SURE:
            speakers[i] = same[person]
    lines = collections.Counter(person for person in speakers if person is not None)
    return {
        "characters": [{"id": person, "name": name(person), "lines": n} for person, n in lines.most_common()],
        "speakers": speakers,
    }


def main():
    import torch

    if torch.cuda.is_available():
        total = torch.cuda.get_device_properties(0).total_memory
        torch.cuda.set_per_process_memory_fraction(min(1.0, MEMORY_GB * 2**30 / total))
    job = json.load(sys.stdin)
    # The libraries print progress. Keep stdout for the answer.
    with contextlib.redirect_stdout(sys.stderr), torch.no_grad():
        answer = scan(job["text"], job["quotes"])
    json.dump(answer, sys.stdout)


if __name__ == "__main__":
    if sys.argv[1:] == ["--download"]:
        download()
    else:
        main()
