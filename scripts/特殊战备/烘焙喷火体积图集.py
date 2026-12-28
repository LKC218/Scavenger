"""离线烘焙 ZHONGYA-04 写实凝固汽油喷火 8x8 多通道体积火焰序列帧图集。

输出：
  public/assets/vfx-flamethrower/napalm_flame_atlas.png (1024x1024 RGBA, 8x8=64 帧, 128x128/帧)
    - R: 3D 光线步进积分黑体核心热度 Heat ∈ [0, 1]（含无散度 Curl 剪切炽热细丝）
    - G: 外缘未燃凝油炭烟丝带掩码 Soot ∈ [0, 1]（赋予真实火焰暗红/黑烟反差，告别糖果橙）
    - B: 高频脊状撕裂溶解掩码 Wispy ∈ [0, 1]（用于末段火舌拉丝与碎片化消散）
    - A: 体积透射率 Alpha ∈ [0, 1]（边缘留白 >= 8px，零方框裁切）

特点：
  - 64 帧严格时间周期无缝循环（时间相位沿 3D 周期噪声环面平滑平流），喷火射流与残火可无接缝循环播放。
  - 纯 Python + NumPy + Pillow，确定性固定种子，零外部 DCC 依赖。
"""

from __future__ import annotations

import json
import math
import time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "assets" / "vfx-flamethrower"
OUT_PNG = OUT_DIR / "napalm_flame_atlas.png"

GRID_COLS = 8
GRID_ROWS = 8
TOTAL_FRAMES = GRID_COLS * GRID_ROWS
CELL_SIZE = 128
ATLAS_SIZE = CELL_SIZE * GRID_COLS
VOL_GRID = 48
RAY_STEPS = 28
MAX_R2D = 0.89
SEED = 20260417


def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def make_periodic_fbm(rng: np.random.Generator, freqs: tuple[int, ...], weights: tuple[float, ...], g: int) -> np.ndarray:
    """在频域合成严格三轴周期、零接缝的 3D fBm 标量体场。"""
    k = np.fft.fftfreq(g) * g
    kx, ky, kz = np.meshgrid(k, k, k, indexing="ij")
    kr = np.sqrt(kx * kx + ky * ky + kz * kz)

    acc = np.zeros((g, g, g), dtype=np.float32)
    for freq, weight in zip(freqs, weights):
        phase = rng.uniform(0.0, 2.0 * math.pi, size=(g, g, g))
        amp = np.exp(-0.5 * ((kr - freq) / max(1.0, freq * 0.42)) ** 2)
        amp[0, 0, 0] = 0.0
        spec = amp * np.exp(1j * phase)
        field = np.fft.ifftn(spec).real.astype(np.float32)
        std = float(np.std(field))
        if std > 1e-8:
            field /= std
        acc += field * weight

    acc -= float(np.mean(acc))
    std = float(np.std(acc))
    if std > 1e-8:
        acc /= std
    return acc.astype(np.float32)


def central_grad_3d(field: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    step = 2.0 / field.shape[0]
    dx = (np.roll(field, -1, axis=0) - np.roll(field, 1, axis=0)) / (2.0 * step)
    dy = (np.roll(field, -1, axis=1) - np.roll(field, 1, axis=1)) / (2.0 * step)
    dz = (np.roll(field, -1, axis=2) - np.roll(field, 1, axis=2)) / (2.0 * step)
    return dx.astype(np.float32), dy.astype(np.float32), dz.astype(np.float32)


def sample_periodic_trilinear(vol: np.ndarray, ux: np.ndarray, uy: np.ndarray, uz: np.ndarray) -> np.ndarray:
    """输入归一化周期坐标 u ∈ R（1.0 对应一个完整体周期），三线性插值采样。"""
    g = vol.shape[0]
    px = np.mod(ux * g, g)
    py = np.mod(uy * g, g)
    pz = np.mod(uz * g, g)

    x0 = np.floor(px).astype(np.int32) % g
    y0 = np.floor(py).astype(np.int32) % g
    z0 = np.floor(pz).astype(np.int32) % g
    x1 = (x0 + 1) % g
    y1 = (y0 + 1) % g
    z1 = (z0 + 1) % g

    fx = (px - np.floor(px)).astype(np.float32)
    fy = (py - np.floor(py)).astype(np.float32)
    fz = (pz - np.floor(pz)).astype(np.float32)

    c00 = vol[x0, y0, z0] * (1.0 - fx) + vol[x1, y0, z0] * fx
    c10 = vol[x0, y1, z0] * (1.0 - fx) + vol[x1, y1, z0] * fx
    c01 = vol[x0, y0, z1] * (1.0 - fx) + vol[x1, y0, z1] * fx
    c11 = vol[x0, y1, z1] * (1.0 - fx) + vol[x1, y1, z1] * fx

    c0 = c00 * (1.0 - fy) + c10 * fy
    c1 = c01 * (1.0 - fy) + c11 * fy
    return c0 * (1.0 - fz) + c1 * fz


def precompute_volumes(seed: int) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(seed)
    n_low = make_periodic_fbm(rng, (2, 4, 7), (0.52, 0.32, 0.16), VOL_GRID)
    n_hi = make_periodic_fbm(rng, (5, 9, 14), (0.48, 0.34, 0.18), VOL_GRID)
    n_ridge = 1.0 - np.abs(make_periodic_fbm(rng, (3, 6, 11), (0.50, 0.32, 0.18), VOL_GRID) * 0.55)
    n_ridge = np.clip(n_ridge, 0.0, 1.0).astype(np.float32)

    # 无散度 3D Curl 涡旋速度场，还原凝固汽油燃烧时的剪切翻卷火舌
    psi_x = make_periodic_fbm(rng, (2, 4, 6), (0.58, 0.28, 0.14), VOL_GRID)
    psi_y = make_periodic_fbm(rng, (2, 4, 6), (0.58, 0.28, 0.14), VOL_GRID)
    psi_z = make_periodic_fbm(rng, (2, 4, 6), (0.58, 0.28, 0.14), VOL_GRID)

    _, dpx_dy, dpx_dz = central_grad_3d(psi_x)
    dpy_dx, _, dpy_dz = central_grad_3d(psi_y)
    dpz_dx, dpz_dy, _ = central_grad_3d(psi_z)

    curl_x = dpz_dy - dpy_dz
    curl_y = dpx_dz - dpz_dx
    curl_z = dpy_dx - dpx_dy

    for comp in (curl_x, curl_y, curl_z):
        std = float(np.std(comp))
        if std > 1e-8:
            comp /= std

    return {
        "n_low": n_low,
        "n_hi": n_hi,
        "n_ridge": n_ridge,
        "curl_x": curl_x.astype(np.float32),
        "curl_y": curl_y.astype(np.float32),
        "curl_z": curl_z.astype(np.float32),
    }


def bake_napalm_flame_atlas(seed: int = SEED) -> tuple[np.ndarray, dict[str, float]]:
    t0 = time.perf_counter()
    vols = precompute_volumes(seed)
    t_vol = time.perf_counter() - t0

    # Three.js flipY=true 下 PNG 顶行为 +Y（火舌向上/前舔舐），底行为 -Y（火焰根部）
    lin = (np.arange(CELL_SIZE, dtype=np.float32) + 0.5) / CELL_SIZE * 2.0 - 1.0
    gx2, gy2 = np.meshgrid(lin, -lin, indexing="xy")
    idx_1d = np.arange(CELL_SIZE, dtype=np.float32)
    ix2, iy2 = np.meshgrid(idx_1d, idx_1d, indexing="xy")
    r2d_grid = np.sqrt(gx2 * gx2 + gy2 * gy2).astype(np.float32)

    active_mask = r2d_grid <= MAX_R2D
    px_act = gx2[active_mask]
    py_act = gy2[active_mask]
    ix_act = ix2[active_mask]
    iy_act = iy2[active_mask]
    r2d_act = r2d_grid[active_mask]
    m_pix = px_act.shape[0]

    # Front-to-Back 步进 z: +0.76 -> -0.76 + 确定性 R2 黄金比子步抖动消除切片台地
    z_steps = np.linspace(0.76, -0.76, RAY_STEPS, dtype=np.float32)
    dz = float(abs(z_steps[1] - z_steps[0]))
    r2_hash = np.mod(ix_act * 0.7548776662466927 + iy_act * 0.5698402909980532, 1.0).astype(np.float32)
    z_jitter = (r2_hash - 0.5) * dz

    sx = np.broadcast_to(px_act[:, None], (m_pix, RAY_STEPS))
    sy = np.broadcast_to(py_act[:, None], (m_pix, RAY_STEPS))
    sz = z_steps[None, :] + z_jitter[:, None]

    # 火焰包络几何：底部偏圆厚实（y < 0），上部收尖拉丝成舔舐火舌（y > 0）
    y_norm = np.clip((sy + 0.85) / 1.70, 0.0, 1.0)
    taper_x = 1.0 / (0.64 + 0.52 * (1.0 - y_norm) ** 0.75)  # 底部宽，顶部收窄
    radial_env = np.sqrt((sx * taper_x) ** 2 + ((sy + 0.08) * 1.05) ** 2 + (sz * 1.18) ** 2)
    # 边缘安全羽化，确保 128x128 格内四周 >= 8px 零截断
    safe_ring = 1.0 - smoothstep(0.76, MAX_R2D, r2d_act)

    atlas = np.zeros((ATLAS_SIZE, ATLAS_SIZE, 4), dtype=np.uint8)

    n_low = vols["n_low"]
    n_hi = vols["n_hi"]
    n_ridge = vols["n_ridge"]
    curl_x = vols["curl_x"]
    curl_y = vols["curl_y"]
    curl_z = vols["curl_z"]

    mean_alpha_acc = 0.0
    mean_heat_acc = 0.0

    for frame in range(TOTAL_FRAMES):
        # 严格周期相位 u_t ∈ [0, 1)，保证第 63 帧 -> 第 0 帧零跳变
        u_t = frame / float(TOTAL_FRAMES)
        ang_t = u_t * 2.0 * math.pi
        col = frame % GRID_COLS
        row = frame // GRID_COLS

        # 周期上升平流（沿 -Y 采样 = 火焰向上/前方高速推进）+ 环形 Z 涡旋相位，确保严格时间循环
        adv_y = -u_t * 1.0
        adv_z = 0.22 * math.sin(ang_t)
        adv_x = 0.14 * math.cos(ang_t)

        # 1) 一阶 Curl 速度场采样 -> 对采样坐标做无散度卷曲畸变
        cu_x = sx * 0.42 + 0.5 + adv_x * 0.5
        cu_y = sy * 0.42 + 0.5 + adv_y
        cu_z = sz * 0.42 + 0.5 + adv_z

        vx = sample_periodic_trilinear(curl_x, cu_x, cu_y, cu_z)
        vy = sample_periodic_trilinear(curl_y, cu_x, cu_y, cu_z)
        vz = sample_periodic_trilinear(curl_z, cu_x, cu_y, cu_z)

        # 越靠近火舌中上部，剪切卷曲越强，撕出真实的尖锐火焰舌头与飞离火丝
        curl_amp = (0.11 + 0.17 * y_norm) * (0.75 + 0.25 * math.sin(ang_t + 0.6))
        wx = sx + vx * curl_amp
        wy = sy + vy * curl_amp * 1.15
        wz = sz + vz * curl_amp

        # 2) 多频 3D 湍流 + 脊状炽热细丝采样
        low_v = sample_periodic_trilinear(n_low, wx * 0.48 + 0.5, wy * 0.48 + 0.5 + adv_y, wz * 0.48 + 0.5 + adv_z)
        hi_v = sample_periodic_trilinear(n_hi, wx * 0.92 + 0.5 - adv_x, wy * 0.92 + 0.5 + adv_y * 2.0, wz * 0.92 + 0.5 - adv_z)
        ridge_v = sample_periodic_trilinear(n_ridge, wx * 0.72 + 0.5 + adv_x, wy * 0.72 + 0.5 + adv_y * 2.0, wz * 0.72 + 0.5 + adv_z)

        # 3) 构造 3D 火焰密度场（带清晰剪切火舌轮廓）
        warp_dist = radial_env - low_v * (0.20 + 0.14 * y_norm) - hi_v * 0.085
        # 上半部额外叠加脊状火焰舔舐丝，还原真实喷火器的锯齿状拉丝火舌
        lick_boost = np.clip((ridge_v - 0.52) * 0.42, 0.0, 0.28) * smoothstep(0.20, 0.88, y_norm)
        density = np.clip((0.76 - warp_dist + lick_boost) * 2.45, 0.0, 1.8)

        # 4) 局部温度（核心 + 脊状炽丝高温；外缘与顶部降温）
        core_temp = np.clip((0.70 - radial_env) * 1.55 + (ridge_v - 0.35) * 0.72 + low_v * 0.22 - y_norm * 0.18, 0.0, 1.0)
        # 5) 未燃凝固汽油外缘黑烟丝带（在火焰外层与顶部剪切涡旋中富集）
        shell_band = smoothstep(0.32, 0.74, radial_env) * (1.0 - smoothstep(0.76, 1.02, radial_env))
        soot_local = np.clip(shell_band * (0.55 + 0.45 * y_norm) * np.clip(0.55 - low_v * 0.45 + hi_v * 0.35, 0.0, 1.2), 0.0, 1.0)
        # 6) 高频拉丝溶解场
        wispy_local = np.clip(ridge_v * 0.68 + (hi_v * 0.28 + 0.5) * 0.32, 0.0, 1.0)

        # Front-to-Back 体积积分
        sigma = density * 2.85 * dz
        step_alpha = 1.0 - np.exp(-sigma)
        # 累积透射率 T[k] = prod_{j < k} (1 - step_alpha[j])
        one_minus = np.clip(1.0 - step_alpha, 1e-5, 1.0)
        trans = np.ones_like(one_minus)
        trans[:, 1:] = np.cumprod(one_minus[:, :-1], axis=1)
        weights = trans * step_alpha

        alpha_out = np.clip(np.sum(weights, axis=1) * safe_ring, 0.0, 1.0)
        w_sum = np.maximum(1e-5, np.sum(weights, axis=1))
        heat_out = np.clip(np.sum(weights * core_temp, axis=1) / w_sum, 0.0, 1.0)
        soot_out = np.clip(np.sum(weights * soot_local, axis=1) / w_sum, 0.0, 1.0)
        wispy_out = np.clip(np.sum(weights * wispy_local, axis=1) / w_sum, 0.0, 1.0)

        # 轻微伽马锐化，让火焰内部亮暗纹理在 540p 下依然锐利可读
        heat_out = np.power(heat_out, 0.88)
        alpha_out = np.power(alpha_out, 0.92)

        cell = np.zeros((CELL_SIZE, CELL_SIZE, 4), dtype=np.uint8)
        cell_r = np.zeros((CELL_SIZE, CELL_SIZE), dtype=np.float32)
        cell_g = np.zeros((CELL_SIZE, CELL_SIZE), dtype=np.float32)
        cell_b = np.full((CELL_SIZE, CELL_SIZE), 0.5, dtype=np.float32)
        cell_a = np.zeros((CELL_SIZE, CELL_SIZE), dtype=np.float32)

        cell_r[active_mask] = heat_out
        cell_g[active_mask] = soot_out
        cell_b[active_mask] = wispy_out
        cell_a[active_mask] = alpha_out

        cell[:, :, 0] = np.clip(np.round(cell_r * 255.0), 0, 255).astype(np.uint8)
        cell[:, :, 1] = np.clip(np.round(cell_g * 255.0), 0, 255).astype(np.uint8)
        cell[:, :, 2] = np.clip(np.round(cell_b * 255.0), 0, 255).astype(np.uint8)
        cell[:, :, 3] = np.clip(np.round(cell_a * 255.0), 0, 255).astype(np.uint8)

        y0 = row * CELL_SIZE
        x0 = col * CELL_SIZE
        atlas[y0 : y0 + CELL_SIZE, x0 : x0 + CELL_SIZE] = cell

        mean_alpha_acc += float(np.mean(alpha_out))
        mean_heat_acc += float(np.mean(heat_out[alpha_out > 0.15])) if np.any(alpha_out > 0.15) else 0.0

    elapsed = time.perf_counter() - t0
    stats = {
        "seed": seed,
        "frames": TOTAL_FRAMES,
        "atlas_size": ATLAS_SIZE,
        "cell_size": CELL_SIZE,
        "noise_sec": round(t_vol, 3),
        "total_sec": round(elapsed, 3),
        "mean_alpha": round(mean_alpha_acc / TOTAL_FRAMES, 4),
        "mean_core_heat": round(mean_heat_acc / TOTAL_FRAMES, 4),
    }
    return atlas, stats


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    atlas, stats = bake_napalm_flame_atlas(SEED)
    Image.fromarray(atlas, mode="RGBA").save(OUT_PNG, format="PNG", optimize=True)
    stats["output_bytes"] = OUT_PNG.stat().st_size
    stats["output_path"] = str(OUT_PNG.relative_to(ROOT).as_posix())
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
