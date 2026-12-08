"""合成 2:3 流派 B 军事职能兵牌海报单图集（固定翼 32 + 旋翼机 20 + 地面载具 77 = 129 辆全库统一图集）。

输出至：
- local-data/程序化载具/V001-b4570e71/V10-流派B海报图集/posters-atlas.{webp,json}
- public/assets/vehicles-v3/posters-atlas/posters-atlas.{webp,json}

用法：
    python -X utf8 -B scripts/程序化载具/合成海报图集.py
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
VEH_DATA_DIR = ROOT / "local-data" / "程序化载具" / "V001-b4570e71"
OUT_DIR = VEH_DATA_DIR / "V10-流派B海报图集"
PUBLIC_OUT_DIR = ROOT / "public" / "assets" / "vehicles-v3" / "posters-atlas"
PORTRAITS_MANIFEST_PATH = ROOT / "public" / "assets" / "vehicles-v3" / "portraits-atlas" / "portraits-atlas.json"

SOURCES = [
    (
        VEH_DATA_DIR / "V8-固定翼兵牌海报-V001-ec364f8f" / "固定翼32架主题台账.json",
        VEH_DATA_DIR / "V8-固定翼兵牌海报-V001-ec364f8f" / "cards-2x3",
        "fixed_wing_32",
        "aircraft",
        32,
    ),
    (
        VEH_DATA_DIR / "V9-旋翼机兵牌海报-V001-ec364f8f" / "旋翼机20架主题台账.json",
        VEH_DATA_DIR / "V9-旋翼机兵牌海报-V001-ec364f8f" / "cards-2x3",
        "rotorcraft_20",
        "aircraft",
        20,
    ),
    (
        VEH_DATA_DIR / "V11-地面载具兵牌海报-V001-ec364f8f" / "地面77车主题台账.json",
        VEH_DATA_DIR / "V11-地面载具兵牌海报-V001-ec364f8f" / "cards-2x3",
        "ground_77",
        "vehicles",
        77,
    ),
]

COLS = 12
ROWS = 11
CELL_W = 240
CELL_H = 360
ATLAS_W = COLS * CELL_W
ATLAS_H = ROWS * CELL_H


def sha256_file(path: Path) -> str:
    """计算指定文件的 SHA-256 十六进制摘要。"""
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def collect_ordered_cards() -> list[tuple[str, Path]]:
    """按全库台账顺序收集 129 辆载具及其 2:3 兵牌 WebP 路径。"""
    ordered: list[tuple[str, Path]] = []
    seen: set[str] = set()
    for ledger_path, cards_dir, scope_label, list_key, expected_count in SOURCES:
        if not ledger_path.is_file():
            raise FileNotFoundError(f"缺少主题台账 ({scope_label}): {ledger_path}")
        ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
        entries = ledger.get(list_key) or []
        if len(entries) != expected_count:
            raise ValueError(
                f"台账 {scope_label} ({list_key}) 条数应为 {expected_count}，实际为 {len(entries)}"
            )
        for item in entries:
            slug = str(item["slug"]).strip()
            if slug in seen:
                raise ValueError(f"发现重复 slug: {slug}")
            card_path = cards_dir / f"{slug}.webp"
            if not card_path.is_file():
                raise FileNotFoundError(f"缺少 2:3 兵牌卡面: {card_path}")
            seen.add(slug)
            ordered.append((slug, card_path))
    return ordered


def main() -> int:
    cards = collect_ordered_cards()
    if len(cards) != 129:
        raise RuntimeError(f"当前应严格合成 129 辆全库兵牌，实际收集 {len(cards)}")
    if len(cards) > COLS * ROWS:
        raise RuntimeError(f"兵牌总数 {len(cards)} 超出 {COLS}x{ROWS} 图集网格容量")
    if not PORTRAITS_MANIFEST_PATH.is_file():
        raise FileNotFoundError(f"缺少银白微浮雕清单以核对全库集合: {PORTRAITS_MANIFEST_PATH}")
    portraits_manifest = json.loads(PORTRAITS_MANIFEST_PATH.read_text(encoding="utf-8"))
    expected_slugs = set((portraits_manifest.get("slots") or {}).keys())
    actual_slugs = {slug for slug, _ in cards}
    if actual_slugs != expected_slugs:
        missing = sorted(expected_slugs - actual_slugs)
        extra = sorted(actual_slugs - expected_slugs)
        raise RuntimeError(f"129 车集合与银白清单不一致: missing={missing}, extra={extra}")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    atlas_img = Image.new("RGB", (ATLAS_W, ATLAS_H), (9, 11, 16))
    slots: dict[str, list[int]] = {}

    for idx, (slug, card_path) in enumerate(cards):
        col = idx % COLS
        row = idx // COLS
        with Image.open(card_path) as im:
            tile = im.convert("RGB").resize((CELL_W, CELL_H), Image.Resampling.LANCZOS)
        atlas_img.paste(tile, (col * CELL_W, row * CELL_H))
        slots[slug] = [col, row]

    atlas_webp = OUT_DIR / "posters-atlas.webp"
    atlas_json = OUT_DIR / "posters-atlas.json"
    atlas_img.save(atlas_webp, format="WEBP", quality=85, method=6)

    with Image.open(atlas_webp) as chk:
        if chk.size != (ATLAS_W, ATLAS_H):
            raise RuntimeError(f"图集尺寸异常: 期望 {(ATLAS_W, ATLAS_H)}, 实际 {chk.size}")

    ver = sha256_file(atlas_webp)[:12]
    size_bytes = atlas_webp.stat().st_size

    # 纯相对路径与无本机隐私信息清单
    manifest = {
        "schema_version": 2,
        "style": "style-b-military-poster-2x3-v1",
        "version": ver,
        "imageFile": "posters-atlas.webp",
        "imageUrl": f"/portraits/posters/posters-atlas.webp?v={ver}",
        "atlasWidth": ATLAS_W,
        "atlasHeight": ATLAS_H,
        "cols": COLS,
        "rows": ROWS,
        "cellWidth": CELL_W,
        "cellHeight": CELL_H,
        "total": len(slots),
        "bytes": size_bytes,
        "slots": slots,
    }
    atlas_json.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    PUBLIC_OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(atlas_webp, PUBLIC_OUT_DIR / "posters-atlas.webp")
    shutil.copy2(atlas_json, PUBLIC_OUT_DIR / "posters-atlas.json")

    print(
        f"POSTER_ATLAS_OK: {len(slots)}/129 cards, {ATLAS_W}x{ATLAS_H}, "
        f"{size_bytes / 1024.0:.1f} KB, version={ver}"
    )
    print(f"OUT: {atlas_webp}")
    print(f"PUB: {PUBLIC_OUT_DIR / 'posters-atlas.webp'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
