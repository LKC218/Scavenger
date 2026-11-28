"""生成并独立回读程序化丧尸的离线姿态样本，源批次只读。"""

import argparse
from dataclasses import dataclass
import gzip
import hashlib
import io
import json
from pathlib import Path
import zlib

import numpy as np

import 公共配置 as cfg


C = np.diag(cfg.C_DIAGONAL)
MANIFEST = "样本清单.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


class Batch:
    """读取已核验的解包文件，并记录实际消费的批次内路径和摘要。"""

    def __init__(self, path):
        self.path = path
        self.inputs = {}
        receipt = self.read_json("核验结果.json")
        self.checksums = self.read_json("交付/文件校验.json")
        require(self.inputs["交付/文件校验.json"] == receipt["manifest_sha256"],
                "解包文件校验清单与回执不符")
        self.manifest = self.delivery_json("对象清单.json")
        require(str(self.manifest["build"]) == cfg.BATCH_ID.split("-")[1],
                "指定的目录与冻结批次不符")
        require(set(self.manifest["roles"]) == set(cfg.ROLE_IDS), "源角色清单与 14+1 契约不符")
        self.objects = self.manifest["objects"]

    def read_bytes(self, relative, expected=None):
        relative = Path(relative)
        file = (self.path / relative).resolve()
        require(not relative.is_absolute() and file.is_relative_to(self.path), "批次文件路径越界")
        data = file.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        key = relative.as_posix()
        require(expected is None or expected == digest, f"源摘要不一致：{key}")
        require(self.inputs.setdefault(key, digest) == digest, f"源文件在读取期间变化：{key}")
        return data

    def read_json(self, relative):
        data = self.read_bytes(relative)
        return json.loads(gzip.decompress(data) if Path(relative).suffix == ".gz" else data)

    def delivery_bytes(self, relative):
        return self.read_bytes(Path("交付") / relative, self.checksums[relative]["sha256"])

    def delivery_json(self, relative):
        return json.loads(self.delivery_bytes(relative))

    def fields(self, object_id):
        return self.delivery_json(self.objects[object_id]["fields"])

    def native_roles(self):
        samples = [self.read_json(file) for file in cfg.NATIVE_FILES]
        versions = {sample["unity"] for sample in samples}
        require(len(versions) == 1, "动作源 Unity 版本不一致")
        roles = [role for sample in samples for role in sample["roles"]]
        native = {role["name"]: role for role in roles}
        require(len(roles) == len(native) and set(native) == set(cfg.ROLE_CLIPS),
                "原生动作角色与 14 款蒙皮角色不符")
        return native, versions.pop()


@dataclass
class Mesh:
    renderer: int
    bones: np.ndarray
    rest: np.ndarray
    bind: np.ndarray
    vertices: np.ndarray
    indices: np.ndarray
    weights: np.ndarray

    @property
    def normalized_bind(self):
        return self.bind @ np.linalg.inv(self.rest)


def read_meshes(batch, role, paths):
    """按原生 Transform 路径对齐层级，按 LODGroup 找到网格与骨槽。"""
    def resolve(origin, pointer):
        path_id = str(pointer["m_PathID"])
        edges = role["edges"][origin]
        if pointer["m_FileID"] == 0:
            key = f"{batch.objects[origin]['serialized_file']}:{path_id}"
            require(key in edges, f"预制体缺少本地源引用：{path_id}")
            return key
        key, = [key for key in edges if key.rsplit(":", 1)[1] == path_id]
        return key

    index_by_path = {path: i for i, path in enumerate(paths)}
    require(len(index_by_path) == len(paths) and paths[0] == "", "原生 Transform 路径不唯一")
    nodes = {}
    game_objects = {}
    rest = np.empty((len(paths), 10), dtype=np.float64)
    parents = np.full(len(paths), -1)

    def walk(key, parent=-1, trail=""):
        transform = batch.fields(key)
        go_key = resolve(key, transform["m_GameObject"])
        go = batch.fields(go_key)
        path = "/".join(filter(None, (trail, go["m_Name"]))) if parent >= 0 else ""
        index = index_by_path[path]
        nodes[key] = game_objects[go_key] = index
        parents[index] = parent
        rest[index] = [transform[field][axis] for field, axes in (
            ("m_LocalPosition", "xyz"), ("m_LocalRotation", "xyzw"), ("m_LocalScale", "xyz"),
        ) for axis in axes]
        for child in transform["m_Children"]:
            walk(resolve(key, child), index, path)

    root = role["root"]
    root_transform, = [key for item in batch.fields(root)["m_Component"]
                       if batch.objects[key := resolve(root, item["component"])]["type"] == "Transform"]
    walk(root_transform)
    require(sorted(nodes.values()) == list(range(len(paths)))
            and np.all((parents[1:] >= 0) & (parents[1:] < np.arange(1, len(paths)))),
            "解包层级与原生 Transform 路径或父节点次序不符")
    rest_world = world_matrices(rest, parents)
    group, = [key for key in role["objects"] if batch.objects[key]["type"] == "LODGroup"]
    lods = batch.fields(group)["m_LODs"]
    require(len(lods) == 3, "样本需要三档源网格")
    meshes = []
    for level, lod in enumerate(lods):
        item, = lod["renderers"]
        renderer_id = resolve(group, item["renderer"])
        renderer = batch.fields(renderer_id)
        node = game_objects[resolve(renderer_id, renderer["m_GameObject"])]
        require(paths[node].rsplit("/", 1)[-1] == f"lod_{level}", "源 LOD 节点次序不符")
        bones = np.array([nodes[resolve(renderer_id, bone)] for bone in renderer["m_Bones"]])
        mesh_id = resolve(renderer_id, renderer["m_Mesh"])
        with np.load(io.BytesIO(batch.delivery_bytes(batch.objects[mesh_id]["mesh"]["file"]))) as mesh:
            bind, vertices, indices, weights = (mesh[key] for key in ("bind", "vertices", "indices", "weights"))
        require(0 < len(bones) <= cfg.MAX_BONES and len(set(bones)) == len(bones)
                and bind.shape == (len(bones), 4, 4), f"LOD{level} 蒙皮调色板无效")
        require(vertices.ndim == 2 and vertices.shape[1] == 3
                and weights.shape == indices.shape == (len(vertices), 4)
                and all(np.isfinite(values).all() for values in (bind, vertices, weights))
                and (weights >= 0).all() and np.allclose(weights.sum(axis=1), 1, rtol=0, atol=2e-4)
                and ((indices[weights > 0] >= 0) & (indices[weights > 0] < len(bones))).all(),
                f"LOD{level} 顶点蒙皮数据无效")
        # 权重为零的索引不会参与蒙皮，但 NumPy/GLSL 仍要求合法索引。
        indices = np.where(weights > 0, indices, 0)
        vertices = np.pad(vertices, ((0, 0), (0, 1)), constant_values=1)
        meshes.append(Mesh(node, bones, rest_world[node], bind, vertices, indices, weights))
    return meshes, parents


def rotation_matrix(q):
    x, y, z, w = np.moveaxis(q, -1, 0)
    return np.stack((
        1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w),
        2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w),
        2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y),
    ), axis=-1).reshape((*q.shape[:-1], 3, 3))


def world_matrices(trs, parents):
    """Unity T·R·S，四元数顺序 XYZW，列向量约定。"""
    q = trs[..., 3:7]
    rotation = rotation_matrix(q / np.linalg.norm(q, axis=-1, keepdims=True))
    world = np.zeros((*trs.shape[:-1], 4, 4))
    world[..., :3, :3] = rotation * trs[..., None, 7:10]
    world[..., :3, 3] = trs[..., :3]
    world[..., 3, 3] = 1
    for i, parent in enumerate(parents):
        if parent >= 0:
            world[..., i, :, :] = world[..., parent, :, :] @ world[..., i, :, :]
    return world


@dataclass
class Clip:
    action: str
    source: str
    duration: float
    loop: bool
    times: np.ndarray
    trs: np.ndarray
    checks: list

    def sample(self, times):
        right = np.searchsorted(self.times, times, side="right").clip(1, len(self.times) - 1)
        left = right - 1
        t = ((times - self.times[left]) / (self.times[right] - self.times[left])).clip(0, 1)[:, None, None]
        a, b = self.trs[left], self.trs[right]
        result = (1 - t) * a + t * b
        q0, q1 = a[..., 3:7], b[..., 3:7]
        dot = (q0 * q1).sum(axis=-1, keepdims=True)
        q1 = np.where(dot < 0, -q1, q1)
        angle = np.arccos(np.abs(dot).clip(0, 1))
        denominator = np.sinc(angle / np.pi)
        slerp = ((1 - t) * np.sinc((1 - t) * angle / np.pi) * q0
                 + t * np.sinc(t * angle / np.pi) * q1) / denominator
        result[..., 3:7] = slerp / np.linalg.norm(slerp, axis=-1, keepdims=True)
        return result


def source_data(batch_root, role_id):
    batch = Batch(batch_root)
    native, engine = batch.native_roles()
    roles = {role_id: batch.delivery_json(f"角色清单/{role_id}.json") for role_id in cfg.ROLE_IDS}
    for name, role in roles.items():
        require(role["role"] == name and not role["missing"], f"{name} 源依赖不完整")
        if name in native:
            source = native[name]
            names = {clip["name"] for clip in source["clips"]}
            require(role["counts"]["SkinnedMeshRenderer"] == 3 and source["validAvatar"]
                    and source["prefab"] == role["source"] and len(names) == len(source["clips"])
                    and set(cfg.clip_sources(name).values()) <= names,
                    f"{name} 源角色或动作白名单不符")
        else:
            counts = role["counts"]
            require(counts["Mesh"] == cfg.SWARM_ROLE["sourceMeshes"]
                    and counts["Texture2D"] == cfg.SWARM_ROLE["sourceTextures"]
                    and not counts.get("SkinnedMeshRenderer"), "Swarm 占位源统计不符")
    require(sum(len(cfg.clip_sources(role)) for role in native) == cfg.CORE_CLIP_COUNT
            and not any(cfg.EXCLUDED_CLIPS.intersection(cfg.clip_sources(role).values()) for role in native),
            "核心动作白名单不符")

    native_role = native[role_id]
    paths = native_role["paths"]
    meshes, parents = read_meshes(batch, roles[role_id], paths)
    clips = []
    native_clips = {clip["name"]: clip for clip in native_role["clips"]}
    for action, name in cfg.clip_sources(role_id).items():
        clip = native_clips[name]
        times = np.array([frame["time"] for frame in clip["frames"]])
        trs = np.array([frame["trs"] for frame in clip["frames"]]).reshape(len(times), len(paths), 10)
        # Unity 的 float 帧号 / sampleRate 可能比标称时长短一个 ULP。
        reconstructed = np.minimum(np.arange(len(times), dtype=np.float32) / cfg.NATIVE_HZ,
                                   np.float32(clip["duration"]))
        require(clip["duration"] > 0 and len(times) >= 2 and clip["sampleRate"] == cfg.NATIVE_HZ
                and np.array_equal(times, reconstructed)
                and abs(times[-1] - clip["duration"]) <= np.spacing(np.float32(clip["duration"]))
                and np.all(np.diff(times) > 0)
                and np.isfinite(trs).all(), f"{name} 原生采样时刻或 TRS 无效")
        q = trs[..., 3:7]
        length = np.linalg.norm(q, axis=-1, keepdims=True)
        require(np.all(length > 0), f"{name} 原生四元数无效")
        q /= length
        clips.append(Clip(action, name, clip["duration"], clip["looping"], times, trs, clip["checks"]))
    source = {
        "steamBuild": batch.manifest["build"], "unityFS": batch.manifest["unityfs"],
        "sourceUnity": batch.manifest["unity_engine"], "samplingUnity": engine,
        "unityPy": batch.manifest["unitypy"], "inputs": batch.inputs,
    }
    return source, meshes, parents, clips, paths


def binding_record(lod1, lod2):
    require(set(lod1.bones) == set(lod2.bones), "LOD1 与 LOD2 的骨槽身份集合不一致")
    lookup = {node: i for i, node in enumerate(lod2.bones)}
    remap = np.array([lookup[node] for node in lod1.bones])
    delta = float(np.max(np.abs(lod1.normalized_bind - lod2.normalized_bind[remap])))
    require(delta <= cfg.BIND_ATOL, f"LOD1 重映射后归一绑定差 {delta:.9g} 超出限值")
    return {"nativeSlotOrderMatches": bool(np.array_equal(lod1.bones, lod2.bones)),
            "lod1ToLod2": remap.tolist(), "normalizedBindMaxAbs": delta}


def clip_row(clip, hz, start):
    subdiv = hz // cfg.NATIVE_HZ
    return {
        "id": clip.action, "source": clip.source, "duration": clip.duration, "loop": clip.loop,
        "hz": hz, "subdiv": subdiv, "rowStart": start, "frameCount": (len(clip.times) - 1) * subdiv + 1,
    }


def sample_times(clip, subdiv):
    # 原生关键帧直接成为行起点，余下行在各自区间内等分。
    starts = clip.times[:-1]
    steps = np.diff(clip.times) / subdiv
    intervals = starts[:, None] + steps[:, None] * np.arange(subdiv)
    return np.append(intervals.ravel(), clip.times[-1])


def manifest_base(source, meshes, paths, batch_id, role):
    lod2 = meshes[2]
    if role == cfg.SAMPLE_ROLE:
        require(len(lod2.vertices) == 523 and len(lod2.bones) == 39, "Walker1 LOD2 顶点或骨数不符")
    height_mm = float(np.ptp((lod2.vertices @ lod2.rest.T)[:, 1]) * 1000)
    scale = cfg.REST_SCALES.get(role, 1.0)
    return {
        "schema": cfg.SCHEMA, "version": cfg.VERSION, "cacheKey": cfg.CACHE_KEY,
        "batchId": batch_id, "role": role, "format": cfg.POSE_FORMAT, "encoding": cfg.POSE_ENCODING,
        "width": cfg.POSE_TEXELS_PER_BONE * len(lod2.bones), "boneCount": len(lod2.bones),
        "bonePaths": [paths[index] for index in lod2.bones],
        "restScale": scale, "restHeightMm": height_mm, "limits": cfg.pose_limits(scale, height_mm),
        "binding": binding_record(meshes[1], lod2), "source": source,
    }


def quat_product(a, b):
    xyz = a[..., 3:] * b[..., :3] + b[..., 3:] * a[..., :3] + np.cross(a[..., :3], b[..., :3])
    w = a[..., 3:] * b[..., 3:] - np.sum(a[..., :3] * b[..., :3], axis=-1, keepdims=True)
    return np.concatenate((xyz, w), axis=-1)


def rotation_quat(matrix):
    # 用模最大的四元数分量做除数，避免接近 180° 的除零。
    xx, yy, zz = np.moveaxis(np.diagonal(matrix, axis1=-2, axis2=-1), -1, 0)
    xy = matrix[..., 0, 1] + matrix[..., 1, 0]
    xz = matrix[..., 0, 2] + matrix[..., 2, 0]
    yz = matrix[..., 1, 2] + matrix[..., 2, 1]
    xw = matrix[..., 2, 1] - matrix[..., 1, 2]
    yw = matrix[..., 0, 2] - matrix[..., 2, 0]
    zw = matrix[..., 1, 0] - matrix[..., 0, 1]
    x2, y2, z2, w2 = 1 + xx - yy - zz, 1 - xx + yy - zz, 1 - xx - yy + zz, 1 + xx + yy + zz
    branches = np.stack((
        np.stack((x2, xy, xz, xw), axis=-1), np.stack((xy, y2, yz, yw), axis=-1),
        np.stack((xz, yz, z2, zw), axis=-1), np.stack((xw, yw, zw, w2), axis=-1),
    ), axis=-2)
    at = np.stack((x2, y2, z2, w2), axis=-1).argmax(axis=-1)
    q = np.take_along_axis(branches, at[..., None, None], axis=-2)[..., 0, :]
    return q / np.linalg.norm(q, axis=-1, keepdims=True)


def encode_clip(clip, row, mesh, parents):
    world = world_matrices(clip.sample(sample_times(clip, row["subdiv"])), parents)
    matrices = C @ world[:, mesh.bones] @ mesh.normalized_bind @ C
    rotation = matrices[..., :3, :3]
    rigid = (np.isfinite(matrices).all()
             and np.allclose(rotation.swapaxes(-1, -2) @ rotation, np.eye(3), rtol=0, atol=cfg.RIGID_ATOL)
             and np.allclose(np.linalg.det(rotation), 1, rtol=0, atol=cfg.RIGID_ATOL))
    require(rigid, f"{clip.source} 蒙皮矩阵含非刚体变换")
    qr = rotation_quat(rotation)
    require(np.allclose(rotation_matrix(qr), rotation, rtol=0, atol=cfg.RIGID_ATOL),
            f"{clip.source} 刚体旋转重建失败")
    # 两帧之间的符号变化做累乘，等价于逐骨逐帧对齐已修正的前一帧。
    opposite = np.sum(qr[:-1] * qr[1:], axis=-1) < 0
    signs = np.ones(qr.shape[:-1])
    signs[1:] = np.cumprod(np.where(opposite, -1, 1), axis=0)
    packed_qr = (qr * signs[..., None]).astype(cfg.POSE_DTYPE)
    translation_q = np.concatenate((matrices[..., :3, 3], np.zeros((*qr.shape[:-1], 1))), axis=-1)
    # 实部舍入后，以量化后的旋转重算对偶部并保留实部长度；
    # 回读会对两部施加同一归一化，避免实部舍入误差放大平移。
    packed_qd = (0.5 * quat_product(translation_q, packed_qr.astype(np.float64))).astype(cfg.POSE_DTYPE)
    encoded = np.stack((packed_qr, packed_qd), axis=-2)
    # 同内容的 +0/-0 统一编码，便于跨角色使用精确摘要去重。
    encoded[encoded == 0] = 0
    require(np.isfinite(encoded).all(), f"{clip.source} 姿态编码含非有限值")
    return encoded


def decode_rows(raw, height, bones):
    require(len(raw) == height * bones * 16, "RGBA16F 负载大小与帧数不符")
    dq = np.frombuffer(raw, dtype="<f2").reshape(height, bones, 2, 4).astype(np.float32)
    qr = dq[:, :, 0]
    require(np.isfinite(dq).all() and np.allclose(np.linalg.norm(qr, axis=-1), 1, rtol=0, atol=0.001),
            "RGBA16F 解码含非有限值或无效单位四元数")
    return dq


def decode_transforms(dq, local_index, alpha):
    lo = local_index
    hi = np.minimum(lo + 1, len(dq) - 1)
    a, b = dq[lo], dq[hi]
    opposite = np.sum(a[:, :, 0] * b[:, :, 0], axis=-1) < 0
    b = np.where(opposite[..., None, None], -b, b)
    fraction = alpha.astype(np.float32)[:, None, None, None]
    blended = a * (1 - fraction) + b * fraction
    qr, qd = blended[:, :, 0], blended[:, :, 1]
    inv_len = 1 / np.linalg.norm(qr, axis=-1, keepdims=True)
    qr *= inv_len
    qd *= inv_len
    qd -= np.sum(qr * qd, axis=-1, keepdims=True) * qr
    translation = 2 * quat_product(qd, qr * np.array([-1, -1, -1, 1], dtype=np.float32))[..., :3]
    return np.concatenate((rotation_matrix(qr), translation[..., None]), axis=-1)


def sample_errors(dq, row, clip, sample, mesh, parents):
    times = clip.times
    subdiv = row["subdiv"]
    interval = (np.searchsorted(times, sample, side="right") - 1).clip(0, len(times) - 2)
    fraction = ((sample - times[interval]) / (times[interval + 1] - times[interval])).clip(0, 1)
    frame = interval * subdiv + fraction * subdiv
    lo = frame.astype(int)
    matrices = decode_transforms(dq, lo, frame - lo)
    positions = (mesh.vertices @ mesh.rest.T @ C).astype(np.float32)
    gpu = np.einsum("tvwrc,vc,vw->tvr", matrices[:, mesh.indices], positions,
                    mesh.weights.astype(np.float32), optimize=True)
    # 参考路径直接在 Unity 世界空间蒙皮原始顶点，最后才翻转 X。
    world = world_matrices(clip.sample(sample), parents)
    reference = skin(mesh, world[:, mesh.bones] @ mesh.bind) * C.diagonal()[:3]
    return np.linalg.norm(gpu - reference, axis=-1) * 1000


def measure_clip(dq, row, clip, mesh, parents, limits):
    qr = dq[:, :, 0]
    require(np.all(np.sum(qr[1:] * qr[:-1], axis=-1) >= -0.001), f"{clip.source} 骨槽四元数符号不连续")
    times = sample_times(clip, row["subdiv"])
    require(np.array_equal(times[::row["subdiv"]], clip.times), f"{clip.source} 原生关键帧与纹理行错相")
    native = sample_errors(dq, row, clip, clip.times, mesh, parents)
    baked_midpoints = (times[:-1] + times[1:]) * 0.5
    # 奇数倍频时原生中点已包含在烘焙中点中。
    samples = {"bakedMidpoints": baked_midpoints}
    if row["subdiv"] % 2 == 0:
        samples["nativeMidpoints"] = (clip.times[:-1] + clip.times[1:]) * 0.5
    if clip.loop:
        # 整周期取模得到首帧，单独作为边界核验。
        before = (times[-2] + times[-1]) * 0.5
        after = (times[0] + times[1]) * 0.5
        boundary_times = np.mod([clip.duration + before, clip.duration, clip.duration + after], clip.duration)
    elif clip.action == "death":
        boundary_times = np.minimum([clip.duration, clip.duration + times[1]], clip.duration)
    else:
        boundary_times = []
    errors = np.concatenate([sample_errors(dq, row, clip, sample, mesh, parents).ravel()
                             for sample in samples.values()])
    boundary_error = 0.0
    if len(boundary_times):
        boundary_error = float(sample_errors(dq, row, clip, np.asarray(boundary_times), mesh, parents).max())
    native_max = float(native.max())
    p95, maximum = float(np.percentile(errors, 95)), float(errors.max())
    metrics = {
        "nativeKeyframes": len(clip.times), "nativeKeyframeMaxMm": native_max,
        "interFrame": {"p95Mm": p95, "maxMm": maximum, "vertexComparisons": len(errors)},
        "boundarySamples": len(boundary_times), "boundaryMaxMm": boundary_error,
        "passed": native_max <= limits["nativeKeyframeMaxMm"]
                  and p95 <= limits["p95Mm"] and max(maximum, boundary_error) <= limits["maxMm"],
    }
    return metrics, errors


def bake(args):
    root = cfg.locate_batch(args.batch, args.source_root)
    output = args.out.resolve()
    output_root = cfg.ROOT / cfg.OUTPUT_DIR
    require(output != output_root and output.is_relative_to(output_root), "输出仅允许在当前工作区的独立样本目录")
    require(not output.exists(), "样本目录已存在，请保留原样本并使用独立输出目录")
    rates = cfg.SAMPLE_RATES if args.hz is None else (args.hz,)
    source, meshes, parents, clips, paths = source_data(root, args.role)
    manifest = manifest_base(source, meshes, paths, args.batch, args.role)
    lod2 = meshes[2]
    rows, blocks = [], []
    trials = {}
    height = 0
    for clip in clips:
        attempts = []
        for hz in rates:
            row = clip_row(clip, hz, height)
            payload = encode_clip(clip, row, lod2, parents).tobytes()
            dq = decode_rows(payload, row["frameCount"], len(lod2.bones))
            metrics, _ = measure_clip(dq, row, clip, lod2, parents, manifest["limits"])
            attempts.append({"hz": hz, **metrics})
            if metrics["passed"]:
                break
        require(metrics["passed"] or args.hz is not None, f"{clip.source} 各采样档均超限：{attempts}")
        rows.append(row)
        blocks.append(payload)
        trials[clip.action] = attempts
        height += row["frameCount"]
    raw = b"".join(blocks)
    compressed = zlib.compress(raw, cfg.PAYLOAD_ZLIB_LEVEL)
    digest = hashlib.sha256(raw).hexdigest()
    key = cfg.POSE_KEY_FORMAT.format(sha16=digest[:cfg.POSE_SHA_CHARS])
    manifest["pose"] = {
        "key": key, "height": height, "rawBytes": len(raw), "zlibBytes": len(compressed),
        "rawSHA256": digest, "zlibSHA256": hashlib.sha256(compressed).hexdigest(),
    }
    manifest["clips"] = rows
    manifest["selection"] = "adaptive" if args.hz is None else "debug"
    output.mkdir(parents=True, exist_ok=False)
    (output / key).parent.mkdir()
    (output / key).write_bytes(raw)
    (output / (key + ".zlib")).write_bytes(compressed)
    (output / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {"baked": True, "role": args.role, "width": manifest["width"], "pose": manifest["pose"],
            "clips": rows, "trials": trials}


def verify_bake_mesh(mesh, clips, parents, rest_scale):
    """回读 Unity BakeMesh(false)；固定源批次包含父节点继承的统一缩放。"""
    errors = []
    for clip in clips:
        count = len(clip.times)
        require([check["frame"] for check in clip.checks] == [0, count // 2, count - 1],
                f"{clip.source} 缺少三组原生 BakeMesh 样本")
        for check in clip.checks:
            world = world_matrices(clip.trs[check["frame"]], parents)
            matrices = np.linalg.inv(world[mesh.renderer]) @ world[mesh.bones] @ mesh.bind
            actual = skin(mesh, matrices) * rest_scale
            expected = np.asarray(check["vertices"]).reshape(-1, 3)
            require(actual.shape == expected.shape, f"{clip.source} BakeMesh 顶点数不符")
            maximum = float(np.linalg.norm(actual - expected, axis=-1).max() * 1000)
            errors.append({"clip": clip.action,
                           "frame": check["frame"], "maxMm": maximum})
    require(all(row["maxMm"] <= cfg.BAKE_MESH_MAX_MM for row in errors), f"LOD0 BakeMesh 超出限值：{errors}")
    return {"vertices": len(mesh.vertices), "groups": len(errors),
            "maxMm": max(row["maxMm"] for row in errors), "checks": errors}


def skin(mesh, matrices, vertices=None):
    if vertices is None:
        vertices = mesh.vertices
    return np.einsum("...vwrc,vc,vw->...vr", matrices[..., mesh.indices, :3, :],
                     vertices, mesh.weights, optimize=True)


def verify(args):
    artifact = args.artifact.resolve()
    manifest = json.loads((artifact / MANIFEST).read_text(encoding="utf-8"))
    role = manifest["role"]
    require(manifest["batchId"] == cfg.BATCH_ID and role in cfg.ROLE_CLIPS, "样本批次或角色与当前契约不符")
    source, meshes, parents, clips, paths = source_data(cfg.locate_batch(cfg.BATCH_ID, args.source_root), role)
    expected = manifest_base(source, meshes, paths, cfg.BATCH_ID, role)
    require(all(manifest[key] == value for key, value in expected.items()),
            "样本契约、源摘要或骨骼绑定已变化")
    lod0 = verify_bake_mesh(meshes[0], clips, parents, expected["restScale"])
    pose = manifest["pose"]
    key = pose["key"]
    digest = pose["rawSHA256"]
    require(len(digest) == 64 and all(ch in "0123456789abcdef" for ch in digest)
            and key == cfg.POSE_KEY_FORMAT.format(sha16=digest[:cfg.POSE_SHA_CHARS]), "姿态内容键无效")
    raw = (artifact / key).read_bytes()
    compressed = (artifact / (key + ".zlib")).read_bytes()
    for payload, prefix in ((raw, "raw"), (compressed, "zlib")):
        require(len(payload) == pose[prefix + "Bytes"]
                and hashlib.sha256(payload).hexdigest() == pose[prefix + "SHA256"], "姿态摘要或大小不符")
    require(zlib.decompress(compressed) == raw, "姿态 zlib 内容与原始字节不符")
    dq = decode_rows(raw, pose["height"], expected["boneCount"])
    measurements, errors = [], []
    cursor = 0
    for clip, saved in zip(clips, manifest["clips"], strict=True):
        hz = saved["hz"]
        require(hz in cfg.SAMPLE_RATES, "样本包含不支持的采样率")
        row = clip_row(clip, hz, cursor)
        require(saved == row, "样本帧布局不符")
        end = cursor + row["frameCount"]
        require(end <= len(dq), "片段超出纹理行")
        metrics, inter_errors = measure_clip(dq[cursor:end], row, clip, meshes[2], parents, expected["limits"])
        measurements.append({**row, **metrics})
        errors.append(inter_errors)
        cursor = end
    require(cursor == len(dq), "纹理存在未引用的行")
    inter = np.concatenate(errors)
    return {
        "passed": all(row["passed"] for row in measurements), "role": role,
        "width": expected["width"], "height": pose["height"],
        "rawBytes": pose["rawBytes"], "zlibBytes": pose["zlibBytes"],
        "restScale": expected["restScale"], "restHeightMm": expected["restHeightMm"],
        "limits": expected["limits"], "vertices": len(meshes[2].vertices),
        "nativeKeyframeMaxMm": max(row["nativeKeyframeMaxMm"] for row in measurements),
        "interFrame": {"p95Mm": float(np.percentile(inter, 95)), "maxMm": float(inter.max()),
                       "vertexComparisons": len(inter)},
        "boundaryMaxMm": max(row["boundaryMaxMm"] for row in measurements),
        "lod0BakeMesh": lod0, "lod1Lod2Binding": expected["binding"], "clips": measurements,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    bake_parser = commands.add_parser("bake", help="冻结源摘要并生成离线姿态样本")
    bake_parser.add_argument("--batch", choices=[cfg.BATCH_ID], required=True)
    bake_parser.add_argument("--role", choices=cfg.ROLE_CLIPS, default=cfg.SAMPLE_ROLE)
    bake_parser.add_argument("--hz", type=int, choices=cfg.SAMPLE_RATES, help="固定档位调试，默认逐片段取最低通过档")
    bake_parser.add_argument("--out", type=Path, required=True)
    verify_parser = commands.add_parser("verify", help="读取独立样本并校验骨绑定和顶点误差")
    verify_parser.add_argument("--artifact", type=Path, required=True)
    for command in (bake_parser, verify_parser):
        command.add_argument("--source-root", type=Path, help="只读源批次目录或其父目录")
    args = parser.parse_args()
    try:
        result = bake(args) if args.command == "bake" else verify(args)
    except OSError as error:
        parser.exit(1, f"停止：{error.strerror or type(error).__name__}\n")
    except (ValueError, KeyError, TypeError, zlib.error) as error:
        parser.exit(1, f"停止：{error}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if args.command == "bake" or result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
