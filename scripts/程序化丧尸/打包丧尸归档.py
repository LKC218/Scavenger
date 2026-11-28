"""将已编译的丧尸载荷归档为 zombies-v1 索引与双包。"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import zlib

import 公共配置 as cfg
from 编译丧尸与烘焙姿态 import COMPILED, COMPILED_META, RELEASE, json_bytes, locate_main_root, require, sha256


MANIFEST = "归档清单.json"
MIN_BYTES = 1536 * 1024
MAX_BYTES = 8 * 1024 * 1024


def entry_specs(roles):
    require(tuple(role["id"] for role in roles) == cfg.ROLE_IDS and roles[-1] == cfg.SWARM_ROLE,
            "编译清单的角色次序或 Swarm 占位不符")
    specs, texture_owners = {}, {}
    for role_index, role in enumerate(roles[:-1]):
        require([lod["level"] for lod in role["lods"]] == [1, 2], f"{role['id']} 缺少 LOD")
        for lod in role["lods"]:
            level = lod["level"]
            key = cfg.LOD_KEY_FORMAT.format(role=role["id"], level=level)
            require(lod["key"] == key and len(lod["materials"]) == 1, f"{key} 网格键或材质数量不符")
            specs[key] = (1, cfg.KIND_LOD1, role_index) if level == 1 else (0, cfg.KIND_LOD2, role_index)
            for texture in lod["materials"][0].values():
                texture_owners.setdefault(texture, set()).add(role_index)
        specs[role["pose"]["key"]] = (0, cfg.KIND_POSE, cfg.SHARED_ROLE_INDEX)
    for key, owners in texture_owners.items():
        specs[key] = (0, cfg.KIND_KTX2, next(iter(owners)) if len(owners) == 1 else cfg.SHARED_ROLE_INDEX)
    return specs


def package(compiled):
    metadata = json.loads(compiled.read(COMPILED_META))
    roles = metadata["roles"]
    specs = entry_specs(roles)
    keys = set(specs)
    require(len(compiled.namelist()) == len(keys) + 1 and set(compiled.namelist()) == keys | {COMPILED_META}
            and set(metadata["sha256"]) == keys, "编译载荷与键表不一致")
    require(set(metadata["textures"]) == {key for key, (_, kind, _) in specs.items() if kind == cfg.KIND_KTX2},
            "贴图源清单与外置贴图槽不一致")

    archives, entries, evidence, file_data, crc_keys = [], [], {}, {}, {}
    table = bytearray()
    for archive_id, file in cfg.ARCHIVES.items():
        selected = sorted((key for key, spec in specs.items() if spec[0] == archive_id),
                          key=lambda key: (specs[key][1], key))
        data = bytearray(cfg.ARCHIVE_HEADER.pack(cfg.ARCHIVE_MAGIC, cfg.VERSION, archive_id, len(selected)))
        for key in selected:
            _, kind, role_index = specs[key]
            raw = compiled.read(key)
            raw_sha = sha256(raw)
            require(raw and raw_sha == metadata["sha256"][key], f"编译载荷摘要或长度无效：{key}")
            if kind in (cfg.KIND_KTX2, cfg.KIND_POSE):
                key_format = cfg.TEXTURE_KEY_FORMAT if kind == cfg.KIND_KTX2 else cfg.POSE_KEY_FORMAT
                require(key == key_format.format(sha16=raw_sha[:16]), f"内容寻址键不匹配：{key}")
            packed = zlib.compress(raw, cfg.PAYLOAD_ZLIB_LEVEL) if kind != cfg.KIND_KTX2 else raw
            compressed = len(packed) < len(raw)
            stored = packed if compressed else raw
            padded = (-len(data)) % cfg.ARCHIVE_ALIGNMENT
            data.extend(bytes(padded))
            offset = len(data)
            data.extend(stored)
            crc = zlib.crc32(key.encode("utf-8"))
            require(crc_keys.setdefault(crc, key) == key, f"SCVI 键 CRC32 冲突：{key}")
            flags = kind | (cfg.FLAG_ZLIB if compressed else 0)
            table.extend(cfg.INDEX_ENTRY.pack(crc, archive_id, offset, len(stored), flags, role_index))
            entries.append(key)
            evidence[key] = {"rawSHA256": raw_sha, "storedSHA256": sha256(stored), "rawBytes": len(raw),
                             "storedBytes": len(stored), "compressed": compressed}
        archives.append({"id": archive_id, "file": file, "bytes": len(data)})
        file_data[file] = bytes(data)

    index_meta = {"schema": cfg.SCHEMA, "version": cfg.VERSION, "cacheKey": cfg.CACHE_KEY,
                  "batchId": cfg.BATCH_ID, "archives": archives, "entries": entries, "roles": roles}
    tail = zlib.compress(json_bytes(index_meta), cfg.PAYLOAD_ZLIB_LEVEL)
    header = cfg.INDEX_HEADER.pack(cfg.INDEX_MAGIC, cfg.VERSION, cfg.ROLE_COUNT, len(entries), len(tail), cfg.INDEX_FLAGS)
    index = header + table + tail
    require(len(index) <= cfg.INDEX_MAX_BYTES, f"SCVI 索引超出预算：{len(index)} B")
    file_data[cfg.INDEX_FILE] = index
    total = sum(map(len, file_data.values()))
    require(MIN_BYTES <= total <= MAX_BYTES, f"归档总字节数超出预算：{total} B")
    manifest = {"schema": cfg.SCHEMA, "version": cfg.VERSION, "batchId": cfg.BATCH_ID, "release": RELEASE,
                "files": {file: {"bytes": len(data), "sha256": sha256(data)} for file, data in file_data.items()},
                "totalBytes": total, "entries": evidence, "source": metadata["source"],
                "textures": metadata["textures"], "quality": metadata["evidence"]}
    file_data[MANIFEST] = json.dumps(manifest, ensure_ascii=False, allow_nan=False, indent=2).encode("utf-8") + b"\n"
    return file_data, manifest


def publish(destination: Path, temp_root: Path, files):
    if destination.exists():
        require({file.name for file in destination.iterdir()} == set(files)
                and all((destination / name).read_bytes() == data for name, data in files.items()),
                "归档目录已包含其他内容，请保留已有版本")
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="待发布-", dir=temp_root) as temporary:
        stage = Path(temporary)
        for name, data in files.items():
            (stage / name).write_bytes(data)
        stage.rename(destination)


def main():
    main_root = locate_main_root()
    compiled_path = main_root / COMPILED
    with ZipFile(compiled_path) as compiled:
        files, manifest = package(compiled)
    output = cfg.OUTPUT_DIR / RELEASE
    publish(main_root / output, compiled_path.parent, files)
    print(f"归档完成：{len(manifest['entries'])} 条，总计 {manifest['totalBytes']:,} B，{output.as_posix()}")
    for name, file in manifest["files"].items():
        print(f"{name}  {file['bytes']:>10,} B  {file['sha256']}")


if __name__ == "__main__":
    main()
