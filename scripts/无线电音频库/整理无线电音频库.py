"""Scavenger 仓内无线电音频库整理、迁移与全量一致性核验工具（radio-vault-v1）。"""
from __future__ import annotations

import argparse
import array
import hashlib
import io
import json
import re
import shutil
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC_PATH = ROOT / "docs/音效与渲染/无线电报话规范.md"
DOCS_DIR = ROOT / "docs/无线电音频库"
INDEX_PATH = DOCS_DIR / "索引.json"
LOCAL_DIR = ROOT / "local-data/无线电音频库"
PUBLIC_RADIO_V1_MANIFEST = ROOT / "public/assets/radio/v001/manifest.json"
PUBLIC_RADIO_V2_MANIFEST = ROOT / "public/assets/radio/v002/manifest.json"
DEFAULT_EXTERNAL_LIB = ROOT.parent / "测试/Defilade-资源导出/defilade-resource-export/Scavenger-无线电音频库"

VAULT_VERSION = "1.1.0"
EFFECTS_SOURCE_V2 = "scavenger-synth-v2"
RATE_VAULT_EFFECTS = 48000
RATE_DRY_VOICE = 24000
ROUND1_EVENTS = {
    "地面载具点选", "旋翼点选", "固定翼点选",
    "地面载具前往", "旋翼前往", "固定翼前往",
    "旋翼停止", "旋翼到位",
    "空运受理", "投送完成", "投送区危险", "低油返航",
}

EFFECT_META = {
    "key_on": {"name": "开台按键声", "relPath": "电台音效/开台声.wav", "use": "0.160s PTT 弹片按压瞬态、机身低频闷击与载波落位尾声（scavenger-synth-v2）。"},
    "connect_tone": {"name": "频道接通提示音", "relPath": "电台音效/频道接通提示音.wav", "use": "0.220s 军用 UHF/VHF 492 Hz 奇次谐波频道接通提示音（scavenger-synth-v2）。"},
    "bed": {"name": "循环底噪", "relPath": "电台音效/底噪.wav", "use": "4.000s 无缝交叉淡化循环的温暖模拟接收机中频底噪（scavenger-synth-v2）。"},
    "static": {"name": "开台短杂音", "relPath": "电台音效/短杂音.wav", "use": "0.250s 战况报话开台双簇射频脉冲噼啪干扰（scavenger-synth-v2）。"},
    "key_off": {"name": "收台回弹声", "relPath": "电台音效/收台声.wav", "use": "0.335s 模拟 FM 静噪收台尾气与门限关断声（scavenger-synth-v2）。"},
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parse_spec_rows(spec_bytes: bytes) -> dict[str, dict[str, str]]:
    """从 docs/音效与渲染/无线电报话规范.md 解析已定台词表。"""
    rows: dict[str, dict[str, str]] = {}
    in_table = False
    for line in spec_bytes.decode("utf-8").splitlines():
        if line.strip().startswith("| 事件 | 报话人 |"):
            in_table = True
            continue
        if in_table:
            if not line.strip().startswith("|"):
                break
            if re.match(r"^\|\s*---", line):
                continue
            parts = [p.strip() for p in line.strip().strip("|").split("|")]
            if len(parts) != 5:
                continue
            event, speaker, trigger, english, chinese = parts
            rows[event] = {
                "event": event,
                "speaker": speaker,
                "trigger": trigger,
                "english": english,
                "chinese": chinese,
            }
    return rows


def read_wav_info(raw: bytes) -> dict[str, int | float | array.array]:
    """只读解析单声道 PCM16 WAV 头与静音窗口统计（仅使用标准库）。"""
    with wave.open(io.BytesIO(raw), "rb") as wav:
        channels = wav.getnchannels()
        sampwidth = wav.getsampwidth()
        rate = wav.getframerate()
        frames = wav.getnframes()
        pcm = wav.readframes(frames)
    if channels != 1 or sampwidth != 2:
        raise ValueError(f"WAV 格式须为单声道 PCM16：channels={channels}, sampwidth={sampwidth}")
    samples_arr = array.array("h")
    samples_arr.frombytes(pcm)
    if sys.byteorder != "little":
        samples_arr.byteswap()
    return {
        "channels": channels,
        "sampleRateHz": rate,
        "frames": frames,
        "durationSec": round(frames / rate, 6),
        "samples": samples_arr,
    }


def compute_silence_stats(samples_arr: array.array, rate: int, threshold_dbfs: float = -40.0) -> dict[str, int]:
    """按 10ms 窗口 RMS 统计干声首部、尾部与句内最长低电平长度（毫秒）。"""
    win = max(1, round(rate * 0.01))
    thresh_sq = (10 ** (threshold_dbfs / 20.0) * 32768.0) ** 2
    n_win = max(1, len(samples_arr) // win)
    active: list[bool] = []
    for idx in range(n_win):
        seg = samples_arr[idx * win : (idx + 1) * win]
        mean_sq = sum(s * s for s in seg) / len(seg)
        active.append(mean_sq >= thresh_sq)
    if not any(active):
        total_ms = round(len(samples_arr) * 1000 / rate)
        return {"leadingMs": total_ms, "trailingMs": total_ms, "maxInternalMs": total_ms}
    first_idx = active.index(True)
    last_idx = len(active) - 1 - active[::-1].index(True)
    max_gap = 0
    cur_gap = 0
    for flag in active[first_idx : last_idx + 1]:
        if not flag:
            cur_gap += 1
            max_gap = max(max_gap, cur_gap)
        else:
            cur_gap = 0
    return {
        "leadingMs": first_idx * 10,
        "trailingMs": (len(active) - 1 - last_idx) * 10,
        "maxInternalMs": max_gap * 10,
    }


def synthesize_original_effects_v2_arrays(bed_len: int = RATE_VAULT_EFFECTS * 4):
    """生成 5 项 100% 原创军用 VHF/UHF 电台音效浮点数列（48kHz 单声道，固定种子）。"""
    import numpy as np
    from scipy import signal

    rate = RATE_VAULT_EFFECTS
    rng = np.random.default_rng(20261213)
    db = lambda v: 10 ** (v / 20.0)
    smp = lambda ms: round(ms * rate / 1000)

    def bp(x, lo: float, hi: float, order: int = 4) -> np.ndarray:
        sos = signal.butter(order, [lo, hi], btype="bandpass", fs=rate, output="sos")
        return signal.sosfiltfilt(sos, x)

    def make_noise(n: int, lo: float, hi: float, order: int = 4) -> np.ndarray:
        raw = rng.standard_normal(n + 2048)
        y = bp(raw, lo, hi, order=order)[1024 : 1024 + n]
        return y / (np.std(y) + 1e-12)

    # 1. key_on (0.160s): 干脆的 PTT 弹片按压瞬态 + 机身低频闷击 + 柔顺载波落位尾声
    n_on = smp(160)
    t_on = np.arange(n_on) / rate
    click_noise = make_noise(n_on, 1050, 3650, order=4)
    imp_env = (
        1.0 * np.exp(-np.maximum(t_on - 0.0008, 0.0) / 0.0017) * (t_on >= 0.0008)
        + 0.38 * np.exp(-np.maximum(t_on - 0.0042, 0.0) / 0.0021) * (t_on >= 0.0042)
    )
    ping = (
        0.58 * np.sin(2 * np.pi * 2820 * t_on)
        + 0.30 * np.sin(2 * np.pi * 1360 * t_on)
        + 0.28 * np.sin(2 * np.pi * 140 * t_on) * np.exp(-t_on / 0.008)
    )
    click_core = imp_env * (0.72 * click_noise + 0.48 * ping)
    click_core *= db(-0.9) / (np.max(np.abs(click_core)) + 1e-12)
    tail_noise = make_noise(n_on, 650, 3400, order=3)
    tail_env = np.interp(t_on, [0.0, 0.008, 0.025, 0.115, 0.152, 0.160], [0.0, 0.45, 1.0, 0.85, 0.08, 0.0])
    key_on = click_core + tail_noise * tail_env * db(-50.5)
    key_on[: smp(0.5)] *= np.linspace(0, 1, smp(0.5))
    key_on[-smp(6) :] *= np.linspace(1, 0, smp(6))
    key_on *= db(-0.9) / np.max(np.abs(key_on))

    # 2. connect_tone (0.220s): 军用 UHF/VHF 稳定平台奇次谐波接通提示音 (492 Hz 基频)
    n_tone = smp(220)
    t_tone = np.arange(n_tone) / rate
    f0 = 492.0
    raw_tone = (
        1.00 * np.sin(2 * np.pi * f0 * t_tone)
        + 0.56 * np.sin(2 * np.pi * (3 * f0) * t_tone)
        + 0.42 * np.sin(2 * np.pi * (5 * f0) * t_tone)
        + 0.24 * np.sin(2 * np.pi * (7 * f0) * t_tone)
    )
    raw_tone = bp(raw_tone, 360, 3750, order=4)
    tone_hiss = make_noise(n_tone, 650, 3500, order=3) * 0.035
    env_tone = np.interp(t_tone, [0.0, 0.012, 0.022, 0.190, 0.214, 0.220], [0.0, 0.92, 1.0, 1.0, 0.12, 0.0])
    connect_tone = (raw_tone + tone_hiss) * env_tone
    connect_tone *= db(-21.7) / (np.sqrt(np.mean(connect_tone ** 2)) + 1e-12)

    # 3. bed (4.000s 无缝等功率交叉淡化循环): 温暖模拟接收机中频底噪 (620..3650 Hz)
    xfade = smp(80)
    n_bed_ext = bed_len + xfade
    n_low = make_noise(n_bed_ext, 620, 2100, order=4)
    n_hi = make_noise(n_bed_ext, 1350, 3650, order=4)
    bed_ext = 0.68 * n_low + 0.62 * n_hi
    t_ext = np.arange(n_bed_ext) / rate
    bed_ext *= 1.0 + 0.04 * np.sin(2 * np.pi * 1.25 * t_ext) + 0.025 * np.sin(2 * np.pi * 3.5 * t_ext + 0.9)
    bed_ext = np.tanh(bed_ext * 0.22)
    bed_ext = bp(bed_ext, 580, 3750, order=4)
    fade_w = np.linspace(0.0, 1.0, xfade)
    bed = bed_ext[:bed_len].copy()
    bed[:xfade] = bed_ext[:xfade] * np.sin(fade_w * np.pi / 2) + bed_ext[bed_len:] * np.cos(fade_w * np.pi / 2)
    bed *= db(-17.8) / (np.sqrt(np.mean(bed ** 2)) + 1e-12)

    # 4. static (0.250s): 电台通带内高峰值因子双簇射频噼啪脉冲干扰 (460..3600 Hz)
    n_st = smp(250)
    t_st = np.arange(n_st) / rate
    st_floor = make_noise(n_st, 520, 3550, order=4) * db(-46.0)
    impulses = np.zeros(n_st)
    for center, amp, width in ((0.076, 0.26, 0.0012), (0.081, 0.14, 0.0016)):
        impulses += amp * np.exp(-0.5 * ((t_st - center) / width) ** 2)
    for center, amp, width in (
        (0.168, 0.65, 0.0011), (0.172, 1.00, 0.0009), (0.178, 0.45, 0.0014),
        (0.189, 0.28, 0.0020), (0.203, 0.18, 0.0026),
    ):
        impulses += amp * np.exp(-0.5 * ((t_st - center) / width) ** 2)
    spiky = rng.standard_normal(n_st) * (1.0 + 2.4 * (np.abs(rng.standard_normal(n_st)) > 1.85))
    crackle_raw = bp(spiky * impulses, 460, 3600, order=4)
    crackle_raw *= db(-6.9) / (np.max(np.abs(crackle_raw)) + 1e-12)
    st_env = np.interp(t_st, [0.0, 0.012, 0.225, 0.250], [0.0, 1.0, 1.0, 0.0])
    static = (st_floor + crackle_raw) * st_env
    static *= db(-6.85) / (np.max(np.abs(static)) + 1e-12)

    # 5. key_off (0.335s): 真实模拟 FM 静噪收台尾气 (0..130ms 载波回落 -> 135..288ms 静噪冲刷 -> 287ms 门限咔哒关断)
    n_off = smp(335)
    t_off = np.arange(n_off) / rate
    sq_mid = make_noise(n_off, 600, 2200, order=4)
    sq_hi = make_noise(n_off, 1400, 3700, order=4)
    spark_mask = (np.abs(rng.standard_normal(n_off)) > 2.25).astype(np.float64)
    sq_sparks = bp(rng.standard_normal(n_off) * spark_mask, 700, 3550, order=4)
    sq_sparks /= np.std(sq_sparks) + 1e-12
    flutter = 1.0 + 0.26 * np.sin(2 * np.pi * 68 * t_off + 0.4) + 0.20 * make_noise(n_off, 18, 95, order=2)
    flutter = np.clip(flutter, 0.35, 1.65)
    sq_raw = (0.58 * sq_mid + 0.54 * sq_hi + 0.42 * sq_sparks) * flutter
    sq_env = np.interp(
        t_off,
        [0.0, 0.020, 0.045, 0.115, 0.145, 0.170, 0.255, 0.275, 0.288, 0.296, 0.312, 0.335],
        [0.02, 0.08, 0.34, 0.32, 0.72, 1.00, 0.94, 0.66, 0.96, 0.14, 0.02, 0.00],
    )
    gate_click = make_noise(n_off, 850, 3500, order=4) * np.exp(-0.5 * ((t_off - 0.287) / 0.0018) ** 2) * 1.45
    key_off = bp(sq_raw * sq_env + gate_click, 560, 3800, order=4)
    key_off[: smp(3)] *= np.linspace(0, 1, smp(3))
    key_off[-smp(12) :] *= np.linspace(1, 0, smp(12))
    key_off *= db(-15.3) / (np.sqrt(np.mean(key_off ** 2)) + 1e-12)
    if np.max(np.abs(key_off)) > db(-1.1):
        key_off = np.tanh(key_off / db(-1.1)) * db(-1.1)
        key_off *= db(-15.3) / (np.sqrt(np.mean(key_off ** 2)) + 1e-12)

    return {
        "key_on": key_on,
        "connect_tone": connect_tone,
        "bed": bed,
        "static": static,
        "key_off": key_off,
    }


def synthesize_original_effects_wavs(target_dir: Path) -> dict[str, dict[str, object]]:
    """生成 5 项 100% 自研合成电台音效 WAV（48kHz 单声道 PCM16，零外部 Demo 采样），自动归档 v1。"""
    import numpy as np

    archive_v1_dir = target_dir / "归档" / "scavenger-synth-v1"
    if not archive_v1_dir.exists():
        backed_up = False
        for meta in EFFECT_META.values():
            old_fp = target_dir / meta["relPath"]
            if old_fp.is_file():
                archive_v1_dir.mkdir(parents=True, exist_ok=True)
                shutil.copy2(old_fp, archive_v1_dir / old_fp.name)
                backed_up = True
        if not backed_up and archive_v1_dir.exists():
            archive_v1_dir.rmdir()

    signals = synthesize_original_effects_v2_arrays()
    records: dict[str, dict[str, object]] = {}
    for eff_id, wave_arr in signals.items():
        if not np.isfinite(wave_arr).all() or np.max(np.abs(wave_arr)) >= 1.0:
            raise ValueError(f"合成音效幅值越界：{eff_id}")
        meta = EFFECT_META[eff_id]
        out_path = target_dir / meta["relPath"]
        out_path.parent.mkdir(parents=True, exist_ok=True)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wav:
            wav.setparams((1, 2, RATE_VAULT_EFFECTS, 0, "NONE", ""))
            wav.writeframes(np.rint(wave_arr * 32767.0).astype("<i2").tobytes())
        data = buf.getvalue()
        out_path.write_bytes(data)
        records[eff_id] = {
            "id": eff_id,
            "name": meta["name"],
            "relPath": meta["relPath"],
            "use": meta["use"],
            "origin": EFFECTS_SOURCE_V2,
            "sha256": sha256_bytes(data),
            "bytes": len(data),
            "sampleRateHz": RATE_VAULT_EFFECTS,
            "channels": 1,
            "frames": len(wave_arr),
            "durationSec": round(len(wave_arr) / RATE_VAULT_EFFECTS, 6),
        }
    return records


def resolve_runtime_phase(event: str, category: str) -> str:
    if event in ROUND1_EVENTS:
        return "第1轮-已接入v002"
    if category == "report":
        return "第2轮-战况与告警"
    return "第3轮-机动与结果"


def _build_runtime_packages(v1_manifest: dict | None, v2_manifest: dict | None) -> dict[str, object]:
    packages: dict[str, object] = {}
    if v1_manifest:
        packages["v001"] = {
            "manifestPath": "public/assets/radio/v001/manifest.json",
            "sampleRate": v1_manifest.get("sampleRate"),
            "effects": v1_manifest.get("effects"),
            "trackCount": len(v1_manifest.get("tracks") or {}),
            "active": False,
        }
    if v2_manifest:
        packages["v002"] = {
            "manifestPath": "public/assets/radio/v002/manifest.json",
            "sampleRate": v2_manifest.get("sampleRate"),
            "effects": v2_manifest.get("effects"),
            "trackCount": len(v2_manifest.get("tracks") or {}),
            "active": True,
        }
    return packages


def migrate_from_external(ext_lib: Path) -> dict[str, object]:
    """从仓外制作库迁移全部人声干声与声线母版到 local-data/无线电音频库/，并生成仓内索引。"""
    ext_index_path = ext_lib / "索引.json"
    if not ext_index_path.is_file():
        raise FileNotFoundError(f"未找到仓外索引文件：{ext_index_path}")

    spec_bytes = SPEC_PATH.read_bytes()
    spec_sha = sha256_bytes(spec_bytes)
    spec_rows = parse_spec_rows(spec_bytes)
    ext_index = json.loads(ext_index_path.read_text(encoding="utf-8-sig"))
    if ext_index.get("script_sha256") != spec_sha:
        raise ValueError("仓外索引 script_sha256 与仓内无线电报话规范.md 不一致")

    v1_manifest = json.loads(PUBLIC_RADIO_V1_MANIFEST.read_text(encoding="utf-8")) if PUBLIC_RADIO_V1_MANIFEST.is_file() else {}
    if not PUBLIC_RADIO_V2_MANIFEST.is_file():
        raise FileNotFoundError(f"缺少 v002 运行包清单：{PUBLIC_RADIO_V2_MANIFEST}")
    v2_manifest = json.loads(PUBLIC_RADIO_V2_MANIFEST.read_text(encoding="utf-8"))
    if v2_manifest.get("version") != "v002" or v2_manifest.get("effects") != EFFECTS_SOURCE_V2:
        raise ValueError(f"v002 清单元数据异常：{v2_manifest.get('version')} / {v2_manifest.get('effects')}")
    if v2_manifest.get("scriptSha256") != spec_sha:
        raise ValueError("public/assets/radio/v002/manifest.json 与 无线电报话规范.md 不同步")
    if v1_manifest:
        if v1_manifest.get("version") != "v001" or v1_manifest.get("effects") != "scavenger-synth-v1":
            raise ValueError(f"v001 基线清单元数据异常：{v1_manifest.get('version')} / {v1_manifest.get('effects')}")
        if v1_manifest.get("scriptSha256") != spec_sha:
            raise ValueError("public/assets/radio/v001/manifest.json 与 无线电报话规范.md 不同步")
    v1_tracks = v1_manifest.get("tracks") or {}
    v2_tracks = v2_manifest.get("tracks") or {}

    LOCAL_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. 迁移 5 套声线母版
    voices_out: list[dict[str, object]] = []
    for v in ext_index.get("voices") or []:
        rel = str(v["dry"]).replace("\\", "/")
        src = ext_lib / rel
        if not src.is_file():
            raise FileNotFoundError(f"缺少声线母版文件：{src}")
        raw = src.read_bytes()
        digest = sha256_bytes(raw)
        if digest != v.get("asset"):
            raise ValueError(f"声线母版 SHA-256 校验失败：{rel}")
        info = read_wav_info(raw)
        dst = LOCAL_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        voices_out.append({
            "id": v["id"],
            "name": v["name"],
            "dryRelPath": rel,
            "direction": v["direction"],
            "sha256": digest,
            "bytes": len(raw),
            "sampleRateHz": info["sampleRateHz"],
            "channels": info["channels"],
            "frames": info["frames"],
            "durationSec": info["durationSec"],
        })

    # 2. 合成 5 项原创电台音效（绝不复制外部 Demo 音效）
    effect_records = synthesize_original_effects_wavs(LOCAL_DIR)
    effects_out = [effect_records[k] for k in ("key_on", "connect_tone", "bed", "static", "key_off")]

    # 3. 迁移 50 条英文干声并生成结构化索引
    radio_cfg = ext_index["radio"]
    entries_out: list[dict[str, object]] = []
    for idx_num, row in enumerate(ext_index.get("current") or [], start=1):
        event = row["event"]
        if event not in spec_rows:
            raise ValueError(f"索引条目不在台词规范表中：{event}")
        spec_row = spec_rows[event]
        for k in ("speaker", "trigger", "english", "chinese"):
            if row[k] != spec_row[k]:
                raise ValueError(f"事件 {event} 的字段 {k} 与台词规范不一致")

        rel = str(row["dry"]).replace("\\", "/")
        src = ext_lib / rel
        if not src.is_file():
            raise FileNotFoundError(f"缺少干声文件：{src}")
        raw = src.read_bytes()
        digest = sha256_bytes(raw)
        if digest != row.get("dry_asset"):
            raise ValueError(f"干声 SHA-256 校验失败：{rel}")
        info = read_wav_info(raw)
        if info["sampleRateHz"] != RATE_DRY_VOICE:
            raise ValueError(f"干声采样率非 24kHz：{event} -> {info['sampleRateHz']}")
        silence_stats = compute_silence_stats(info["samples"], RATE_DRY_VOICE)

        dst = LOCAL_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)

        profile_id = row["profile"]
        profile_cfg = radio_cfg["profiles"][profile_id]
        est_radio_sec = round(
            (profile_cfg["lead_ms"] + (info["frames"] / RATE_DRY_VOICE) * 1000.0 + profile_cfg["tail_ms"]) / 1000.0,
            6,
        )
        category = row.get("category") or ("report" if profile_id == "report" else "outcome")
        phase = resolve_runtime_phase(event, category)
        v1_track = v1_tracks.get(event)
        v2_track = v2_tracks.get(event)
        mix_variant = "v002" if profile_id == "report" else (row.get("mix_variant") or "v001")
        entries_out.append({
            "id": f"RAD-{idx_num:02d}",
            "event": event,
            "speaker": row["speaker"],
            "trigger": row["trigger"],
            "english": row["english"],
            "chinese": row["chinese"],
            "category": category,
            "profile": profile_id,
            "mixVariant": mix_variant,
            "voice": row["voice"],
            "reviewStatus": row["status"],
            "runtimePhase": phase,
            "runtimeVersion": "v002" if v2_track else ("v001" if v1_track else None),
            "runtimeFile": f"public/assets/radio/v002/{v2_track['file']}" if v2_track else (f"public/assets/radio/v001/{v1_track['file']}" if v1_track else None),
            "runtimeSha256": v2_track["sha256"] if v2_track else (v1_track["sha256"] if v1_track else None),
            "runtimeDurationSec": round(float(v2_track["duration"]), 6) if v2_track else (round(float(v1_track["duration"]), 6) if v1_track else None),
            "runtimeV1File": f"public/assets/radio/v001/{v1_track['file']}" if v1_track else None,
            "runtimeV1Sha256": v1_track["sha256"] if v1_track else None,
            "dryRelPath": rel,
            "drySha256": digest,
            "dryBytes": len(raw),
            "sampleRateHz": info["sampleRateHz"],
            "channels": info["channels"],
            "frames": info["frames"],
            "dryDurationSec": info["durationSec"],
            "estimatedRadioDurationSec": est_radio_sec,
            "silenceStats": silence_stats,
        })

    if len(entries_out) != len(spec_rows):
        raise ValueError(f"条目数不匹配：索引 {len(entries_out)} != 规范 {len(spec_rows)}")

    payload = {
        "schemaVersion": "radio-vault-v1",
        "vaultVersion": VAULT_VERSION,
        "scriptSha256": spec_sha,
        "effectsSource": EFFECTS_SOURCE_V2,
        "categories": ["selection", "maneuver", "outcome", "airlift", "report"],
        "statuses": ["已试听通过", "已技术核验", "待复核"],
        "runtimePhases": ["第1轮-已接入v002", "第2轮-战况与告警", "第3轮-机动与结果"],
        "voices": voices_out,
        "effects": effects_out,
        "radio": {
            "voiceFilter": radio_cfg["voice_filter"],
            "keyOnAtMs": radio_cfg["key_on_at_ms"],
            "connectToneAtMs": radio_cfg["connect_tone_at_ms"],
            "connectToneGapMs": radio_cfg["connect_tone_gap_ms"],
            "bedStartAtMs": radio_cfg["bed_start_at_ms"],
            "staticAtMs": radio_cfg["static_at_ms"],
            "keyOffAfterVoiceMs": radio_cfg["key_off_after_voice_ms"],
            "mixVariants": radio_cfg["mix_variants"],
            "profiles": radio_cfg["profiles"],
            "durationRules": ext_index["duration_rules"],
        },
        "runtimePackages": _build_runtime_packages(v1_manifest, v2_manifest),
        "entries": entries_out,
    }
    INDEX_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def upgrade_vault_to_v2() -> dict[str, object]:
    """原地升级本仓无线电音频库至 scavenger-synth-v2 与 v002 运行包映射（不依赖仓外制作库）。"""
    if not INDEX_PATH.is_file():
        raise FileNotFoundError(f"缺少索引文件：{INDEX_PATH}")
    if not LOCAL_DIR.is_dir():
        raise FileNotFoundError(f"缺少本地音频库目录：{LOCAL_DIR}")

    payload = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    effect_records = synthesize_original_effects_wavs(LOCAL_DIR)
    effects_out = [effect_records[k] for k in ("key_on", "connect_tone", "bed", "static", "key_off")]

    v1_manifest = json.loads(PUBLIC_RADIO_V1_MANIFEST.read_text(encoding="utf-8")) if PUBLIC_RADIO_V1_MANIFEST.is_file() else {}
    if not PUBLIC_RADIO_V2_MANIFEST.is_file():
        raise FileNotFoundError(f"缺少 v002 运行包清单：{PUBLIC_RADIO_V2_MANIFEST}")
    v2_manifest = json.loads(PUBLIC_RADIO_V2_MANIFEST.read_text(encoding="utf-8"))
    if v2_manifest.get("version") != "v002" or v2_manifest.get("effects") != EFFECTS_SOURCE_V2:
        raise ValueError(f"v002 清单元数据异常：{v2_manifest.get('version')} / {v2_manifest.get('effects')}")
    if v2_manifest.get("scriptSha256") != spec_sha:
        raise ValueError("public/assets/radio/v002/manifest.json 与 无线电报话规范.md 不同步")
    if v1_manifest:
        if v1_manifest.get("version") != "v001" or v1_manifest.get("effects") != "scavenger-synth-v1":
            raise ValueError(f"v001 基线清单元数据异常：{v1_manifest.get('version')} / {v1_manifest.get('effects')}")
        if v1_manifest.get("scriptSha256") != spec_sha:
            raise ValueError("public/assets/radio/v001/manifest.json 与 无线电报话规范.md 不同步")
    v1_tracks = v1_manifest.get("tracks") or {}
    v2_tracks = v2_manifest.get("tracks") or {}

    payload["vaultVersion"] = VAULT_VERSION
    payload["effectsSource"] = EFFECTS_SOURCE_V2
    payload["runtimePhases"] = ["第1轮-已接入v002", "第2轮-战况与告警", "第3轮-机动与结果"]
    payload["effects"] = effects_out
    payload["runtimePackages"] = _build_runtime_packages(v1_manifest, v2_manifest)

    for entry in payload.get("entries") or []:
        ev = entry["event"]
        if entry.get("profile") == "report":
            entry["mixVariant"] = "v002"
        entry["runtimePhase"] = resolve_runtime_phase(ev, entry.get("category") or "")
        v1_track = v1_tracks.get(ev)
        v2_track = v2_tracks.get(ev)
        if v1_track:
            entry["runtimeV1File"] = f"public/assets/radio/v001/{v1_track['file']}"
            entry["runtimeV1Sha256"] = v1_track["sha256"]
        if v2_track:
            entry["runtimeVersion"] = "v002"
            entry["runtimeFile"] = f"public/assets/radio/v002/{v2_track['file']}"
            entry["runtimeSha256"] = v2_track["sha256"]
            entry["runtimeDurationSec"] = round(float(v2_track["duration"]), 6)

    INDEX_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def verify_vault(require_local: bool = False) -> dict[str, object]:
    """只读核验 docs/无线电音频库/索引.json 与台词规范、运行包及 local-data/ 母本库一致性。"""
    if not INDEX_PATH.is_file():
        raise FileNotFoundError(f"缺少索引文件：{INDEX_PATH}")
    payload = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    if payload.get("schemaVersion") != "radio-vault-v1":
        raise ValueError(f"schemaVersion 非法：{payload.get('schemaVersion')}")
    if payload.get("effectsSource") != EFFECTS_SOURCE_V2:
        raise ValueError(f"effectsSource 须为原创合成 {EFFECTS_SOURCE_V2}：{payload.get('effectsSource')}")

    spec_bytes = SPEC_PATH.read_bytes()
    spec_sha = sha256_bytes(spec_bytes)
    if payload.get("scriptSha256") != spec_sha:
        raise ValueError("docs/无线电音频库/索引.json 与 无线电报话规范.md 的 scriptSha256 不同步")
    spec_rows = parse_spec_rows(spec_bytes)

    entries = payload.get("entries") or []
    if len(entries) != len(spec_rows):
        raise ValueError(f"条目数与台词规范不一致：{len(entries)} != {len(spec_rows)}")

    v1_manifest = json.loads(PUBLIC_RADIO_V1_MANIFEST.read_text(encoding="utf-8")) if PUBLIC_RADIO_V1_MANIFEST.is_file() else {}
    if not PUBLIC_RADIO_V2_MANIFEST.is_file():
        raise FileNotFoundError(f"缺少 v002 运行包清单：{PUBLIC_RADIO_V2_MANIFEST}")
    v2_manifest = json.loads(PUBLIC_RADIO_V2_MANIFEST.read_text(encoding="utf-8"))
    if v2_manifest.get("version") != "v002" or v2_manifest.get("effects") != EFFECTS_SOURCE_V2:
        raise ValueError(f"v002 清单元数据异常：{v2_manifest.get('version')} / {v2_manifest.get('effects')}")
    if v2_manifest.get("scriptSha256") != spec_sha:
        raise ValueError("public/assets/radio/v002/manifest.json 与 无线电报话规范.md 不同步")
    if v1_manifest:
        if v1_manifest.get("version") != "v001" or v1_manifest.get("effects") != "scavenger-synth-v1":
            raise ValueError(f"v001 基线清单元数据异常：{v1_manifest.get('version')} / {v1_manifest.get('effects')}")
        if v1_manifest.get("scriptSha256") != spec_sha:
            raise ValueError("public/assets/radio/v001/manifest.json 与 无线电报话规范.md 不同步")
    v1_tracks = v1_manifest.get("tracks") or {}
    v2_tracks = v2_manifest.get("tracks") or {}

    local_present = LOCAL_DIR.is_dir()
    if require_local and not local_present:
        raise FileNotFoundError(f"缺少本地音频库目录：{LOCAL_DIR}")

    rules = (payload.get("radio") or {}).get("durationRules") or {}
    cat_rules = rules.get("categories") or {}
    verified_local_dry = 0
    verified_v1_runtime = 0
    verified_v2_runtime = 0
    seen_events: set[str] = set()

    for entry in entries:
        event = entry["event"]
        if event in seen_events:
            raise ValueError(f"重复事件条目：{event}")
        seen_events.add(event)
        spec_row = spec_rows.get(event)
        if not spec_row:
            raise ValueError(f"台词规范中缺失事件：{event}")
        for k in ("speaker", "trigger", "english", "chinese"):
            if entry[k] != spec_row[k]:
                raise ValueError(f"事件 {event} 字段 {k} 与台词规范不同步")
        if entry.get("profile") == "report" and entry.get("mixVariant") != "v002":
            raise ValueError(f"战况报告条目须启用 v002 混音变体：{event}")

        rule_key = "selection" if entry["category"] == "selection" else ("report" if entry["profile"] == "report" else "reply")
        cat_rule = cat_rules.get(rule_key)
        if cat_rule:
            if round(entry["dryDurationSec"] * 1000) > int(cat_rule["dry_max_ms"]):
                raise ValueError(f"干声超时长上限：{event} ({entry['dryDurationSec']}s)")
            if round(entry["estimatedRadioDurationSec"] * 1000) > int(cat_rule["radio_max_ms"]):
                raise ValueError(f"电台估算时长超上限：{event} ({entry['estimatedRadioDurationSec']}s)")

        if entry.get("runtimeVersion") == "v002":
            v2_t = v2_tracks.get(event)
            if not v2_t:
                raise ValueError(f"v002 清单缺失事件：{event}")
            expected_v2_rel = f"public/assets/radio/v002/{v2_t['file']}"
            if entry.get("runtimeFile") != expected_v2_rel or entry.get("runtimeSha256") != v2_t["sha256"]:
                raise ValueError(f"v002 索引与清单路径或摘要不一致：{event}")
            rf = ROOT / expected_v2_rel
            if not rf.is_file() or sha256_bytes(rf.read_bytes()) != v2_t["sha256"]:
                raise ValueError(f"v002 运行文件校验失败：{event}")
            verified_v2_runtime += 1

        if entry.get("runtimeV1File"):
            v1_t = v1_tracks.get(event)
            if not v1_t:
                raise ValueError(f"v001 冻结基线清单缺失事件：{event}")
            expected_v1_rel = f"public/assets/radio/v001/{v1_t['file']}"
            if entry.get("runtimeV1File") != expected_v1_rel or entry.get("runtimeV1Sha256") != v1_t["sha256"]:
                raise ValueError(f"v001 冻结基线索引与清单路径或摘要不一致：{event}")
            v1f = ROOT / expected_v1_rel
            if not v1f.is_file() or sha256_bytes(v1f.read_bytes()) != v1_t["sha256"]:
                raise ValueError(f"v001 冻结基线文件校验失败：{event}")
            verified_v1_runtime += 1

        if local_present:
            dry_fp = LOCAL_DIR / entry["dryRelPath"]
            if not dry_fp.is_file():
                raise FileNotFoundError(f"本地音频库缺少干声：{dry_fp}")
            raw = dry_fp.read_bytes()
            if sha256_bytes(raw) != entry["drySha256"] or len(raw) != int(entry["dryBytes"]):
                raise ValueError(f"本地干声摘要或字节数不符：{entry['dryRelPath']}")
            verified_local_dry += 1

    verified_local_voices = 0
    verified_local_effects = 0
    if local_present:
        for v in payload.get("voices") or []:
            vp = LOCAL_DIR / v["dryRelPath"]
            if not vp.is_file() or sha256_bytes(vp.read_bytes()) != v["sha256"]:
                raise ValueError(f"本地声线母版校验失败：{v['dryRelPath']}")
            verified_local_voices += 1
        for eff in payload.get("effects") or []:
            if eff.get("origin") != EFFECTS_SOURCE_V2:
                raise ValueError(f"电台音效 origin 须为 {EFFECTS_SOURCE_V2}：{eff.get('id')}")
            ep = LOCAL_DIR / eff["relPath"]
            if not ep.is_file() or sha256_bytes(ep.read_bytes()) != eff["sha256"]:
                raise ValueError(f"本地自研电台音效校验失败：{eff['relPath']}")
            verified_local_effects += 1

    if verified_v2_runtime != len(ROUND1_EVENTS):
        raise ValueError(f"v002 已校验运行音轨数不匹配：{verified_v2_runtime} != {len(ROUND1_EVENTS)}")
    if v1_tracks and verified_v1_runtime != len(ROUND1_EVENTS):
        raise ValueError(f"v001 冻结基线已校验音轨数不匹配：{verified_v1_runtime} != {len(ROUND1_EVENTS)}")

    return {
        "ok": True,
        "vaultVersion": payload.get("vaultVersion"),
        "effectsSource": payload.get("effectsSource"),
        "entries": len(entries),
        "voices": len(payload.get("voices") or []),
        "effects": len(payload.get("effects") or []),
        "localPresent": local_present,
        "verifiedLocalDry": verified_local_dry,
        "verifiedLocalVoices": verified_local_voices,
        "verifiedLocalEffects": verified_local_effects,
        "verifiedV1Runtime": verified_v1_runtime,
        "verifiedV2Runtime": verified_v2_runtime,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--migrate-from", type=Path, help="从外部无线电制作库迁移干声/母版并生成仓内索引")
    parser.add_argument("--synth-effects", action="store_true", help="重新生成 local-data/无线电音频库/电台音效/ 自研合成音效")
    parser.add_argument("--upgrade-v2", action="store_true", help="原地升级本地电台音效至 scavenger-synth-v2 并同步索引")
    parser.add_argument("--verify", action="store_true", help="只读核验仓内索引、台词规范、v001/v002 运行包与本地干声")
    parser.add_argument("--require-local", action="store_true", help="配合 --verify 要求 local-data/无线电音频库/ 必须存在")
    args = parser.parse_args()

    if args.migrate_from is not None:
        lib_dir = args.migrate_from.resolve()
        payload = migrate_from_external(lib_dir)
        summary = verify_vault(require_local=True)
        print(json.dumps({"migrated": True, "vaultVersion": payload["vaultVersion"], **summary}, ensure_ascii=False))
        return 0

    if args.upgrade_v2:
        payload = upgrade_vault_to_v2()
        print(json.dumps({
            "upgraded": True,
            "vaultVersion": payload["vaultVersion"],
            "effectsSource": payload["effectsSource"],
            "v2Tracks": (payload.get("runtimePackages") or {}).get("v002", {}).get("trackCount", 0),
        }, ensure_ascii=False))
        return 0

    if args.synth_effects:
        LOCAL_DIR.mkdir(parents=True, exist_ok=True)
        records = synthesize_original_effects_wavs(LOCAL_DIR)
        print(json.dumps({"synthesized": len(records), "effectsSource": EFFECTS_SOURCE_V2, "effects": list(records.keys())}, ensure_ascii=False))
        return 0

    summary = verify_vault(require_local=args.require_local)
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
