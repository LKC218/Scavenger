"""从核验批次编译丧尸网格、外置贴图与自适应姿态，生成本地打包输入。"""

import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile

import numpy as np

import 公共配置 as cfg
import 冻结基线与动作契约 as frozen


RELEASE = "SCAV-29-zombies-v1-1553a05b"
COMPILED = Path("tmp") / RELEASE / "编译载荷.zip"
COMPILED_META = "编译清单.json"
GOLDEN_DIR = cfg.OUTPUT_DIR / "SCAV-28-zombies-v1-1553a05b/DQ-V002-1553a05b-R2"
GOLDEN_SHA = "887e77461322f8a32aec62295787d3cea9d3ad3dff6e1f62745d25f024e6a76d"
CODECS = Path("local-data/tools/网页资源优化/1/node_modules")
require = frozen.require


# 编码进程通过 stdin 接收模块代码和本轮几何，避免落盘未压缩的中间网格。
NODE_ENCODER = r"""
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [modules, delivery] = process.argv.slice(2);
const load = file => import(pathToFileURL(join(modules, file)).href);
const loadCjs = createRequire(join(dirname(modules), 'package.json'));
const sharp = loadCjs('sharp');
const {Document, NodeIO, Logger} = await load('@gltf-transform/core/dist/index.js');
const {ALL_EXTENSIONS, EXTMeshoptCompression, KHRMaterialsEmissiveStrength} =
  await load('@gltf-transform/extensions/dist/index.js');
const {quantize} = await load('@gltf-transform/functions/dist/index.js');
const {MeshoptEncoder} = await load('meshoptimizer/index.js');
const {encodeToKTX2} = await load('ktx2-encoder/dist/node/index.js');
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'meshopt.encoder': MeshoptEncoder});
const sha = data => createHash('sha256').update(data).digest('hex');

function arrayOf(type, encoded) {
  const bytes = Uint8Array.from(Buffer.from(encoded, 'base64'));
  return new type(bytes.buffer);
}

async function encodeMesh({attributes, triangles, material}) {
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.ERROR));
  const buffer = doc.createBuffer();
  const accessor = (type, data) => doc.createAccessor().setType(type).setArray(data).setBuffer(buffer);
  const pbr = doc.createMaterial(material.name).setBaseColorFactor(material.baseColor)
    .setMetallicFactor(material.metallic).setRoughnessFactor(material.roughness)
    .setDoubleSided(material.doubleSided).setAlphaMode(material.alphaMode)
    .setAlphaCutoff(material.alphaCutoff).setEmissiveFactor(material.emissive);
  if (material.emissiveStrength > 1) {
    const extension = doc.createExtension(KHRMaterialsEmissiveStrength);
    pbr.setExtension(extension.extensionName, extension.createEmissiveStrength()
      .setEmissiveStrength(material.emissiveStrength));
  }
  const primitive = doc.createPrimitive().setMaterial(pbr)
    .setIndices(accessor('SCALAR', arrayOf(Uint16Array, triangles)));
  for (const [name, {type, data}] of Object.entries(attributes)) {
    primitive.setAttribute(name, accessor(type, arrayOf(name === 'JOINTS_0' ? Uint8Array : Float32Array, data)));
  }
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
  // 蒙皮权重维持 Float32，避免二次量化更改骨槽影响，UV 超界时由库保留 Float32。
  await doc.transform(quantize({pattern: /^(POSITION|NORMAL|TANGENT|TEXCOORD_0)$/,
    quantizePosition: 16, quantizeNormal: 12, quantizeTexcoord: 14, normalizeWeights: false}));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
    method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
  });
  return Buffer.from(await io.writeBinary(doc)).toString('base64');
}

async function encodeTexture({file, sha256, usage}, size) {
  const png = await readFile(join(delivery, file));
  assert.equal(sha(png), sha256, `源贴图摘要变化：${file}`);
  const srgb = usage === 'color';
  const imageDecoder = async source => {
    let image = sharp(source).toColourspace('srgb').ensureAlpha();
    if (usage !== 'color') {
      // Alpha 在两个线性源中承载数据。先拆包，避免缩放时参与 RGB 预乘。
      const {data, info} = await image.raw().toBuffer({resolveWithObject: true});
      for (let i = 0; i < data.length; i += 4) {
        if (usage === 'orm') {
          const metallic = data[i];
          data[i] = data[i + 1];
          data[i + 1] = 255 - data[i + 3];
          data[i + 2] = metallic;
        } else {
          // Unity 打包法线的 X 来自 R×A，Y 来自 G，Z 在目标尺寸重建。
          data[i] = Math.round(data[i] * data[i + 3] / 255);
        }
        data[i + 3] = 255;
      }
      image = sharp(data, {raw: {width: info.width, height: info.height, channels: 4}});
    }
    const {data, info} = await image.resize(size, size, {fit: 'fill'}).raw()
      .toBuffer({resolveWithObject: true});
    assert.equal(info.channels, 4);
    if (usage === 'normal') {
      for (let i = 0; i < data.length; i += 4) {
        const x = data[i] * 2 / 255 - 1, y = data[i + 1] * 2 / 255 - 1;
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        const length = Math.hypot(x, y, z);
        data[i] = Math.round((x / length + 1) * 127.5);
        data[i + 1] = Math.round((y / length + 1) * 127.5);
        data[i + 2] = Math.round((z / length + 1) * 127.5);
      }
    }
    return {data, width: info.width, height: info.height};
  };
  // Basis WASM 的日志与编码响应使用不同的流。
  const log = console.log;
  console.log = () => {};
  try {
    const encoded = await encodeToKTX2(png, {
      imageDecoder, isUASTC: !srgb, isInputSRGB: srgb, isSetKTX2SRGBTransferFunc: srgb,
      isPerceptual: srgb, isNormalMap: usage === 'normal', generateMipmap: true,
      qualityLevel: 200, needSupercompression: true, enableRDO: !srgb, rdoQualityLevel: 0.75,
      enableDebug: false,
    });
    return Buffer.from(encoded).toString('base64');
  } finally {
    console.log = log;
  }
}

async function compile({models, textures, size}) {
  const result = {models: {}, textures: {}};
  for (const [key, mesh] of Object.entries(models)) result.models[key] = await encodeMesh(mesh);
  for (const [key, texture] of Object.entries(textures)) result.textures[key] = await encodeTexture(texture, size);
  process.stdout.write(JSON.stringify(result));
}
"""


def locate_main_root():
    result = subprocess.run(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
        cwd=cfg.ROOT, capture_output=True, check=True, encoding="utf-8",
    )
    return Path(result.stdout.strip()).resolve().parent


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def resolve_ref(batch, role, origin, pointer, expected_type):
    path_id = str(pointer["m_PathID"])
    edges = role["edges"][origin]
    targets = [key for key in edges if key.rsplit(":", 1)[1] == path_id]
    if pointer["m_FileID"] == 0:
        local = f"{batch.objects[origin]['serialized_file']}:{path_id}"
        targets = [key for key in targets if key == local]
    require(len(targets) == 1 and targets[0] in role["objects"]
            and batch.objects[targets[0]]["type"] == expected_type,
            f"{role['role']} 的 {expected_type} 源引用无法唯一解析：{origin}/{path_id}")
    return targets[0]


def material_data(batch, role, material_id, textures):
    source = batch.fields(material_id)
    saved = source["m_SavedProperties"]
    floats, colors, maps = (dict(saved[key]) for key in ("m_Floats", "m_Colors", "m_TexEnvs"))
    slots = {}
    for slot, usage, candidates in (
        ("baseColorTexture", "color", ("_BaseColorMap", "_MainTex")),
        ("normalTexture", "normal", ("_NormalMap",)),
        ("metallicRoughnessTexture", "orm", ("_MaskMap",)),
        ("emissiveTexture", "color", ("_EmissiveColorMap",)),
    ):
        for name in candidates:
            info = maps.get(name)
            if not info or not info["m_Texture"]["m_PathID"]:
                continue
            require(info["m_Scale"] == {"x": 1, "y": 1} and info["m_Offset"] == {"x": 0, "y": 0},
                    f"{material_id}/{name} 存在尚未支持的源 UV 变换")
            obj = resolve_ref(batch, role, material_id, info["m_Texture"], "Texture2D")
            file = batch.objects[obj]["image"]["file"]
            require(Path(file).suffix == ".png", f"{obj} 缺少核验 PNG")
            digest = batch.checksums[file]["sha256"]
            token = f"{usage}:{digest}"
            if token not in textures:
                batch.delivery_bytes(file)
                textures[token] = {"file": file, "sha256": digest, "usage": usage}
            slots[slot] = token
            break
    require("baseColorTexture" in slots, f"{role['role']} 缺少主材质底色")
    has_mask = "metallicRoughnessTexture" in slots
    if has_mask:
        slots["occlusionTexture"] = slots["metallicRoughnessTexture"]

    def color(names, channels, default):
        value = next((colors[name] for name in names if name in colors), None)
        return [value[channel] for channel in channels] if value is not None else default

    emissive = color(("_EmissiveColor", "_EmissionColor"), "rgb", [0, 0, 0])
    strength = max(1.0, *emissive)
    alpha_clip = floats.get("_AlphaCutoffEnable", 0) != 0
    # HDRP 的 MaskMap 已含金属度、光滑度，保留整段 0–1 通道。
    pbr = {
        "name": source["m_Name"], "baseColor": color(("_BaseColor", "_Color"), "rgba", [1, 1, 1, 1]),
        "metallic": 1.0 if has_mask else floats.get("_Metallic", 0),
        "roughness": 1.0 if has_mask else 1 - floats.get("_Smoothness", 0),
        "doubleSided": floats.get("_DoubleSidedEnable", 0) != 0,
        "alphaMode": "MASK" if alpha_clip else ("BLEND" if floats.get("_SurfaceType", 0) else "OPAQUE"),
        "alphaCutoff": floats.get("_AlphaCutoff", 0.5),
        "emissive": [component / strength for component in emissive], "emissiveStrength": strength,
    }
    return pbr, slots


def normalize_vectors(vectors):
    length = np.linalg.norm(vectors, axis=1, keepdims=True)
    require(np.isfinite(length).all() and (length > 0).all(), "法线或切线方向无效")
    return vectors / length


def mesh_arrays(batch, mesh_id, mesh, remap):
    file = batch.objects[mesh_id]["mesh"]["file"]
    with np.load(io.BytesIO(batch.delivery_bytes(file)), allow_pickle=False) as source:
        triangles = source["triangles"]
        normals = source["normals"]
        tangents = source["tangents"] if "tangents" in source else np.empty(0)
        uv = source["uv0"].copy()
        require(np.array_equal(source["vertices"], mesh.vertices[:, :3])
                and np.array_equal(source["bind"], mesh.bind)
                and np.array_equal(source["weights"], mesh.weights)
                and np.array_equal(np.where(mesh.weights > 0, source["indices"], 0), mesh.indices),
                f"{mesh_id} 网格与冻结源不一致")
        require(np.all(source["material_indices"] == 0), f"{mesh_id} 包含额外子材质")

    count = len(mesh.vertices)
    require(0 < count < 65536 and triangles.ndim == 2 and triangles.shape[1] == 3
            and triangles.size and triangles.min() >= 0 and triangles.max() < count
            and normals.shape == (count, 3) and uv.shape == (count, 2), f"{mesh_id} 网格结构无效")
    transform = frozen.C @ mesh.rest
    axes = transform[:3, :3]
    handedness = float(np.sign(np.linalg.det(axes)))
    require(handedness != 0, f"{mesh_id} 静止矩阵不可逆")
    if handedness < 0:
        triangles = triangles[:, [0, 2, 1]]
    # Unity UV 原点在左下，解包 PNG 的第一行与 glTF UV 的 V=0 对应。
    uv[:, 1] = 1 - uv[:, 1]
    weights = mesh.weights / mesh.weights.sum(axis=1, keepdims=True)
    attributes = {
        "POSITION": (mesh.vertices @ transform.T)[:, :3],
        "NORMAL": normalize_vectors(normals @ np.linalg.inv(axes)),
        "TEXCOORD_0": uv,
        "JOINTS_0": np.where(weights > 0, remap[mesh.indices], 0).astype(np.uint8),
        "WEIGHTS_0": weights,
    }
    if tangents.size:
        require(tangents.shape == (count, 4) and np.isin(tangents[:, 3], [-1, 1]).all(),
                f"{mesh_id} 切线手性无效")
        attributes["TANGENT"] = np.column_stack((normalize_vectors(tangents[:, :3] @ axes.T),
                                                  tangents[:, 3] * handedness))
    require(all(np.isfinite(values).all() for values in attributes.values()), f"{mesh_id} 顶点属性含非有限值")
    return {name: values.astype("u1" if name == "JOINTS_0" else "<f4")
            for name, values in attributes.items()}, triangles.astype("<u2")


def role_meshes(batch, role_id, meshes, binding, textures):
    role = batch.delivery_json(f"角色清单/{role_id}.json")
    group, = [key for key in role["objects"] if batch.objects[key]["type"] == "LODGroup"]
    lods = batch.fields(group)["m_LODs"]
    for level in (1, 2):
        mesh = meshes[level]
        item, = lods[level]["renderers"]
        renderer_id = resolve_ref(batch, role, group, item["renderer"], "SkinnedMeshRenderer")
        renderer = batch.fields(renderer_id)
        mesh_id = resolve_ref(batch, role, renderer_id, renderer["m_Mesh"], "Mesh")
        pointer, = renderer["m_Materials"]
        material_id = resolve_ref(batch, role, renderer_id, pointer, "Material")
        pbr, slots = material_data(batch, role, material_id, textures)
        remap = np.asarray(binding["lod1ToLod2"] if level == 1 else np.arange(len(mesh.bones)))
        attributes, triangles = mesh_arrays(batch, mesh_id, mesh, remap)
        yield level, attributes, triangles, pbr, slots, mesh_id, material_id


def bake_pose(clips, mesh, parents, limits):
    height = 0
    rows, payloads, evidence, inter_errors = [], [], [], []
    for clip in clips:
        trials = []
        for hz in cfg.SAMPLE_RATES:
            row = frozen.clip_row(clip, hz, height)
            payload = frozen.encode_clip(clip, row, mesh, parents).tobytes()
            decoded = frozen.decode_rows(payload, row["frameCount"], len(mesh.bones))
            metrics, errors = frozen.measure_clip(decoded, row, clip, mesh, parents, limits)
            trials.append({"hz": hz, **metrics})
            if metrics["passed"]:
                break
        require(metrics["passed"], f"{clip.source} 所有采样档均超限：{trials}")
        height += row["frameCount"]
        rows.append(row)
        payloads.append(payload)
        evidence.append({"id": clip.action, "trials": trials})
        inter_errors.append(errors)
    selected = [clip["trials"][-1] for clip in evidence]
    combined = np.concatenate(inter_errors)
    summary = {
        "nativeKeyframeMaxMm": max(row["nativeKeyframeMaxMm"] for row in selected),
        "interFrame": {"p95Mm": float(np.percentile(combined, 95)), "maxMm": float(combined.max()),
                       "vertexComparisons": int(combined.size)},
        "boundaryMaxMm": max(row["boundaryMaxMm"] for row in selected),
        "clips": evidence,
    }
    return b"".join(payloads), rows, height, summary


def content_key(payloads, raw, format_string):
    key = format_string.format(sha16=sha256(raw)[:16])
    require(payloads.setdefault(key, raw) == raw, f"内容短键冲突：{key}")
    return key


def check_golden(main, raw, width, height):
    require((width, height, len(raw), sha256(raw)) == (78, 567, 353808, GOLDEN_SHA),
            "Walker1 姿态与冻结尺寸或摘要不符")
    require(raw == (main / GOLDEN_DIR / cfg.POSE_KEY_FORMAT.format(sha16=GOLDEN_SHA[:16])).read_bytes(),
            "Walker1 姿态与冻结样本字节不一致")


def encode_base64(array):
    return base64.b64encode(array.tobytes()).decode("ascii")


def triangle_digest(triangles):
    # Meshopt 三角编码允许同一面的循环旋转，保留面顺序与绕序。
    values = triangles.astype(np.uint64)
    codes = (values << 32) | (np.roll(values, -1, axis=1) << 16) | np.roll(values, -2, axis=1)
    rotations = (codes.argmin(axis=1)[:, None] + np.arange(3)) % 3
    return sha256(np.take_along_axis(triangles, rotations, axis=1).tobytes())


def compile_roles(batch_root, main, readback=None):
    batch = frozen.Batch(batch_root)
    models, textures, payloads, roles, evidence, pose_shapes = {}, {}, {}, [], {}, {}
    for role_id in cfg.ROLE_CLIPS:
        source, meshes, parents, clips, paths = frozen.source_data(batch_root, role_id)
        manifest = frozen.manifest_base(source, meshes, paths, cfg.BATCH_ID, role_id)
        lod2 = meshes[2]
        reference = frozen.verify_bake_mesh(meshes[0], clips, parents, manifest["restScale"])
        raw, rows, height, errors = bake_pose(clips, lod2, parents, manifest["limits"])
        width = manifest["width"]
        pose_key = content_key(payloads, raw, cfg.POSE_KEY_FORMAT)
        require(pose_shapes.setdefault(pose_key, (width, height)) == (width, height), "共享姿态尺寸不一致")
        if role_id == cfg.SAMPLE_ROLE:
            check_golden(main, raw, width, height)
        if readback is not None:
            require(raw == base64.b64decode(readback["poses"][pose_key], validate=True),
                    f"{role_id} 归档姿态与原生动作重新烘焙的字节不一致")

        record = {"id": role_id, "kind": "skinned", "renderable": True, "boneCount": len(lod2.bones),
                  "restScale": manifest["restScale"], "restHeightMm": manifest["restHeightMm"],
                  "lods": [], "pose": {"key": pose_key, "format": cfg.POSE_FORMAT, "encoding": cfg.POSE_ENCODING,
                                       "width": width, "height": height},
                  "clips": rows, "aliases": cfg.ROLE_ALIASES.get(role_id, {})}
        proofs = {}
        for level, attributes, triangles, pbr, slots, mesh_id, material_id in role_meshes(
                batch, role_id, meshes, manifest["binding"], textures):
            key = cfg.LOD_KEY_FORMAT.format(role=role_id, level=level)
            record["lods"].append({"level": level, "key": key, "materials": [slots]})
            position = attributes["POSITION"].astype(np.float64)
            if level == 2:
                record["bounds"] = {"min": position.min(axis=0).tolist(), "max": position.max(axis=0).tolist()}
            fingerprint = {"JOINTS_0": sha256(attributes["JOINTS_0"].tobytes()),
                           "WEIGHTS_0": sha256(attributes["WEIGHTS_0"].tobytes()),
                           "indices": triangle_digest(triangles)}
            proofs[key] = {"meshObject": mesh_id, "materialObject": material_id, "vertices": len(position),
                           "triangles": len(triangles), "fingerprint": fingerprint}
            if readback is not None:
                observed = readback["models"][key]
                differences = [name for name, digest in fingerprint.items() if observed["fingerprint"].get(name) != digest]
                require(not differences, f"{key} 解码属性与源不符：{', '.join(differences)}")
                require(observed["material"] == pbr, f"{key} GLB 材质参数与源不符")
                position_delta = verify_attributes(key, attributes, observed["attributes"])
                proofs[key]["positionErrorMaxMm"] = position_delta
            else:
                models[key] = {"attributes": {name: {"type": f"VEC{value.shape[1]}", "data": encode_base64(value)}
                                              for name, value in attributes.items()},
                               "triangles": encode_base64(triangles), "material": pbr}
        roles.append(record)
        evidence[role_id] = {"binding": manifest["binding"], "limits": manifest["limits"],
                             "poseError": errors, "lod0BakeMeshMaxMm": reference["maxMm"], "models": proofs}
        print(f"{role_id}：{width}×{height}，{'/'.join(str(row['hz']) for row in rows)} Hz", file=sys.stderr)

    require(len(payloads) == 12 and sum(len(row["clips"]) for row in roles) == cfg.CORE_CLIP_COUNT,
            "姿态去重数量或动作数量与冻结契约不符")
    roles.append(cfg.SWARM_ROLE)
    provenance = {key: value for key, value in source.items() if key != "inputs"}
    return roles, evidence, provenance, models, textures, payloads


def verify_attributes(key, expected, observed):
    require(set(observed) == (set(expected) - {"JOINTS_0", "WEIGHTS_0"}), f"{key} 解码顶点属性缺失")
    position_delta = 0.0
    for name, encoded in observed.items():
        reference = expected[name]
        decoded = np.frombuffer(base64.b64decode(encoded, validate=True), dtype="<f4").reshape(reference.shape)
        if name == "POSITION":
            position_delta = float(np.linalg.norm(decoded - reference, axis=1).max()) * 1000
            require(position_delta <= 0.2, f"{key} 位置量化误差 {position_delta:.6f} mm 超限")
        else:
            limit = 1e-4 if name == "TEXCOORD_0" else 1e-3
            require(np.max(np.abs(decoded - reference)) <= limit, f"{key} {name} 量化误差超限")
    return position_delta


def compile_assets(batch_root, main):
    roles, evidence, source, models, textures, payloads = compile_roles(batch_root, main)
    request = {"models": models, "textures": textures, "size": cfg.TEXTURE_SIZE}
    with subprocess.Popen(
        ["node", "--input-type=module", "-", str(main / CODECS), str(batch_root / "交付")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    ) as process:
        output, _ = process.communicate(NODE_ENCODER.encode() + b"\nawait compile(" + json_bytes(request) + b");\n")
        require(process.returncode == 0, f"Node 编码失败，退出码 {process.returncode}")
    encoded = json.loads(output)
    require(set(encoded["models"]) == set(models) and set(encoded["textures"]) == set(textures),
            "Node 编码器返回的资源集合不符")
    payloads.update({key: base64.b64decode(value, validate=True) for key, value in encoded["models"].items()})
    texture_keys, texture_sources = {}, {}
    for token, value in encoded["textures"].items():
        raw = base64.b64decode(value, validate=True)
        key = content_key(payloads, raw, cfg.TEXTURE_KEY_FORMAT)
        texture_keys[token] = key
        texture_sources.setdefault(key, []).append(textures[token])
    for role in roles:
        for lod in role["lods"]:
            lod["materials"] = [{slot: texture_keys[token] for slot, token in lod["materials"][0].items()}]

    metadata = {"roles": roles, "source": source, "evidence": evidence, "textures": texture_sources,
                "sha256": {key: sha256(raw) for key, raw in payloads.items()}}
    destination = main / COMPILED
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, suffix=".part", delete=False) as output_file:
        pending = Path(output_file.name)
    try:
        with ZipFile(pending, "w") as archive:
            archive.writestr(COMPILED_META, json_bytes(metadata))
            for key, raw in payloads.items():
                archive.writestr(key, raw)
        pending.replace(destination)
    finally:
        pending.unlink(missing_ok=True)
    print(f"编译完成：{len(models)} GLB，{len(texture_sources)} KTX2，12 份姿态，{COMPILED.as_posix()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-stream", action="store_true", help="从 stdin 回读归档解码结果，与原始批次核对")
    args = parser.parse_args()
    main_root = locate_main_root()
    batch_root = cfg.locate_batch(cfg.BATCH_ID, main_root / cfg.BATCH_DIR)
    if args.verify_stream:
        readback = json.load(sys.stdin.buffer)
        roles, evidence, _, _, textures, _ = compile_roles(batch_root, main_root, readback)
        print(json.dumps({"roles": roles, "evidence": evidence, "textureSources": textures}, ensure_ascii=True,
                         allow_nan=False))
    else:
        compile_assets(batch_root, main_root)


if __name__ == "__main__":
    main()
