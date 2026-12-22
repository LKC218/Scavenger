"""从首轮已确认的英文干声离线制作单声道运行包。仅使用项目自制的电台效果。"""
import argparse
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import wave

import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / 'local-data/无线电音频库'
VAULT_INDEX = ROOT / 'docs/无线电音频库/索引.json'
VAULT_TOOL_PATH = ROOT / 'scripts/无线电音频库/整理无线电音频库.py'
OUT_DIRS = {
    'v001': ROOT / 'public/assets/radio/v001',
    'v002': ROOT / 'public/assets/radio/v002',
}
RATE = 48000
EVENTS = {
    '地面载具点选': 'ground', '旋翼点选': 'rotor', '固定翼点选': 'fixed-wing',
    '地面载具前往': 'ground', '旋翼前往': 'rotor', '固定翼前往': 'fixed-wing',
    '旋翼停止': 'rotor-v002', '旋翼到位': 'rotor-v002',
    '空运受理': 'dispatch', '投送完成': 'fixed-wing', '投送区危险': 'dispatch', '低油返航': 'fixed-wing',
}
V2_BY_VERSION = {
    'v001': {'旋翼停止', '旋翼到位', '投送区危险'},
    'v002': {'旋翼停止', '旋翼到位', '空运受理', '投送完成', '投送区危险', '低油返航'},
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def db(level):
    return 10 ** (level / 20)


def samples(ms):
    return round(ms * RATE / 1000)


def original_effects_v1(length):
    """v001 基线使用的初代合成电台音效（保留用于 --version v001 --check 冻结复核）。"""
    rng = np.random.default_rng(5301)

    def noise(n, low, high):
        sos = signal.butter(2, [low, high], 'bandpass', fs=RATE, output='sos')
        x = signal.sosfilt(sos, rng.standard_normal(n))
        return x / np.std(x)

    def key(start, pitch):
        t = np.arange(samples(115)) / RATE
        x = np.zeros_like(t)
        for delay, weight in ((0, 1), (start, 0.53)):
            u = np.maximum(t - delay, 0)
            x += weight * (1 - np.exp(-u * 4500)) * np.exp(-u * 132) * (
                0.17 * noise(len(t), 680, 6200) + 0.24 * np.sin(2 * np.pi * pitch * u))
        return x

    t = np.arange(samples(185)) / RATE
    tone = (1 - np.exp(-t * 500)) * np.exp(-t * 18) * (
        0.139 * np.sin(2 * np.pi * 1080 * t) + 0.035 * np.sin(2 * np.pi * 1620 * t))
    bursts = sum(np.exp(-((t - x) / 0.006) ** 2) for x in (0.013, 0.042, 0.11, 0.121))
    return {'key_on': key(0.019, 940), 'connect_tone': tone,
            'bed': 0.085 * noise(length, 540, 5200),
            'static': 0.22 * bursts * noise(len(t), 760, 4100), 'key_off': key(0.033, 610)}


def _load_v2_effects_arrays():
    """从唯一权威源整理无线电音频库.py 载入 scavenger-synth-v2 波形，避免重复实现。"""
    spec = importlib.util.spec_from_file_location('scv_radio_vault_tool', VAULT_TOOL_PATH)
    if spec is None or spec.loader is None:
        raise ImportError(f'无法加载无线电音频库工具：{VAULT_TOOL_PATH}')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.synthesize_original_effects_v2_arrays()


def mix(dry, row, radio, version='v002', v2_effects=None):
    filt = radio['voice_filter']
    if filt['sample_rate_hz'] != RATE or filt['band_hz'] != [440, 2650]:
        raise ValueError('首轮滤波参数不匹配')
    voice = signal.sosfiltfilt(filt['sos'], signal.resample_poly(dry, 2, 1),
                               padlen=3 * (2 * len(filt['sos']) + 1))
    peak = np.max(np.abs(voice))
    if not peak:
        raise ValueError('人声为空')
    voice *= min(db(filt['peak_dbfs']) / peak, db(filt['target_rms_dbfs']) / np.sqrt(np.mean(voice**2)))
    profile = radio['profiles'][row['profile']]
    levels = profile['effect_gain_db']
    if version == 'v001':
        variant_key = 'v002' if row['event'] in V2_BY_VERSION['v001'] else None
    else:
        variant_key = row.get('mix_variant') if row.get('mix_variant') in radio.get('mix_variants', {}) else None
    boosts = radio['mix_variants'][variant_key][row['profile']] if variant_key else {}
    start = samples(profile['lead_ms'])
    end = start + len(voice)
    output = np.zeros(end + samples(profile['tail_ms']))
    output[start:end] = voice
    effects = original_effects_v1(len(output)) if version == 'v001' else (v2_effects or _load_v2_effects_arrays())

    def add(name, offset, cutoff=None):
        if name not in levels:
            return
        x = effects[name] * db(levels[name] + boosts.get(name, 0))
        if cutoff and offset + len(x) > cutoff:
            x = x[:cutoff - offset].copy()
            n = min(len(x), samples(15))
            x[-n:] *= np.linspace(1, 0, n)
        end_idx = min(len(output), offset + len(x))
        if end_idx > offset:
            output[offset:end_idx] += x[:end_idx - offset]

    add('key_on', samples(radio['key_on_at_ms']))
    add('connect_tone', samples(radio['connect_tone_at_ms']), start - samples(radio['connect_tone_gap_ms']))
    add('static', samples(radio['static_at_ms']), start)
    add('key_off', end + samples(radio['key_off_after_voice_ms']))
    bed = samples(radio['bed_start_at_ms'])
    intro, outro = db(boosts.get('bed_intro', 0)), db(boosts.get('bed_outro', 0))
    envelope = np.interp(np.arange(bed, len(output)),
                         [bed, bed + samples(30), start - samples(30), start, end,
                          end + samples(40), len(output) - samples(40), len(output) - 1],
                         [0, intro, intro, 0.55, 0.55, outro, outro, 0])
    bed_need = len(envelope)
    bed_src = effects['bed']
    if len(bed_src) < bed_need:
        bed_tile = np.tile(bed_src, int(np.ceil(bed_need / len(bed_src))))[:bed_need]
    else:
        bed_tile = bed_src[:bed_need]
    output[bed:] += bed_tile * db(levels['bed']) * envelope
    if not np.isfinite(output).all() or np.max(np.abs(output)) >= 1:
        raise ValueError('混音超限')
    return output


def _normalize_source(lib):
    """兼容读取仓内无线电音频库（radio-vault-v1）或显式传入的外部制作库。"""
    local_idx_path = lib / '索引.json'
    if not local_idx_path.is_file() and lib == LIB and VAULT_INDEX.is_file():
        index = json.loads(VAULT_INDEX.read_text('utf-8-sig'))
        radio_raw = index['radio']
        radio = {
            'voice_filter': radio_raw['voiceFilter'],
            'key_on_at_ms': radio_raw['keyOnAtMs'],
            'connect_tone_at_ms': radio_raw['connectToneAtMs'],
            'connect_tone_gap_ms': radio_raw['connectToneGapMs'],
            'bed_start_at_ms': radio_raw['bedStartAtMs'],
            'static_at_ms': radio_raw['staticAtMs'],
            'key_off_after_voice_ms': radio_raw['keyOffAfterVoiceMs'],
            'mix_variants': radio_raw['mixVariants'],
            'profiles': radio_raw['profiles'],
        }
        rows = []
        assets = {}
        for item in index['entries']:
            rows.append({
                'event': item['event'],
                'speaker': item['speaker'],
                'trigger': item['trigger'],
                'english': item['english'],
                'chinese': item['chinese'],
                'voice': item['voice'],
                'profile': item['profile'],
                'mix_variant': item['mixVariant'] if item.get('mixVariant') in radio_raw.get('mixVariants', {}) else None,
                'dry': item['dryRelPath'],
                'dry_asset': item['drySha256'],
            })
            assets[item['drySha256']] = {
                'path': item['dryRelPath'],
                'bytes': item['dryBytes'],
                'frames': item['frames'],
            }
        return index['scriptSha256'], {r['id'] for r in index['effects']}, rows, assets, radio

    index = json.loads(local_idx_path.read_text('utf-8-sig'))
    return (
        index['script_sha256'],
        {r['id'] for r in index['effects']},
        index['current'],
        index['assets'],
        index['radio'],
    )


def render(lib, version='v002'):
    script_sha, effect_ids, rows, assets, radio = _normalize_source(lib)
    spec = (ROOT / 'docs/音效与渲染/无线电报话规范.md').read_bytes()
    if sha(spec) != script_sha:
        raise ValueError('台词规范与来源索引不同步')
    v2_effects = _load_v2_effects_arrays() if version == 'v002' else None
    expected_effects = set(v2_effects) if v2_effects is not None else set(original_effects_v1(RATE))
    if effect_ids != expected_effects:
        raise ValueError('电台效果位有变化，需复核来源')
    v2_set = V2_BY_VERSION[version]
    tracks, files = {}, {}
    for event, voice in EVENTS.items():
        row, = [r for r in rows if r['event'] == event]
        fields = {key: row[key] for key in ('event', 'speaker', 'trigger', 'english', 'chinese')}
        if version == 'v001':
            variant = 'v002' if event in v2_set else 'v001'
        else:
            variant = row.get('mix_variant') or 'v001'
        if ('| ' + ' | '.join(fields.values()) + ' |' not in spec.decode('utf-8').splitlines()
                or row['voice'] != voice or variant != ('v002' if event in v2_set else 'v001')
                or row['profile'] != ('reply' if event.endswith(('点选', '前往', '停止', '到位')) else 'report')):
            raise ValueError(f'{event} 的台词、声线或混音版本不匹配')
        asset = assets[row['dry_asset']]
        if row['dry'] != asset['path'] or row['dry'] != f'人声/报话/{event}.wav':
            raise ValueError(f'{event} 的干声路径异常')
        raw = (lib / row['dry']).read_bytes()
        if sha(raw) != row['dry_asset'] or len(raw) != asset['bytes']:
            raise ValueError(f'{event} 的干声摘要不符')
        with wave.open(io.BytesIO(raw)) as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()) != (
                    1, 2, 24000, asset['frames']):
                raise ValueError(f'{event} 格式不符')
            dry = np.frombuffer(wav.readframes(wav.getnframes()), '<i2') / 32768
        output = mix(dry, row, radio, version=version, v2_effects=v2_effects)
        stream = io.BytesIO()
        with wave.open(stream, 'wb') as wav:
            wav.setparams((1, 2, RATE, 0, 'NONE', ''))
            wav.writeframes(np.rint(output * 32767).astype('<i2').tobytes())
        data = stream.getvalue()
        digest = sha(data)
        name = digest + '.wav'
        files[name] = data
        tracks[event] = dict(fields, voice=voice, profile=row['profile'], variant=variant, file=name,
                             sha256=digest, drySha256=row['dry_asset'], duration=len(output) / RATE)
        active = np.flatnonzero(np.abs(dry) >= db(-40))
        print(event, voice, variant, f'{len(output) / RATE:.3f}s',
              f'峰值 {20 * np.log10(np.max(np.abs(output))):.2f} dBFS',
              f'干声首尾低于 -40 dBFS {active[0]/24:.0f}/{(len(dry)-1-active[-1])/24:.0f}ms')
    effects_origin = 'scavenger-synth-v1' if version == 'v001' else 'scavenger-synth-v2'
    manifest = dict(version=version, sampleRate=RATE, effects=effects_origin,
                    scriptSha256=sha(spec), tracks=tracks)
    files['manifest.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
    return files


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--library', type=Path, default=LIB)
    parser.add_argument('--version', choices=('v001', 'v002'), default='v002', help='目标运行包版本')
    parser.add_argument('--check', action='store_true', help='只读比对全部音轨和清单')
    args = parser.parse_args()
    out_dir = OUT_DIRS[args.version]
    files = render(args.library, version=args.version)
    for name, data in files.items():
        path = out_dir / name
        if path.exists() or args.check:
            if not path.exists() or path.read_bytes() != data:
                raise ValueError(f'{name} 与已发布版本不同，请另起版本')
    if not args.check:
        out_dir.mkdir(parents=True, exist_ok=True)
        for name, data in files.items():
            if not (out_dir / name).exists():
                with (out_dir / name).open('xb') as handle:
                    handle.write(data)
    print(f'{args.version} 清单 SHA256', sha(files['manifest.json']))
