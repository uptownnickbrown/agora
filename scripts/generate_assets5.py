#!/usr/bin/env python3
"""AGORA 2 art: scenes, merchant avatars, townsfolk, shop dressing, rank
badges, crates and seals, more Pip, fish and juice sprites.

Everything this script ships lives in NEW places only (it never rewrites an
older asset): assets/scenes, avatars, folk, shopkit, rank, fish, fx, plus new
files in pip/ and ui/. The manifest with sizes and suggested uses is
in docs/design/ASSETS.md.

Technique: paint a SHEET of related subjects on one flat chroma backdrop, then
cut it into sprites. A sheet keeps line weight, scale and palette identical
across a family, and costs one model call instead of eight.

    backend/.venv/bin/python scripts/generate_assets5.py list
    backend/.venv/bin/python scripts/generate_assets5.py gen  [filter ...] [--force]
    backend/.venv/bin/python scripts/generate_assets5.py cut  [filter ...]
    backend/.venv/bin/python scripts/generate_assets5.py all  [filter ...]
    backend/.venv/bin/python scripts/generate_assets5.py kit      # rewrite shopkit/kit.json

`gen` calls the model only for jobs whose raw (scripts/raw/a5_<job>.png) is
missing; `--force` rerolls and moves the old raw to scripts/raw/_a5_rejected/.
`cut` is free: it re-cuts raws into frontend/public/assets. Filters are
substring matches on job names; jobs run in the order the filters are given.
`--workers=N` sets parallel calls; `--patient` waits out a spend throttle (one
attempt every 75 s per worker, for up to an hour) instead of failing the job. The model has no seed, so a reroll is a new
painting: look at every result before shipping it.
"""

from __future__ import annotations

import concurrent.futures as cf
import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).parent))
import assetlib  # noqa: E402
from assetlib import CHROMA, OUT_DIR, RAW_DIR, STYLE, key_out_background  # noqa: E402

REF_DIR = RAW_DIR / "a5_refs"
REJECT_DIR = RAW_DIR / "_a5_rejected"
MAGENTA = (255, 0, 255)


def raw_path(job: str) -> Path:
    return RAW_DIR / f"a5_{job}.png"


# ---------------------------------------------------------------------------
# Reference images. Built from SHIPPED assets (not from raws) wherever
# possible, so the chain survives a wiped scripts/raw/.
# ---------------------------------------------------------------------------

def _flatten(src: Path, dst: Path, bg=MAGENTA, max_side=1024) -> Path:
    im = Image.open(src).convert("RGBA")
    im.thumbnail((max_side, max_side), Image.LANCZOS)
    canvas = Image.new("RGBA", im.size, bg + (255,))
    canvas.alpha_composite(im)
    dst.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(dst)
    return dst


def _lineup(slots: list[str], dst: Path, cell=420, cols=4, bg=MAGENTA) -> Path:
    """Paste shipped sprites into a tidy grid on the chroma colour: the house
    style sample we hand the model for every character or object sheet."""
    rows = (len(slots) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cell, rows * cell), bg + (255,))
    for i, slot in enumerate(slots):
        im = Image.open(_asset(slot)).convert("RGBA")
        im.thumbnail((cell - 40, cell - 40), Image.LANCZOS)
        x = (i % cols) * cell + (cell - im.width) // 2
        y = (i // cols) * cell + (cell - im.height) // 2
        sheet.alpha_composite(im, (x, y))
    dst.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(dst)
    return dst


def _asset(slot: str) -> Path:
    for ext in (".webp", ".png"):
        p = OUT_DIR / f"{slot}{ext}"
        if p.exists():
            return p
    raise FileNotFoundError(f"reference asset missing: {slot} (cut its job first)")


def ref_town() -> Path:
    """The v2 town map: the world every scene must belong to."""
    dst = REF_DIR / "town.png"
    for cand in (OUT_DIR / "town" / "day.webp", OUT_DIR / "brand" / "agora_hero.png"):
        if cand.exists():
            im = Image.open(cand).convert("RGB")
            im.thumbnail((1280, 1280), Image.LANCZOS)
            dst.parent.mkdir(parents=True, exist_ok=True)
            im.save(dst)
            return dst
    raise FileNotFoundError("no town reference (assets/town/day.webp)")


def ref_folk() -> Path:
    return _lineup(["folk/tourist", "folk/docker", "folk/thrifty", "folk/apprentice",
                    "folk/merchant", "folk/farmer", "folk/child", "folk/minstrel"],
                   REF_DIR / "folk.png")


def ref_classmates() -> Path:
    return _lineup(["avatars/a01_full", "avatars/a02_full", "avatars/a03_full",
                    "avatars/a04_full", "avatars/a05_full", "avatars/a06_full"],
                   REF_DIR / "classmates.png", cols=3)


def ref_decor() -> Path:
    return _lineup(["shopkit/cat", "shopkit/lantern", "shopkit/window_box",
                    "ui/bell", "shopkit/cart", "shopkit/basket"],
                   REF_DIR / "decor.png", cols=3)


def ref_pip() -> Path:
    return _flatten(OUT_DIR / "pip" / "pip_idle.png", REF_DIR / "pip_idle.png")


def ref_trophies() -> Path:
    return _lineup(["trophies/smug_trout", "trophies/old_whiskerjaw", "goods/fish"],
                   REF_DIR / "trophies.png", cols=3)


def ref_caravan() -> Path:
    """The five haggling visitors as they exist in v1 (three drawing styles):
    character reference only; the style comes from ref_folk."""
    return _lineup(["npc/caravan_mirela", "npc/caravan_tam", "npc/caravan_sable",
                    "npc/caravan_vex", "npc/caravan_alms"],
                   REF_DIR / "caravan.png", cols=5, cell=300, bg=(246, 239, 221))


def ref_raw(job: str):
    def build() -> Path:
        src = raw_path(job)
        dst = REF_DIR / f"raw_{job}.png"
        im = Image.open(src).convert("RGB")
        im.thumbnail((1280, 1280), Image.LANCZOS)
        dst.parent.mkdir(parents=True, exist_ok=True)
        im.save(dst)
        return dst
    return build


# ---------------------------------------------------------------------------
# Prompts
# ---------------------------------------------------------------------------

SCENE = (
    "The attached image is the painted bird's-eye map of the game's town. "
    "Paint a NEW picture set in that same town, matching its hand-inked sepia "
    "line, its transparent watercolor washes on cream paper, its palette and "
    "its architecture (half-timbered and plastered houses, terracotta and "
    "dark green tiled roofs, striped canvas awnings, pale cobbles) exactly. "
    "A storybook scene illustration at eye level, painted edge to edge with "
    "absolutely no frame, no border, no vignette, no rounded corners and no "
    "blank paper margin: the painting runs off all four edges. No text, "
    "letters, numbers or pseudo-writing anywhere: every sign, board, banner, "
    "book and sheet of paper is blank or shows only a simple picture. "
    "Composition rule: the bottom third of the image is a calm, simple, "
    "low-contrast foreground of {ground} with no important objects in it, "
    "because interface panels will cover it. The subject sits in the upper "
    "two thirds, drawn with big, simple, readable shapes that still read "
    "when the picture is shown very small on a phone. Soft warm light. "
    "The scene: "
)

SCENES = {
    "market_lane": ("pale sunlit cobblestones", (
        "a straight, wide cobbled market lane seen from one end, receding "
        "gently toward a little fountain square in the distance. Market stalls "
        "line BOTH sides: three stalls on the left with terracotta-and-cream "
        "striped awnings, three stalls on the right with green-and-cream and "
        "gold-and-cream striped awnings, their wooden counters facing the "
        "lane, with a few crates, baskets and sacks beside them and the "
        "counter tops mostly empty. The middle of the lane is wide, open, "
        "empty pale cobbles (characters will be placed there later). "
        "Half-timbered houses rise behind the stalls, a string of bunting "
        "crosses overhead, pale morning sky. No people and no animals anywhere.")),
    "shop_row": ("pale cobbled street", (
        "a straight-on, flat elevation view, like a stage set with no "
        "perspective convergence, of a neat row of five small narrow "
        "shopfronts standing shoulder to shoulder along a cobbled street. "
        "Each is two storeys with a different plaster colour (cream, sage "
        "green, pale terracotta, butter yellow, soft blue-grey), a door and "
        "an empty display window on the ground floor and a blank hanging "
        "sign; terracotta and dark green tiled roofs with chimneys alternate "
        "against a pale sky with soft clouds. A wide band of pale cobbled "
        "street runs across the whole foreground. No people and no animals.")),
    "shop_counter": ("the plain wooden counter top", (
        "the view from BEHIND the wooden sales counter of a small cosy shop, "
        "as seen by the shopkeeper, looking straight out through a wide open "
        "shopfront onto a sunny cobbled market street. The second attached "
        "image is the approved square version of this view: repaint the same "
        "view wider. A long plain wooden counter top runs across the entire "
        "bottom quarter of the image from the left edge to the right edge; "
        "its top surface is EMPTY and uncluttered. At the far left and far "
        "right edges: sturdy timber posts and narrow shelves holding a few "
        "wicker baskets, flour sacks and crockery jars. Across the top edge: "
        "a heavy timber beam. Through the opening: half-timbered houses with "
        "terracotta roofs across the street, a distant striped market stall, "
        "pale morning sky. The whole centre of the image above the counter "
        "stays open and calm (pale cobbles, soft house fronts and sky) "
        "because a character will be placed there later. No people, no "
        "animals, no awning, no hanging sign, no lantern.")),
    "workshop": ("empty wooden plank floor", (
        "the inside of a cosy timber-framed craft workshop, seen straight-on "
        "like a stage set. Along the back wall from left to right: a brick "
        "bread oven with a glowing fire and a long wooden peel leaning beside "
        "it; a sturdy central workbench with a vise and a mallet, chisels and "
        "saws hung on a pegboard above it; and at the right a wooden floor "
        "loom with a half-woven sage-green cloth and baskets of yarn. Sacks "
        "of flour and a stack of planks at the sides, copper pans, bunches of "
        "dried herbs hanging from the beams, a mullioned window letting in "
        "warm light. A broad, clean, empty plank floor fills the foreground. "
        "No people and no animals.")),
    "fields": ("soft grass and a pale dirt path", (
        "open countryside just outside the town, close and inviting. At the "
        "left a golden wheat field ready for harvest with a few stooks; in "
        "the centre a green pasture with five fluffy sheep behind a "
        "split-rail fence; at the right the edge of a woodlot with oaks, a "
        "chopping stump with an axe in it and a neat stack of logs. A small "
        "timber barn with a smoking chimney and the town roofs sit on the "
        "horizon under a big pale sky with soft clouds. The foreground is a "
        "calm band of soft grass and a pale dirt path. No people.")),
    "docks_water": ("open, calm green-blue water", (
        "the town harbour seen from the shore at eye level. At the far LEFT "
        "edge a weathered wooden pier juts out from the left side of the "
        "image, with mooring posts, coiled rope, a lantern post, two crates "
        "and one small rowboat tied alongside, a gull on a post. The entire "
        "centre and right of the image and all of the lower half is a wide, "
        "open expanse of calm green-blue harbour water with gentle hand-inked "
        "ripples and soft reflections and NOTHING in it: no boats, no buoys, "
        "no rocks and no birds in the middle. Far away along the horizon: a "
        "low headland with tiny town roofs and a small lighthouse, and a pale "
        "morning sky with soft clouds across the top quarter. No people.")),
    "auction_ring": ("the empty sandy floor of the pit and one plain stone step", (
        "the town's open-air auction ring: a round, sunken stone pit with "
        "broad curved stone steps for seats, seen from the near rim looking "
        "across it. On the far side stands a tall wooden post with a big "
        "polished brass bell hanging from an iron arm, beside a small wooden "
        "auctioneer's lectern. A cheerful crowd of townsfolk in simple period "
        "clothes sits and stands on the curved steps at the left, the right "
        "and along the back, chatting, pointing and holding up coin purses, "
        "with simple friendly faces. The round sandy floor in the centre and "
        "the bottom of the image is empty and calm. Town roofs and the stone "
        "gate behind, pale sky.")),
    "roost": ("a round woven rug on a plain plank floor", (
        "the inside of a cosy round stone tower study, the home of a "
        "scholarly pigeon professor. Curved walls lined with crooked "
        "bookshelves full of books with plain spines; a sturdy writing desk "
        "at the right with an inkwell, a quill, a small brass balance scale, "
        "rolled scrolls and an oil lamp; a worn green armchair; a tall arched "
        "window at the left showing town roofs and sky; wooden perches and "
        "nesting boxes up among the roof beams with five ordinary blue-grey "
        "pigeons roosting, and one more fluttering in at the window; a ladder "
        "against the shelves. Warm, golden, studious. No people; the pigeons "
        "are ordinary birds without clothes.")),
    "crier_press": ("a plain plank floor", (
        "the inside of a tiny one-room town newspaper print shop, seen "
        "straight-on. In the centre a wooden hand-pulled printing press with "
        "a big screw and lever. At the left, blank cream sheets of paper "
        "pegged on strings to dry like laundry, a side table with ink pots, "
        "rollers and trays of tiny metal blocks. At the right, mounted on a "
        "stand by the open half-door to the street, an enormous gleaming "
        "brass crier's horn shaped like a gramophone horn, pointing out "
        "toward the town. Tied bundles of blank paper stacked by the wall, a "
        "lantern, a pigeon asleep on a beam. All paper is blank. No people.")),
    "guild_hall": ("an empty polished stone floor", (
        "the grand interior of the merchants' Guild Hall, seen straight down "
        "the centre of the hall in symmetrical one-point perspective: two "
        "rows of tall white stone columns, a high timbered ceiling, tall "
        "arched windows throwing soft shafts of light, and at the far end a "
        "long polished council table and a carved high-backed chair on a low "
        "dais beneath a big round window. Six long cloth banners hang from "
        "the columns, three on the left and three on the right, each one a "
        "different single colour: mustard gold, slate blue, cream white, "
        "terracotta orange, forest green and rose red. Each banner carries "
        "one simple painted emblem and no writing: a lantern, an anchor, a "
        "feather quill, a bellows, a compass rose, a closed book. A wide, "
        "empty, polished stone floor fills the foreground. No people.")),
    "tavern": ("a plain plank floor", (
        "the warm interior of a half-timbered tavern in the evening: a big "
        "stone fireplace with a crackling fire at the left, round wooden "
        "tables with stools and benches, a pewter tankard and a candle on "
        "each, a bar counter with barrels at the right, lanterns hanging from "
        "heavy beams. On the back wall in the centre, clearly lit, hangs a "
        "large framed wooden puzzle board: a four-by-four grid of sixteen "
        "plain blank square wooden tiles in four muted colours. A sleepy dog "
        "lies by the fire. A calm, empty plank floor fills the foreground. "
        "No people.")),
    "caravan_camp": ("pale trodden grass and a dirt road", (
        "a travelling merchants' caravan camp pitched on the grass just "
        "outside the town's stone gate. A large colourful striped trader's "
        "tent with its front flaps tied open stands left of centre with a "
        "patterned rug spread in front of it; beside it a stack of wooden "
        "crates, bales, clay jars and brass lamps; at the right a loaded "
        "camel with a thoroughly unimpressed expression kneels and rests; a "
        "small campfire with a kettle; strings of pennants. The stone town "
        "gate and wall stand behind at the right with town roofs beyond, "
        "pale sky. The foreground is a calm band of pale trodden grass and "
        "dirt road. No people.")),
}

DAWN = (
    "sunrise over the rooftops of the town, seen from a high window: layers "
    "of terracotta and dark green tiled roofs and chimneys with thin threads "
    "of smoke, the tall crooked stone tower with its wooden dovecote at the "
    "right, the columned Guild Hall on its hill in the distance, the harbour "
    "glinting beyond. A big soft golden sun is just rising above the horizon "
    "in the middle of the picture, and a glowing peach, gold and pale blue "
    "sky fills the top half, with a few pigeons flying across. The bottom "
    "third is nearer rooftops in soft blue-grey morning shade with little "
    "detail. Tall portrait composition. No people."
)

FIGURES = (
    "A character lineup sprite sheet: {n} different {who} arranged in a tidy "
    "grid of {cols} columns and {rows} rows, evenly spaced with generous "
    "gaps, none touching or overlapping each other. Each is drawn at the "
    "same scale as a waist-up figure (head, shoulders, torso and hands "
    "visible), facing the viewer, as if stepping up to a shop counter, the "
    "bottom of each figure ending in a soft loose edge. {ref} Match the "
    "drawing style of those finished characters exactly: the same warm sepia "
    "ink outline weight, the same flat watercolor washes, the same simple "
    "friendly faces and rosy cheeks, the same proportions and scale. Do not "
    "copy the reference characters themselves; draw these new ones: "
)
REF_FOLK = "The attached image shows finished characters from this same game."

# Kept verbatim from the Shop Rush prototype that painted the first eight.
FOLK_A = (
    "A character lineup sprite sheet: EIGHT different townsfolk arranged in a tidy grid of 4 columns and 2 rows, "
    "evenly spaced with generous gaps, none touching or overlapping each other. Each is drawn at the same scale as a "
    "waist-up figure (head, shoulders, torso and hands visible), facing the viewer, as if stepping up to a shop counter. "
    "Top row, left to right: "
    "(1) a cheerful festival tourist woman in a wide straw sunhat trimmed with ribbons and flowers, rosy cheeks, holding a paper fan; "
    "(2) a burly dockworker man in a flat cap with rolled sleeves and a neckerchief, big friendly grin; "
    "(3) a thrifty elderly man with small spectacles, squinting skeptically, clutching a tiny coin pouch to his chest; "
    "(4) a young apprentice woman with braids, a leather satchel and ink-stained fingers, bright curious eyes. "
    "Bottom row, left to right: "
    "(5) a wealthy merchant gentleman in a green velvet cap with a feather and a gold chain, pleased smile; "
    "(6) a sun-browned farmer woman in a straw hat with a wicker basket on her arm; "
    "(7) a small freckled child on tiptoe proudly holding up a few coins in both hands; "
    "(8) a travelling minstrel with a lute slung on his back and a pointed green hat with a feather. "
    "A mix of skin tones and ages. Match the drawing style of the reference images exactly. "
)

FOLK_B = FIGURES.format(n="EIGHT", who="townsfolk", cols=4, rows=2, ref=REF_FOLK) + (
    "Top row, left to right: "
    "(1) a plump jolly baker woman with flour on her cheeks, a white cap and apron, hugging a long loaf and a rolling pin; "
    "(2) a tall thin weaver man with a tape measure round his neck and skeins of sage and gold yarn over one arm, fussy expression, dark brown skin; "
    "(3) a soot-smudged miner with a leather cap, a pickaxe over his shoulder and a big tired grin; "
    "(4) a tiny old herbalist woman in a moss-green shawl with bundles of herbs tucked in her belt and a sprig in her hand, knowing smile, tan skin. "
    "Bottom row, left to right: "
    "(5) a haughty nobleman with a white ruff, a dark green doublet, a pointed beard and a lace handkerchief held to his nose; "
    "(6) a tall gaunt elderly monk in a plain brown habit with a rope belt, clasping a closed book, serene half-smile; "
    "(7) a stout loud fishwife in a headscarf and striped apron with a basket of silver fish on her hip, laughing; "
    "(8) an absent-minded scholar with round spectacles pushed up into wild grey hair, an armful of closed books and an ink stain on his sleeve, dark skin. "
    "A mix of skin tones and ages. No lettering on any book. "
)

FOLK_C = FIGURES.format(n="EIGHT", who="townsfolk", cols=4, rows=2, ref=REF_FOLK) + (
    "Top row, left to right: "
    "(1) a broad-shouldered blacksmith woman with a leather apron, rolled sleeves, a hammer in one hand and a sooty smile, brown skin; "
    "(2) an old shepherd with a crook, a wide felt hat and a small lamb tucked under one arm; "
    "(3) a weathered sea captain in a slate-blue coat with brass buttons and a grey beard, a brass spyglass in his hand; "
    "(4) a jolly round innkeeper with a towel over his shoulder, holding a foaming wooden tankard, big moustache. "
    "Bottom row, left to right: "
    "(5) a bored town guard in a dented helmet and a padded green tunic leaning on a halberd, eyebrow raised; "
    "(6) a grand elderly dowager in a dark green gown with a high lace collar and pearls, a tiny fluffy white lapdog under her arm, chin lifted; "
    "(7) a little girl with dark skin and two puffy pigtails hugging a large indignant white goose; "
    "(8) a cheerful young carpenter with a pencil behind his ear, wood shavings in his curly hair and a plank under his arm, East Asian. "
    "A mix of skin tones and ages. "
)

FOLK_D = FIGURES.format(n="EIGHT", who="travelling traders and town officials", cols=4, rows=2,
                        ref="The FIRST attached image shows finished characters from this same game.") + (
    "The SECOND attached image shows five existing characters (older portraits in mixed styles). Redraw those five "
    "as the first five figures, keeping each one's identity, clothes and personality but in the drawing style of the "
    "FIRST image. Top row, left to right: "
    "(1) Mirela: a shrewd middle-aged desert trader woman with sun-lined skin, a terracotta-and-gold headscarf, layered bead necklaces and one raised skeptical eyebrow, arms folded; "
    "(2) Old Tam: a cheerful old peddler with a huge grey beard, a patched sage-green travelling cloak and a wide-brimmed hat hung with tiny trinkets, a knowing squint, thumbs in his belt; "
    "(3) Sable: a sharp-eyed young spice runner woman with dark braided hair, a deep green travelling hood and a satchel of colourful spice pouches across her chest, a sly half-smile; "
    "(4) Granny Vex: a tiny ancient grandmother with enormous round spectacles, a black shawl over cream linens, both hands on an owl-headed walking cane, the expression of someone who has never once lost a negotiation. "
    "Bottom row, left to right: "
    "(5) Brother Alms: a round serene young monk in simple brown robes with a rope belt, holding a small wooden collection bowl, a gentle but unmistakably businesslike smile; "
    "(6) the Auctioneer: a brisk woman in a forest-green coat with brass buttons, a wooden gavel raised in one hand and a small brass handbell in the other, mid-call; "
    "(7) the Town Crier: a barrel-chested man in a terracotta coat and a tricorn hat, cheeks puffed, holding a big brass speaking horn; "
    "(8) the Guildmaster: a dignified older woman with silver hair in a bun, a dark green robe with a gold chain of office, holding a heavy ring of keys. "
)

# Kept verbatim from the Shop Rush prototype (the first six classmates).
AVATARS_A = (
    "A character lineup sprite sheet: SIX different young adults (about nineteen years old), villagers of a storybook "
    "market town, arranged in a tidy grid of 3 columns and 2 rows, evenly spaced with generous gaps, none touching or "
    "overlapping. Each is drawn at the same scale as a waist-up figure (head, shoulders, torso and hands visible), "
    "facing the viewer, friendly and confident. "
    "Top row, left to right: "
    "(1) a tall young man with curly dark hair and a sage-green scarf, carrying a bundle of firewood under one arm; "
    "(2) a young miller with short sandy hair, a flour-dusted apron and a sack over his shoulder, easy smile; "
    "(3) a young woman with a long dark braid and warm brown skin in a sage-green dress, holding a sprig of herbs. "
    "Bottom row, left to right: "
    "(4) a young baker with a white baker's cap, flour on his apron, arms crossed, a competitive smirk, olive skin; "
    "(5) a young woman with dark brown skin wearing a terracotta-and-gold headwrap, holding a folded bolt of cloth; "
    "(6) a young woman with red hair and freckles in a fisher's knit cap and oilskin vest, holding a small fish by the tail. "
    "Match the drawing style of the reference images exactly. "
)

YOUNG = FIGURES.format(
    n="SIX", who="young adult merchants (about twenty years old) of a storybook market town",
    cols=3, rows=2,
    ref="The attached image shows six finished young merchants from this same game.")

AVATARS_B = YOUNG + (
    "Friendly, confident, ordinary young shopkeepers, not fantasy heroes. Top row, left to right: "
    "(1) a young East Asian man with short black hair and round wire spectacles in a sage-green tunic, holding a small wooden abacus, quiet smile; "
    "(2) a young Black man with short twisted locs in a mustard waistcoat with rolled sleeves, holding a small brass balance scale, wide grin; "
    "(3) a young woman with light brown skin wearing a cream headscarf that covers her hair and a terracotta dress, hugging a closed leather ledger, bright smile. "
    "Bottom row, left to right: "
    "(4) a young woman with a blonde crown braid and freckles in a sage apron, a basket of apples on her arm, cheerful; "
    "(5) a heavyset young man with brown skin, a short dark beard and a leather apron, a hammer resting on his shoulder, laughing; "
    "(6) a young East Asian woman with a short black bob, a straw farmer's hat hanging on her back by its cord, holding a sheaf of wheat, determined look. "
)

AVATARS_C = YOUNG + (
    "Friendly, confident, ordinary young shopkeepers, not fantasy heroes. Top row, left to right: "
    "(1) a young man with tan skin and long black hair tied back, a shell necklace and a fishing net over one shoulder, relaxed smile; "
    "(2) a young Black woman with a big round afro puff tied with a gold ribbon in a forest-green dress, holding a small amber medicine bottle, clever smile; "
    "(3) a young man with light brown skin in a wide-brimmed felt hat with a feather and a terracotta jacket, flipping a gold coin, cocky grin. "
    "Bottom row, left to right: "
    "(4) a young South Asian man with a neat terracotta turban, a short beard and a cream tunic, holding a rolled patterned tapestry, warm smile; "
    "(5) a plump young woman with chestnut curls and rosy cheeks in a gold-yellow dress, holding a ball of cream yarn and knitting needles, kind smile; "
    "(6) a young person with short tousled white-blond hair, pale freckled skin and a leather tool belt, a wooden plank on one shoulder, lopsided grin. "
)

OBJECTS = (
    "A sprite sheet of {n} separate objects arranged in a tidy grid of {cols} "
    "columns and {rows} rows, evenly spaced with generous gaps, none touching "
    "or overlapping, each drawn at a similar size. {ref} Match that drawing "
    "style exactly: the same warm sepia ink outline weight and the same flat "
    "watercolor washes. No ground and no cast shadows. No text, letters or "
    "numbers on anything. "
)
REF_DECOR = "The attached image shows finished shop decorations from this same game."

# Kept verbatim from the Shop Rush prototype.
SHOPKIT_A = (
    "A sprite sheet of SIX separate objects arranged in a tidy grid of 3 columns and 2 rows, evenly spaced with "
    "generous gaps, none touching or overlapping. "
    "Top row, left to right: "
    "(1) a plump ginger tabby shop cat sitting upright facing the viewer with content half-closed eyes and its tail curled around its paws; "
    "(2) a brass hanging lantern with a warm glowing candle inside and a short chain at the top; "
    "(3) a wooden window box overflowing with red geraniums and trailing ivy, seen from the front. "
    "Bottom row, left to right: "
    "(4) a small brass shop counter bell on a round wooden base; "
    "(5) a wooden two-wheeled supplier hand cart seen from the side, loaded with tied flour sacks and sheaves of golden wheat, with a small striped canopy; "
    "(6) a round woven wicker bread basket lined with a cream cloth, empty, seen from slightly above. "
)
SHOPKIT_WIDE = (
    "Two separate long horizontal decorations, one above the other with a generous gap, none touching: "
    "TOP: a long striped canvas shop awning valance seen straight-on from the front, terracotta red and cream vertical stripes, "
    "with a scalloped lower edge, perfectly horizontal, spanning almost the full width of the image, slight folds of cloth. "
    "BOTTOM: a long string of triangular festival bunting flags in terracotta, cream, sage green and muted gold, hanging in a "
    "single gentle shallow arc, spanning almost the full width of the image. "
)

SHOPKIT_B = OBJECTS.format(n="SIX", cols=3, rows=2, ref=REF_DECOR) + (
    "Every object is seen straight-on from the front. Top row, left to right: "
    "(1) a plain rectangular wooden shop sign board with a completely blank cream face, hanging by two short chains from a simple wrought-iron wall bracket; "
    "(2) a grand oval shop sign with an ornate gilded carved frame and a completely blank cream face, hanging from a scrolled wrought-iron bracket; "
    "(3) a small olive tree with a twisted trunk and silvery green leaves in a big terracotta pot. "
    "Bottom row, left to right: "
    "(4) a brass weather vane on a short pole with a plump pigeon silhouette standing on an arrow, with plain crossed arms and no letters; "
    "(5) a rectangular woven straw doormat with a simple woven wheat-sheaf pattern, seen from the front and slightly above; "
    "(6) a wooden three-tier market display stand, like stepped shelves, completely empty. "
)

SHOPKIT_C = OBJECTS.format(n="SIX", cols=3, rows=2, ref=REF_DECOR) + (
    "Top row, left to right: "
    "(1) a splendid pair of gilded merchant's balance scales on a dark walnut base, both pans empty and level; "
    "(2) a wooden wall shelf with carved brackets holding three polished brass trophy cups of different sizes; "
    "(3) a disdainful peacock standing in profile with its long tail trailing behind, chin lifted, in deep green, teal and gold. "
    "Bottom row, left to right: "
    "(4) a small two-tier mossy stone courtyard fountain with water trickling into the round basin; "
    "(5) a small A-frame wooden pavement easel board with a completely blank dark slate face; "
    "(6) a cosy wooden bench with a striped terracotta-and-cream cushion and a folded blanket. "
)

STALL = OBJECTS.format(n="TWO", cols=2, rows=1, ref=REF_DECOR) + (
    "Both are seen perfectly straight-on from the front, like paper theatre pieces. "
    "LEFT: a small empty market stall: a plain wooden counter on four legs with a shelf below, two posts, and a "
    "pitched canvas awning in terracotta red and cream vertical stripes with a scalloped front edge; the counter top "
    "is empty. RIGHT: a wide wooden shop shelf unit with three empty shelves and a simple carved top, seen from the "
    "front, completely empty. "
)

FRONT_BASE = (
    "A single small storybook shop building seen perfectly straight-on from "
    "the street, drawn as a flat front elevation like a paper theatre piece: "
    "no perspective and no side walls visible. Two storeys, a little taller "
    "than it is wide. Ground floor: a plain wooden plank door with one stone "
    "step at the LEFT third, and one wide display window with a deep wooden "
    "sill at the RIGHT two thirds; the window glass is pale and empty. Above "
    "the door and window runs a plain flat cream plaster band, an empty "
    "fascia, with nothing on it. Upper floor: cream plaster with simple "
    "half-timbering and one small shuttered window in the middle. A simple "
    "terracotta tiled roof with a plain ridge and one chimney. A narrow "
    "strip of pale cobbled pavement along the bottom, as wide as the "
    "building. The shop is modest, humble and a little worn, with bare "
    "unpainted wood and no decoration at all. Absolutely no awning, no "
    "hanging sign, no lantern, no flowers, no bunting, no weather vane, no "
    "doormat, no goods, no people and no animals: those are separate pieces "
    "added later. "
)
FRONT_SAME = (
    "The attached image is the game's basic shopfront. Draw the SAME "
    "building in the same straight-on flat front elevation, the same size "
    "in the frame and the same layout, with the door, step, display window, "
    "sill, plain fascia band, upper window, roof and chimney in exactly the "
    "same positions and proportions, but upgraded: "
)
FRONT_FINE = FRONT_SAME + (
    "a FINE, prosperous shop. Fresh sage-green painted woodwork on the door "
    "and window frames, a panelled door with a brass knob, a multi-pane "
    "display window, tidy stonework along the base, crisp half-timbering, "
    "painted sage shutters upstairs, a neat dark green tiled roof. The "
    "fascia band stays plain and empty. Still absolutely no awning, no "
    "hanging sign, no lantern, no flowers, no bunting, no weather vane, no "
    "doormat, no goods, no people and no animals. "
)
FRONT_GRAND = FRONT_SAME + (
    "a GRAND merchant's emporium. Carved pale stone pilasters at both "
    "corners, deep forest-green woodwork picked out with gilded trim, a "
    "panelled door with brass fittings and a small fanlight, a tall display "
    "window with slender gilded glazing bars, an ornate carved cornice above "
    "the plain empty fascia band, a little wrought-iron balcony at the upper "
    "window, and a dark slate roof with a decorative ridge and a handsome "
    "chimney. Still absolutely no awning, no hanging sign, no lantern, no "
    "flowers, no bunting, no weather vane, no doormat, no goods, no people "
    "and no animals. "
)

RANKS = OBJECTS.format(n="SIX", cols=3, rows=2, ref=REF_DECOR) + (
    "They are six round painted rank medallions for a merchants' guild, all "
    "exactly the same size and round shape, each a thick disc with a raised "
    "rim and one simple emblem in relief in the middle, seen straight-on. "
    "They climb in grandeur from humble to magnificent. Top row, left to right: "
    "(1) PEDDLER: a plain worn wooden disc with a rope rim, emblem a bundle tied to a stick; "
    "(2) HAWKER: a dull copper disc with a hammered rim, emblem a hand bell; "
    "(3) SHOPKEEPER: a bronze disc with a neat beaded rim, emblem a little shop door key. "
    "Bottom row, left to right: "
    "(4) TRADER: a polished silver disc with a laurel rim, emblem a pair of balance scales; "
    "(5) MERCHANT: a bright gold disc with a rim of tiny wheat ears, emblem a sailing ship; "
    "(6) MAGNATE: a magnificent gold disc with an ornate scalloped rim set with small green gems, emblem a crown above a wheat sheaf, with a short forest-green ribbon behind it. "
    "No words, letters or numerals on any of them. "
)

HOUSES = OBJECTS.format(n="SIX", cols=3, rows=2, ref=REF_DECOR) + (
    "They are six heraldic house crests for a merchants' guild, all the same "
    "size: each a simple shield with a thin gold border, a single flat field "
    "colour and one bold emblem, seen straight-on. Top row, left to right: "
    "(1) a mustard gold shield with a glowing lantern; "
    "(2) a slate blue shield with a ship's anchor; "
    "(3) a cream white shield with a feather quill. "
    "Bottom row, left to right: "
    "(4) a terracotta orange shield with a blacksmith's bellows; "
    "(5) a forest green shield with a brass compass; "
    "(6) a rose red shield with a closed clasped book. "
    "No words, letters or numerals on any of them. "
)

UI_A = OBJECTS.format(n="SIX", cols=3, rows=2, ref=REF_DECOR) + (
    "Top row, left to right: "
    "(1) a small plain closed wooden crate tied with rope, humble; "
    "(2) a sturdier closed wooden crate with iron bands, brass corners and a brass latch; "
    "(3) a splendid closed lacquered forest-green chest-like crate with gilded corners, a gold ribbon and a red wax seal on the latch. "
    "Bottom row, left to right: "
    "(4) an open wooden treasure chest with its lid thrown back, heaped with gold coins, with warm golden light and a few sparkles rising out of it; "
    "(5) a wide wooden hanging plaque with a carved border and a completely blank face, hanging from two short chains; "
    "(6) a blank cream parchment price tag with a reinforced hole and a loop of string, set at a slight tilt. "
)

UI_B = OBJECTS.format(n="FOUR", cols=4, rows=1, ref=REF_DECOR) + (
    "They are, left to right, three round wax seals of the same size and "
    "shape and one ribbon. Each seal is a thick blob of sealing wax with a "
    "soft irregular edge, pressed in the middle with the same simple "
    "wheat-sheaf stamp, seen straight-on: "
    "(1) a seal of bronze-brown wax; (2) a seal of pale silver-grey wax, with the wheat-sheaf clearly and deeply pressed and shaded so it is as visible as on the others; "
    "(3) a seal of rich gold wax with a tiny sparkle. "
    "(4) a short forked ribbon rosette in terracotta red, with no seal on it. "
    "No words, letters or numerals. "
)

FISH = OBJECTS.format(
    n="EIGHT", cols=4, rows=2,
    ref="The attached image shows two finished trophy fish and the fish icon from this same game.") + (
    "They are eight different fish species from the town harbour, each one "
    "a single whole fish in side view facing LEFT, with as much comic "
    "personality in the face as the reference trophy fish, but with NO "
    "plaque and no mount. Top row, left to right: "
    "(1) a tiny darting minnow with shiny copper-orange scales and wide startled eyes; "
    "(2) a slim reed-green fish with long feathery gills and a dreamy, vacant smile; "
    "(3) a plump striped perch in sage and gold with a spiky back fin and a bustling, self-important look; "
    "(4) a fat mustard-brown carp with heavy scales, drooping barbels and tiny spectacles-like eye rings, deeply serious. "
    "Bottom row, left to right: "
    "(5) a round silver-blue bream with a tall body and a salty, weather-beaten scowl; "
    "(6) a long lean pike in pale moonlit blue-green with pale spots, a toothy underbite and a sly sideways glance; "
    "(7) a long wriggling dark olive eel curled in an S shape with a suspicious narrow-eyed stare; "
    "(8) a flat sandy flounder seen from above its speckled side, both eyes on top, looking gravely unimpressed. "
)

FX = OBJECTS.format(n="EIGHT", cols=4, rows=2, ref=REF_DECOR) + (
    "Top row, left to right: "
    "(1) a fishing bobber float, round, terracotta red on top and cream below with a small brass ring; "
    "(2) a splash of water: a crown of pale blue-green droplets leaping up; "
    "(3) a soggy old brown leather boot with a hole in the toe, dripping; "
    "(4) a limp tangle of dark green seaweed. "
    "Bottom row, left to right: "
    "(5) a four-pointed golden sparkle star; "
    "(6) a soft round puff of pale cream dust cloud; "
    "(7) a small neat pile of gold coins; "
    "(8) a five-pointed gold star with a warm glow, like a reward star. "
)

PIP = (
    "The attached image is the canonical character reference for Professor "
    "Pip the pigeon. Draw the EXACT same character with the identical brown "
    "tweed waistcoat with brass buttons, white wing collar, gold monocle on "
    "a chain over his left eye, the same blue-gray plumage with green-purple "
    "neck sheen, the same orange eyes, the same proportions and the same "
    "ink-and-watercolor style, full body, in a new pose: "
)
PIP_POSES = {
    "pip_wink": "perched on the same wooden stump, giving the viewer a big "
                "cheeky wink with one eye shut tight, beak in a sly smile, "
                "one wing tip raised to tap the side of his beak.",
    "pip_astonished": "perched on the same wooden stump, utterly astonished: "
                      "both eyes huge and round, beak wide open, feathers "
                      "puffed out, both wings flung up, his monocle popped "
                      "off and dangling on its chain.",
    "pip_thinking": "perched on the same wooden stump, deep in thought: one "
                    "wing tip under his beak like a hand on a chin, head "
                    "tilted, eyes looking up and to the side, brow feathers "
                    "raised.",
    "pip_ledger": "perched on the same wooden stump, reading a big open "
                  "leather-bound ledger book held in both wings, peering "
                  "down at it through his monocle with keen interest. The "
                  "pages face him so no writing is visible; the cover is "
                  "plain leather.",
    "pip_asleep": "fast asleep on the same wooden stump: settled down fluffy "
                  "and round, eyes closed, head tucked into his chest "
                  "feathers, monocle dangling on its chain, a small sleepy "
                  "smile. Do not draw any letters; no Z symbols.",
    "pip_pointing": "perched on the same wooden stump, body turned slightly, "
                    "one wing stretched straight out to his left, pointing "
                    "firmly at something off to the side like a teacher at "
                    "a blackboard, looking at the viewer with an encouraging "
                    "smile.",
}

# ---------------------------------------------------------------------------
# Job registry
# ---------------------------------------------------------------------------
# Sheet outputs: rows of slot names (None skips a cell). Per-slot options live
# in OPTS (max side in px; "png" for families whose contract is .png).

JOBS: dict[str, dict] = {}


def _job(name, prompt, *, aspect="1:1", size="2K", refs=(), **post):
    JOBS[name] = dict(prompt=STYLE + " " + prompt, aspect=aspect, size=size,
                      refs=list(refs), **post)


for _name, (_ground, _text) in SCENES.items():
    _job(f"scene_{_name}", SCENE.format(ground=_ground) + _text, aspect="16:9",
         refs=[ref_town] + ([ref_raw("shop_view")] if _name == "shop_counter" else []),
         kind="scene", slot=f"scenes/{_name}", w=1600, h=900)
_job("scene_dawn", SCENE.format(ground="shaded rooftops") + DAWN, aspect="4:5",
     refs=[ref_town], kind="scene", slot="scenes/dawn", w=1200, h=1500)
# The prototype's square shop view: source for scenes/shop_counter's repaint.
_job("shop_view", (
    "The view from BEHIND the wooden sales counter of a small, cozy bakery shop, as seen by the shopkeeper, "
    "looking straight out through a wide open shopfront onto a sunny cobbled market street of a storybook town. "
    "A long plain wooden counter top runs across the entire bottom quarter of the image from the left edge to the "
    "right edge, seen from the shopkeeper's side; its top surface is EMPTY and uncluttered. "
    "At the far left and far right edges: sturdy timber posts and narrow shelves holding a few wicker baskets, "
    "flour sacks and crockery jars. Across the top edge: a heavy timber beam. "
    "Through the opening: half-timbered houses with terracotta roofs across the street, a distant striped market "
    "stall, a glimpse of pale morning sky, soft warm light. "
    "The whole center of the image, above the counter, must stay open and calm (pale cobbles, soft house fronts and sky) "
    "because a character will be placed there later. "
    "No people, no animals, no figures anywhere. No awning, no hanging sign, no lantern. "
    "Fill the image edge to edge, no border, no frame."),
    kind="scene", slot="scenes/shop_counter_square", w=1200, h=1200)

_job("folk_a", FOLK_A + CHROMA, aspect="16:9", kind="sheet", max_side=512,
     rows=[["folk/tourist", "folk/docker", "folk/thrifty", "folk/apprentice"],
           ["folk/merchant", "folk/farmer", "folk/child", "folk/minstrel"]])
_job("folk_b", FOLK_B + CHROMA, aspect="16:9", refs=[ref_folk], kind="sheet", max_side=512,
     rows=[["folk/baker", "folk/weaver", "folk/miner", "folk/herbalist"],
           ["folk/nobleman", "folk/monk", "folk/fishwife", "folk/scholar"]])
_job("folk_c", FOLK_C + CHROMA, aspect="16:9", refs=[ref_folk], kind="sheet", max_side=512,
     rows=[["folk/blacksmith", "folk/shepherd", "folk/captain", "folk/innkeeper"],
           ["folk/guard", "folk/dowager", "folk/goose_girl", "folk/carpenter"]])
_job("folk_d", FOLK_D + CHROMA, aspect="16:9", refs=[ref_folk, ref_caravan], kind="sheet",
     max_side=512,
     rows=[["folk/mirela", "folk/tam", "folk/sable", "folk/vex"],
           ["folk/alms", "folk/auctioneer", "folk/crier", "folk/guildmaster"]])

# Avatars are cut twice from the same drawing: aNN_full (waist-up figure) and
# aNN (384px bust for portrait rings). See cut_avatars().
_job("avatars_a", AVATARS_A + CHROMA, aspect="4:3", kind="avatars",
     rows=[["a01", "a02", "a03", None], ["a04", "a05", "a06", None]])
_job("avatars_b", AVATARS_B + CHROMA, aspect="4:3", refs=[ref_classmates], kind="avatars",
     rows=[["a07", "a08", "a09"], ["a10", "a11", "a12"]])
_job("avatars_c", AVATARS_C + CHROMA, aspect="4:3", refs=[ref_classmates], kind="avatars",
     rows=[["a13", "a14", "a15"], ["a16", "a17", "a18"]])

_job("shopkit_a", SHOPKIT_A + CHROMA, aspect="4:3", kind="sheet", max_side=512,
     rows=[["shopkit/cat", "shopkit/lantern", "shopkit/window_box"],
           ["ui/bell", "shopkit/cart", "shopkit/basket"]])
_job("shopkit_wide", SHOPKIT_WIDE + CHROMA, aspect="16:9", kind="sheet", max_side=1024,
     rows=[["shopkit/awning_terracotta"], ["shopkit/bunting"]])
_job("shopkit_b", SHOPKIT_B + CHROMA, aspect="4:3", refs=[ref_decor], kind="sheet", max_side=512,
     rows=[["shopkit/sign_plain", "shopkit/sign_gilt", "shopkit/olive_tree"],
           ["shopkit/weather_vane", "shopkit/doormat", "shopkit/display_stand"]])
_job("shopkit_c", SHOPKIT_C + CHROMA, aspect="4:3", refs=[ref_decor], kind="sheet", max_side=512,
     rows=[["shopkit/scales", "shopkit/trophy_shelf", "shopkit/peacock"],
           ["shopkit/fountain", "shopkit/easel", "shopkit/bench"]])
_job("shopkit_stall", STALL + CHROMA, aspect="16:9", refs=[ref_decor], kind="sheet", max_side=640,
     rows=[["shopkit/stall_terracotta", "shopkit/shelf"]])
_job("front_base", FRONT_BASE + CHROMA, aspect="4:5", kind="sheet", max_side=1024,
     rows=[["shopkit/front_base"]])
_job("front_fine", FRONT_FINE + CHROMA, aspect="4:5", refs=[ref_raw("front_base")],
     kind="sheet", max_side=1024, rows=[["shopkit/front_fine"]])
_job("front_grand", FRONT_GRAND + CHROMA, aspect="4:5", refs=[ref_raw("front_base")],
     kind="sheet", max_side=1024, rows=[["shopkit/front_grand"]])

_job("ranks", RANKS + CHROMA, aspect="4:3", refs=[ref_decor], kind="sheet", max_side=384,
     rows=[["rank/peddler", "rank/hawker", "rank/shopkeeper"],
           ["rank/trader", "rank/merchant", "rank/magnate"]])
_job("houses", HOUSES + CHROMA, aspect="4:3", refs=[ref_decor], kind="sheet", max_side=384,
     rows=[["rank/house_lantern", "rank/house_anchor", "rank/house_quill"],
           ["rank/house_bellows", "rank/house_compass", "rank/house_ledger"]])
_job("ui_a", UI_A + CHROMA, aspect="4:3", refs=[ref_decor], kind="sheet", max_side=512,
     rows=[["ui/crate_1", "ui/crate_2", "ui/crate_3"],
           ["ui/chest_open", "ui/plaque_hub", "ui/tag"]])
_job("ui_b", UI_B + CHROMA, aspect="16:9", refs=[ref_decor], kind="sheet", max_side=320,
     rows=[["ui/seal_bronze", "ui/seal_silver", "ui/seal_gold", "ui/ribbon"], [None] * 4])
_job("fish", FISH + CHROMA, aspect="16:9", refs=[ref_trophies], kind="sheet", max_side=512,
     rows=[["fish/copper_minnow", "fish/reedgill", "fish/marketday_perch", "fish/ledger_carp"],
           ["fish/saltharbor_bream", "fish/moonlit_pike", "fish/audit_eel", "fish/dowager_flounder"]])
_job("fx", FX + CHROMA, aspect="16:9", refs=[ref_decor], kind="sheet", max_side=320,
     rows=[["fx/bobber", "fx/splash", "fish/old_boot", "fish/seaweed"],
           ["fx/sparkle", "fx/puff", "fx/coin_pile", "fx/star"]])
# Wave 3 additions: screens built after the first registry.
UI_C = OBJECTS.format(n="EIGHT", cols=4, rows=2, ref=REF_DECOR) + (
    "Top row, left to right: four round rubber-stamp ink impressions, each a "
    "thin double ring border around ONE bold simple emblem, printed in a "
    "single colour of slightly uneven ink with a faintly worn, speckled "
    "edge, on NO paper (just the ink): "
    "(1) a laurel wreath in deep green ink; (2) a single gold coin in "
    "ochre-brown ink; (3) a leaping fish in deep blue ink; (4) a hanging "
    "lantern in terracotta-red ink. No words, letters or numerals. "
    "Bottom row, left to right: "
    "(5) a single grey-white pigeon feather lying at a slight angle; "
    "(6) two pigeon feathers fanned out from one point; "
    "(7) three pigeon feathers fanned out from one point; "
    "(8) a small round brass sundial on a short stone pedestal, its "
    "triangular gnomon casting a short shadow across an engraved dial with "
    "only tick marks and no numerals. "
)
UI_D = OBJECTS.format(n="FOUR", cols=2, rows=2, ref=REF_DECOR) + (
    "Top row: (1) a folded cream parchment letter sealed with a red "
    "wax seal pressed with a wheat-sheaf, tied with a thin string, seen "
    "from above at a slight tilt; (2) the same letter opened flat, the "
    "parchment curling a little at the corners, the page completely blank "
    "(no writing, no lines). Bottom row: (3) a wooden-handled brass wax-seal stamp "
    "tool, seen at three-quarters, its round brass face showing a wheat-"
    "sheaf relief; (4) an empty round cream ceramic dinner plate with a "
    "thin terracotta rim stripe, seen from slightly above. "
    "No words, letters or numerals. "
)
_job("ui_c", UI_C + CHROMA, aspect="16:9", refs=[ref_decor], kind="sheet", max_side=384,
     rows=[["ui/stamp_laurel", "ui/stamp_coin", "ui/stamp_fish", "ui/stamp_lantern"],
           ["ui/feather_1", "ui/feather_2", "ui/feather_3", "ui/sundial"]])
_job("ui_d", UI_D + CHROMA, aspect="4:3", refs=[ref_decor], kind="sheet", max_side=384,
     rows=[["ui/letter_sealed", "ui/letter_open"], ["ui/sealer", "ui/plate"]])

FX_B = OBJECTS.format(n="EIGHT", cols=4, rows=2, ref=REF_DECOR) + (
    "Top row, left to right: three flat top-down fish silhouettes as seen "
    "swimming under water, each filled with one flat dark blue-green ink "
    "colour with no outline and no detail, the same fish shape in three "
    "sizes: (1) small, (2) medium, (3) large; then (4) a single white "
    "ripple ring, a thin broken oval line. "
    "Bottom row, left to right: five tiny celebration confetti pieces, "
    "each a small curled paper streamer or square paper scrap, in "
    "terracotta red, forest green, gold, sky blue and cream white "
    "respectively, drawn as separate small flat shapes with a soft ink outline. "
    "(That is eight cells: the last bottom cell is a small gold paper "
    "star.) "
)
_job("fx_b", FX_B + CHROMA, aspect="16:9", refs=[ref_decor], kind="sheet", max_side=256,
     rows=[["fx/fish_shadow_s", "fx/fish_shadow_m", "fx/fish_shadow_l", "fx/ripple"],
           [None, None]])  # confetti are cut by hand: see confetti() below

for _slot, _pose in PIP_POSES.items():
    _job(_slot, PIP + _pose + " " + CHROMA, size="1K", refs=[ref_pip],
         kind="single", slot=f"pip/{_slot}", w=512, h=512)

# Families whose older siblings are .png and are loaded through the square
# <Asset slot> helper keep that contract. Everything in a new folder is .webp.
PNG_FAMILIES = ("pip/", "ui/")

# Per-slot longest side, where a piece should differ from its sheet's default.
MAX_SIDE = {
    "ui/bell": 256, "ui/tag": 256, "ui/plaque_hub": 512, "ui/ribbon": 256,
    "ui/crate_1": 320, "ui/crate_2": 320, "ui/crate_3": 320, "ui/chest_open": 448,
    "fx/coin_pile": 256, "fx/splash": 384, "fish/old_boot": 384, "fish/seaweed": 384,
    "shopkit/shelf": 768,
}

# Per-job cutting overrides (found by looking at the raws).
CUT = {
    "shopkit_wide": dict(dilate=30),
    "fx": dict(dilate=22, min_area=6000),
    "ui_b": dict(dilate=18),
    "ui_c": dict(dilate=40),
}

# Bust framing per avatar: (centre-x, top, side) as fractions of the trimmed
# waist-up figure's width/height/height. Defaults suit most; overrides are
# the result of looking at each one in a portrait ring.
BUST_DEFAULT = (None, -0.035, 0.56)
BUST = {}

# Final avatar numbering: which cut figures ship as a01..a16 (a17/a18 are
# spares painted on the same sheets; they ship only if they made the grade).
AVATAR_SKIP: set[str] = set()

# Awning and stall recolours: same drawing, new stripe colour, so every colour
# registers on the shopfront identically. (hue degrees, saturation x, value x)
STRIPES = {
    "green": (150, 0.72, 0.52),
    "gold": (42, 1.05, 1.02),
    "blue": (205, 0.62, 0.80),
}


# ---------------------------------------------------------------------------
# Shop kit layout: where each dressing piece sits on each shopfront.
# x = centre of the piece, y = its top (or its bottom when anchor is
# "bottom"), w = its width; all as fractions of the FRONT sprite's own width
# and height (pieces may hang outside 0..1). z orders the layers; "spot" names
# the place a piece occupies, so a shop shows one piece per spot.
# Written to assets/shopkit/kit.json for the frontend.
# ---------------------------------------------------------------------------

def _p(x, y, w, anchor="top"):
    return {"x": x, "y": y, "w": w, "anchor": anchor}


FRONTS = ("front_base", "front_fine", "front_grand")
KIT = {
    # piece id: (slot, spot, z, placement per front or one for all three)
    "awning_terracotta": ("shopkit/awning_terracotta", "awning", 6, _p(0.50, 0.595, 0.90)),
    "awning_green": ("shopkit/awning_green", "awning", 6, _p(0.50, 0.595, 0.90)),
    "awning_gold": ("shopkit/awning_gold", "awning", 6, _p(0.50, 0.595, 0.90)),
    "awning_blue": ("shopkit/awning_blue", "awning", 6, _p(0.50, 0.595, 0.90)),
    "bunting": ("shopkit/bunting", "eaves", 7, _p(0.50, 0.215, 0.74)),
    "sign_plain": ("shopkit/sign_plain", "sign", 8, _p(1.07, 0.35, 0.30)),
    "sign_gilt": ("shopkit/sign_gilt", "sign", 8, _p(1.07, 0.35, 0.30)),
    "lantern": ("shopkit/lantern", "doorside", 9, _p(0.435, 0.64, 0.075)),
    "window_box": ("shopkit/window_box", "sill", 8, _p(0.655, 0.915, 0.30, "bottom")),
    "doormat": ("shopkit/doormat", "step", 4, _p(0.30, 0.998, 0.22, "bottom")),
    "cat": ("shopkit/cat", "pet", 10, _p(0.47, 0.99, 0.12, "bottom")),
    "peacock": ("shopkit/peacock", "pet", 10, _p(0.05, 0.995, 0.30, "bottom")),
    "olive_tree": ("shopkit/olive_tree", "corner", 9, _p(0.94, 0.995, 0.20, "bottom")),
    "weather_vane": ("shopkit/weather_vane", "roof", 3, _p(0.50, 0.045, 0.24, "bottom")),
    "display_stand": ("shopkit/display_stand", "pavement", 9, _p(0.67, 1.0, 0.30, "bottom")),
    "bench": ("shopkit/bench", "pavement", 9, _p(0.67, 1.0, 0.34, "bottom")),
    "easel": ("shopkit/easel", "pavement_left", 9, _p(0.12, 1.0, 0.14, "bottom")),
    "fountain": ("shopkit/fountain", "yard", 9, _p(-0.10, 1.0, 0.30, "bottom")),
    "cart": ("shopkit/cart", "yard", 9, _p(-0.12, 1.0, 0.34, "bottom")),
    "banner_wars": ("shopkit/banner_wars", "banner", 8, _p(-0.04, 0.285, 0.23)),
}
# Per-front nudges where an upgraded front moved a feature.
KIT_NUDGE: dict[str, dict[str, dict]] = {}


def write_kit() -> None:
    pieces = {}
    for pid, (slot, spot, z, place) in KIT.items():
        try:
            path = _asset(slot)
        except FileNotFoundError:
            continue
        with Image.open(path) as im:
            w, h = im.size
        pieces[pid] = {
            "slot": slot, "file": f"/assets/{slot}{path.suffix}", "px": [w, h],
            "spot": spot, "z": z,
            "on": {f: {**place, **KIT_NUDGE.get(f, {}).get(pid, {})} for f in FRONTS},
        }
    fronts = {}
    for f in FRONTS:
        try:
            with Image.open(_asset(f"shopkit/{f}")) as im:
                fronts[f] = {"file": f"/assets/shopkit/{f}.webp", "px": list(im.size)}
        except FileNotFoundError:
            pass
    out = OUT_DIR / "shopkit" / "kit.json"
    out.write_text(json.dumps({
        "about": "x = piece centre, y = piece top (bottom when anchor is 'bottom'), "
                 "w = piece width; fractions of the front's own width and height.",
        "fronts": fronts, "pieces": pieces}, indent=1) + "\n")
    print(f"  -> shopkit/kit.json ({len(pieces)} pieces, {len(fronts)} fronts)")


# ---------------------------------------------------------------------------
# Generation
# ---------------------------------------------------------------------------

def gen(names: list[str], force: bool, workers: int = 3, patient: bool = False) -> None:
    todo = []
    for n in names:
        rp = raw_path(n)
        if rp.exists() and not force:
            print(f"  have  {n}")
            continue
        todo.append(n)
    if not todo:
        return
    assetlib._CLIENT = assetlib._client()
    refs = {n: [str(r() if callable(r) else r) for r in JOBS[n]["refs"]] for n in todo}

    def one(n: str) -> Path:
        j = JOBS[n]
        rp = raw_path(n)
        if rp.exists():
            REJECT_DIR.mkdir(parents=True, exist_ok=True)
            k = len(list(REJECT_DIR.glob(f"a5_{n}__*.png")))
            shutil.move(str(rp), REJECT_DIR / f"a5_{n}__{k}.png")
        last = None
        # --patient: the project's spend throttle lets a few images through
        # every several minutes, so wait it out instead of failing the job.
        for attempt in range(45 if patient else 5):
            try:
                return assetlib.generate(j["prompt"], f"a5_{n}", aspect=j["aspect"],
                                         size=j["size"], references=refs[n],
                                         retries=1 if patient else 3)
            except Exception as e:  # noqa: BLE001 - rate limits and transient 5xx
                last = e
                wait = 75 if patient else 30 * (attempt + 1)
                print(f"  backoff {n} {wait}s: {str(e)[:120]}", flush=True)
                time.sleep(wait)
        raise RuntimeError(f"{n}: {last}")

    with cf.ThreadPoolExecutor(workers) as ex:
        futs = {ex.submit(one, n): n for n in todo}
        for f in cf.as_completed(futs):
            try:
                print("  ok   ", futs[f], f.result().name, flush=True)
            except Exception as e:  # noqa: BLE001
                print("  FAIL ", futs[f], str(e)[:300], flush=True)


# ---------------------------------------------------------------------------
# Cutting
# ---------------------------------------------------------------------------

def _keyed(img: Image.Image, tolerance=105, pocket=60, pocket_excess=70,
           spill_excess=18) -> Image.Image:
    """Key the flat backdrop (its colour sampled from the corners, since the
    model drifts off pure magenta) and pull the magenta fringe out of edges."""
    arr = np.array(img.convert("RGB"))
    c = 24
    corner = np.concatenate([arr[:c, :c].reshape(-1, 3), arr[:c, -c:].reshape(-1, 3),
                             arr[-c:, :c].reshape(-1, 3), arr[-c:, -c:].reshape(-1, 3)])
    chroma = tuple(int(v) for v in np.median(corner, axis=0))
    keyed = key_out_background(img, tolerance=tolerance, pocket_tolerance=pocket,
                               chroma_rgb=chroma)
    rgba = np.array(keyed).astype(np.float32)
    r, g, b, a = rgba[..., 0], rgba[..., 1], rgba[..., 2], rgba[..., 3]
    # Backdrop caught in enclosed pockets (between hair and neck, inside a
    # handle) is often a shade off the corner colour. Subjects are painted
    # without pink or purple, so anything saturated and magenta-hued goes.
    pocket_px = (np.minimum(r, b) - g > pocket_excess) & (np.abs(r - b) < 90)
    a[pocket_px] = 0
    # Fringe: within a few px of transparency, pull magenta-tinted pixels back
    # to neutral and thin them, so edges sit on parchment and on felt alike.
    bg = a < 8
    band = ndimage.binary_dilation(bg, iterations=5) & ~bg
    excess = np.clip(np.minimum(r, b) - g, 0, None)
    mag = band & (excess > spill_excess)
    r[mag] -= excess[mag] * 0.9
    b[mag] -= excess[mag] * 0.95
    a[mag] *= np.clip(1.0 - excess[mag] / 110.0, 0.25, 1.0)
    return Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), "RGBA")


def _split(job: str, rows: list[list], dilate=14, min_area=20000) -> dict[str, Image.Image]:
    """Cut a keyed sheet into its sprites, at raw resolution, by connected
    component. Components are read in rows (by vertical centre), then left to
    right, and must match the declared layout exactly."""
    keyed = _keyed(Image.open(raw_path(job)))
    arr = np.array(keyed)
    solid = arr[..., 3] > 24
    labels, _ = ndimage.label(ndimage.binary_dilation(solid, iterations=dilate))
    boxes = []
    for i, sl in enumerate(ndimage.find_objects(labels), start=1):
        if int((labels[sl] == i).sum()) >= min_area:
            boxes.append((i, sl))
    boxes.sort(key=lambda t: (t[1][0].start + t[1][0].stop) / 2)
    want = sum(len(r) for r in rows)
    if len(boxes) != want:
        desc = [(s[1].start, s[0].start, s[1].stop - s[1].start, s[0].stop - s[0].start)
                for _, s in boxes]
        raise SystemExit(f"{job}: found {len(boxes)} sprites, layout declares {want}: {desc}")
    out, k = {}, 0
    for row in rows:
        chunk = sorted(boxes[k:k + len(row)], key=lambda t: (t[1][1].start + t[1][1].stop) / 2)
        k += len(row)
        for name, (lab, sl) in zip(row, chunk):
            if not name:
                continue
            sub = arr[sl].copy()
            sub[..., 3] = np.where(labels[sl] == lab, sub[..., 3], 0)
            im = Image.fromarray(sub, "RGBA")
            bb = im.getchannel("A").point(lambda v: 255 if v > 10 else 0).getbbox()
            out[name] = im.crop(bb)
    return out


def _fit(im: Image.Image, max_side: int) -> Image.Image:
    if max(im.size) > max_side:
        s = max_side / max(im.size)
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    return im


def _save(im: Image.Image, slot: str) -> Path:
    png = slot.startswith(PNG_FAMILIES)
    out = OUT_DIR / f"{slot}{'.png' if png else '.webp'}"
    out.parent.mkdir(parents=True, exist_ok=True)
    # Zero the colour under fully transparent pixels: smaller files, no halo
    # if a consumer ever premultiplies wrongly.
    arr = np.array(im.convert("RGBA"))
    arr[arr[..., 3] == 0] = 0
    im = Image.fromarray(arr, "RGBA")
    if png:
        im.save(out, optimize=True)
    else:
        im.save(out, "WEBP", quality=88, method=6)
    fringe = _fringe(arr)
    print(f"  -> {slot}{out.suffix} {im.width}x{im.height} {out.stat().st_size // 1024}KB"
          + (f"  [magenta fringe px: {fringe}]" if fringe > 40 else ""))
    return out


def _fringe(arr: np.ndarray) -> int:
    r, g, b, a = (arr[..., i].astype(int) for i in range(4))
    return int(((a > 60) & (r - g > 70) & (b - g > 70)).sum())


def cut_sheet(job: str) -> None:
    j = JOBS[job]
    for slot, im in _split(job, j["rows"], **CUT.get(job, {})).items():
        _save(_fit(im, MAX_SIDE.get(slot, j["max_side"])), slot)


# Retouches tied to the approved raws: polygons (raw pixel coordinates) where
# the model scribbled pseudo-writing on a small board or sheet. The polygon is
# refilled with its own paper colour, so the object stays and the marks go.
# Drop an entry if its job is rerolled.
RETOUCH: dict[str, list[list[tuple[int, int]]]] = {
    # the little easel board by the right-hand stalls
    "scene_market_lane": [[(1728, 833), (1759, 839), (1722, 904), (1699, 896)]],
    # the note pinned over Pip's desk, the sheet on the desk, two brass weights
    "scene_roost": [
        [(2385, 694), (2488, 694), (2488, 820), (2385, 820)],
        [(2075, 984), (2255, 988), (2282, 1003), (2200, 1031), (2058, 1006)],
        [(2376, 953), (2414, 953), (2414, 987), (2376, 987)],
        [(2324, 963), (2352, 963), (2352, 989), (2324, 989)],
    ],
}

# Raws where the model painted a ruled frame and paper margin despite the
# brief: pixels to shave off (left, top, right, bottom) before the cover crop.
INSET: dict[str, tuple[int, int, int, int]] = {
    "scene_roost": (80, 38, 80, 38),
}


def _blank_face(im: Image.Image, poly) -> Image.Image:
    from PIL import ImageDraw, ImageFilter
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).polygon(poly, fill=255)
    arr = np.array(im).astype(np.float32)
    m = np.array(mask) > 0
    px = arr[m]
    lum = px.mean(axis=1)
    paper = np.median(px[lum >= np.percentile(lum, 60)], axis=0)  # the unmarked surface
    rng = np.random.default_rng(len(poly) + poly[0][0])
    fill = np.clip(paper + rng.normal(0, 2.0, size=arr.shape), 0, 255).astype(np.uint8)
    soft = mask.filter(ImageFilter.GaussianBlur(1.0))
    return Image.composite(Image.fromarray(fill, "RGB"), im, soft)


def cut_scene(job: str) -> None:
    j = JOBS[job]
    src = Image.open(raw_path(job)).convert("RGB")
    for poly in RETOUCH.get(job, ()):
        src = _blank_face(src, poly)
    if job in INSET:
        l, t, r, b = INSET[job]
        src = src.crop((l, t, src.width - r, src.height - b))
    im = assetlib.cover_crop(src, j["w"], j["h"])
    out = OUT_DIR / f"{j['slot']}.webp"
    out.parent.mkdir(parents=True, exist_ok=True)
    budget = 300_000 * (j["w"] * j["h"]) / (1600 * 900)
    for q in (84, 80, 76, 72, 68, 64, 60):
        im.save(out, "WEBP", quality=q, method=6)
        if out.stat().st_size <= budget:
            break
    print(f"  -> {j['slot']}.webp {j['w']}x{j['h']} q{q} {out.stat().st_size // 1024}KB")


def cut_single(job: str) -> None:
    j = JOBS[job]
    # Pip's pink feet and purple neck sheen are part of him: key gently.
    im = _keyed(Image.open(raw_path(job)), tolerance=120, pocket=90,
                pocket_excess=120, spill_excess=60)
    # Drop specks (stray confetti of backdrop noise) but keep real detached
    # details such as a dangling monocle.
    a = np.array(im)
    labels, n = ndimage.label(a[..., 3] > 24)
    if n > 1:
        sizes = ndimage.sum(np.ones_like(labels), labels, range(1, n + 1))
        small = np.isin(labels, [i + 1 for i, s in enumerate(sizes) if s < 60])
        a[small, 3] = 0
        im = Image.fromarray(a, "RGBA")
    _save(assetlib.trim_and_fit(im, j["w"], j["h"], margin=0.03), j["slot"])


def _bust(fig: Image.Image, key: str, out_px=384) -> Image.Image:
    """Head-and-shoulders crop of a waist-up figure on a square canvas, with a
    soft uneven fade at the chest so it reads as a painted vignette, not a
    guillotine cut. Made for round portrait frames."""
    cx_f, top_f, side_f = BUST.get(key, BUST_DEFAULT)
    w, h = fig.size
    a = np.array(fig)[..., 3]
    if cx_f is None:
        head = a[: int(h * 0.22)]
        xs = np.nonzero(head.sum(axis=0))[0]
        cx = (xs.min() + xs.max()) / 2 if len(xs) else w / 2
    else:
        cx = cx_f * w
    side = int(round(side_f * h))
    x0 = int(round(cx - side / 2))
    y0 = int(round(top_f * h))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(
        fig, dest=(max(-x0, 0), max(-y0, 0)),
        source=(max(x0, 0), max(y0, 0), min(x0 + side, w), min(y0 + side, h)))
    arr = np.array(canvas).astype(np.float32)
    rng = np.random.default_rng(sum(map(ord, key)))
    # low-frequency wobble along x so the fade line is hand-made, not ruled
    knots = rng.uniform(-0.035, 0.035, size=9)
    wob = np.interp(np.linspace(0, 8, side), np.arange(9), knots)
    yy = np.linspace(0, 1, side)[:, None] + wob[None, :]
    fade = np.clip((0.985 - yy) / 0.15, 0, 1)
    fade = fade * fade * (3 - 2 * fade)
    arr[..., 3] *= fade
    im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")
    return im.resize((out_px, out_px), Image.LANCZOS)


def cut_avatars(job: str) -> None:
    j = JOBS[job]
    for key, fig in _split(job, j["rows"]).items():
        if key in AVATAR_SKIP:
            continue
        _save(_fit(fig, 512), f"avatars/{key}_full")
        _save(_bust(fig, key), f"avatars/{key}")


def _restripe(src_slot: str, dst_slot: str, hue_deg: float, sat: float, val: float) -> None:
    """Repaint the red stripes of a shipped sprite in another colour, keeping
    every line and fold. Only clearly red, saturated pixels move."""
    im = Image.open(_asset(src_slot)).convert("RGBA")
    alpha = im.getchannel("A")
    hsv = np.array(im.convert("RGB").convert("HSV")).astype(np.float32)
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    hue = h * 360.0 / 255.0
    # Measured on the painted awning: stripes sit at hue 5-15 deg with
    # saturation 125+, the cream canvas at hue 25-40 deg with saturation < 100.
    signed = np.where(hue > 180, hue - 360, hue)
    weight = (np.clip((24 - signed) / 8, 0, 1) * np.clip((signed + 30) / 10, 0, 1)
              * np.clip((s - 95) / 35, 0, 1))
    full = np.stack([np.full_like(h, hue_deg * 255.0 / 360.0),
                     np.clip(s * sat, 0, 255), np.clip(v * val, 0, 255)], axis=-1)
    full = np.array(Image.fromarray(full.astype(np.uint8), "HSV").convert("RGB")).astype(np.float32)
    src = np.array(im.convert("RGB")).astype(np.float32)
    # Blend in RGB (never part-way round the hue wheel, which paints rainbows
    # into soft stripe edges).
    out = src + (full - src) * weight[..., None]
    rgb = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")
    rgb.putalpha(alpha)
    _save(rgb, dst_slot)


def derive_stripes() -> None:
    for base in ("shopkit/awning", "shopkit/stall"):
        try:
            _asset(f"{base}_terracotta")
        except FileNotFoundError:
            continue
        for name, (hue, sat, val) in STRIPES.items():
            _restripe(f"{base}_terracotta", f"{base}_{name}", hue, sat, val)


def cut(names: list[str]) -> None:
    for n in names:
        if not raw_path(n).exists():
            print(f"  no raw for {n} (run gen)")
            continue
        print(f"cut {n}")
        {"sheet": cut_sheet, "scene": cut_scene, "single": cut_single,
         "avatars": cut_avatars}[JOBS[n]["kind"]](n)
    if "fx_b" in names:
        confetti()
    if any(n in ("shopkit_wide", "shopkit_stall") for n in names):
        print("derive stripes")
        derive_stripes()
    if any(n.startswith(("shopkit", "front")) for n in names):
        write_kit()


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in ("list", "gen", "cut", "all", "kit"):
        raise SystemExit(__doc__)
    cmd, rest = argv[0], argv[1:]
    force = "--force" in rest
    patient = "--patient" in rest
    workers = next((int(a.split("=")[1]) for a in rest if a.startswith("--workers=")), 3)
    filters = [a for a in rest if not a.startswith("--")]
    # jobs run in the order the filters are given, so scarce quota goes to
    # what matters most
    names = list(JOBS) if not filters else list(dict.fromkeys(
        n for f in filters for n in JOBS if f in n))
    if cmd == "list":
        for n in names:
            print(f"{'raw' if raw_path(n).exists() else '   '}  {n:22s} {JOBS[n]['kind']:8s} "
                  f"{JOBS[n]['aspect']} {JOBS[n]['size']}")
        return
    if cmd == "kit":
        write_kit()
        return
    if cmd in ("gen", "all"):
        gen(names, force, workers=workers, patient=patient)
    if cmd in ("cut", "all"):
        cut(names)




def confetti() -> None:
    """The bottom row of fx_b holds a loose cluster of paper bits plus a star;
    split them by connected component, left-to-right, into fx/confetti_*."""
    im = _keyed(Image.open(raw_path("fx_b")), tolerance=105)
    a = np.array(im)
    h = a.shape[0]
    a[: int(h * 0.5)] = 0
    a[:, int(a.shape[1] * 0.45):] = 0
    labels, n = ndimage.label(ndimage.binary_dilation(a[..., 3] > 40, iterations=3))
    boxes = []
    for i, sl in enumerate(ndimage.find_objects(labels), 1):
        m = (labels[sl] == i)
        if m.sum() < 2500:
            continue
        boxes.append((sl, m))
    boxes.sort(key=lambda b: b[0][1].start)
    names = ["cream", "gold", "green", "blue", "red", "star"]  # left-to-right as painted
    for (sl, m), nm in zip(boxes, names):
        crop = a[sl].copy()
        crop[~m, 3] = 0
        _save(assetlib.trim_and_fit(Image.fromarray(crop, "RGBA"), 160, 160, margin=0.03),
              f"fx/confetti_{nm}")


if __name__ == "__main__":
    main(sys.argv[1:])
