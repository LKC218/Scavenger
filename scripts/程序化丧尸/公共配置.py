"""zombies-v1 的归档、角色、动作与姿态契约。"""

from pathlib import Path
import re
from struct import Struct
import subprocess


ROOT = Path(__file__).resolve().parents[2]
BATCH_ID = "BA-26627577-001"
BATCH_DIR = Path("local-data/断箭/批次")
OUTPUT_DIR = Path("local-data/程序化丧尸")
NATIVE_DIR = Path("Blender场景-V001-01a2023f")
NATIVE_FILES = (
    NATIVE_DIR / "原生动作-其余十三款.json.gz",
    NATIVE_DIR / "原生动作-装甲样本.json",
)

SCHEMA = "zombies-v1"
VERSION = 1
CACHE_KEY = "scv-zom-archive-v1"
ASSET_PREFIX = "/zombies-v1/"
INDEX_FILE = "zombies-index.scvi"
INDEX_MAGIC = b"SCVI"
INDEX_HEADER = Struct("<4sIIIII")
INDEX_ENTRY = Struct("<6I")
INDEX_FLAGS = 1
INDEX_MAX_BYTES = 16 * 1024
ARCHIVE_MAGIC = b"SCVZ"
ARCHIVE_HEADER = Struct("<4sIII")
ARCHIVE_ALIGNMENT = 8
ARCHIVES = {0: "zombies-core.scvzom", 1: "zombies-detail.scvzom"}
KIND_LOD1 = 1
KIND_LOD2 = 2
KIND_KTX2 = 10
KIND_POSE = 20
FLAG_ZLIB = 0x80
SHARED_ROLE_INDEX = 0xFFFFFFFF
TEXTURE_SIZE = 256
TEXTURE_SHA_CHARS = 16
LOD_KEY_FORMAT = "models/{role}/lod{level}.glb"
POSE_KEY_FORMAT = "poses/{sha16}.rgba16f"
POSE_SHA_CHARS = 16
TEXTURE_KEY_FORMAT = "tex/{sha16}.ktx2"
PAYLOAD_ZLIB_LEVEL = 6

C_DIAGONAL = (-1, 1, 1, 1)
POSE_FORMAT = "RGBA16F"
POSE_ENCODING = "dq-xyzw-lbs4"
POSE_DTYPE = "<f2"
POSE_TEXELS_PER_BONE = 2
MAX_BONES = 64
NATIVE_HZ = 24
# 按片段试算，从左到右取同时满足关键帧和帧间误差门槛的首档。
SAMPLE_RATES = (24, 48, 72, 96)
BAKE_MESH_MAX_MM = 0.2
BIND_ATOL = 1e-5
RIGID_ATOL = 1e-5
SAMPLE_ROLE = "ZOM_Walker1"
REST_SCALES = {
    "ZOM_Fatty1": 1.8,
    "ZOM_Fatty2": 1.8,
    "ZOM_CorpseThrowers1": 2.5,
    "ZOM_ArmouredZombie1": 2.5,
}

ROLE_CLIPS = {
    **{f"ZOM_Walker{i}": ("ZombieRunning", "ZombieAttack") for i in range(1, 5)},
    **{f"ZOM_Runner{i}": ("ZombieSprint", "ZombieAttack") for i in range(1, 4)},
    **{f"ZOM_Fatty{i}": ("ZombieSprint", "ZombieAttack") for i in range(1, 3)},
    "ZOM_Smoker1": ("ZombieSprint", "ZombieAttack"),
    "ZOM_Spitter1": ("ZombieRunning", "ZombieScream"),
    "ZOM_Spitter2": ("ZombieRunning", "ZombieScream"),
    "ZOM_CorpseThrowers1": ("ZombieBigRun", "ThrowObject"),
    "ZOM_ArmouredZombie1": ("ZombieBigRun", "ZombieShieldAttack"),
}
ROLE_ALIASES = {
    "ZOM_Spitter1": {"scream": "attack"},
    "ZOM_Spitter2": {"scream": "attack"},
    "ZOM_CorpseThrowers1": {"throw": "attack"},
    "ZOM_ArmouredZombie1": {"shieldAttack": "attack"},
}
SWARM_ROLE = {
    "id": "ZOM_Swarm1", "kind": "vfx-placeholder", "renderable": False,
    "boneCount": 0, "lods": [], "clips": [], "sourceMeshes": 2, "sourceTextures": 7,
}
ROLE_IDS = (*ROLE_CLIPS, SWARM_ROLE["id"])
ROLE_COUNT = 15
CORE_CLIP_COUNT = 58
EXCLUDED_CLIPS = frozenset({
    "Parachute", "Sit_idle1", "Swim_move", "ZombieReload", "ZombieAgonizing",
})


def clip_sources(role_id: str) -> dict[str, str]:
    """有序返回真实烘焙片段，别名不占用纹理行。"""
    move, attack = ROLE_CLIPS[role_id]
    clips = {"idle": "ZombieIdle", "move": move, "attack": attack, "death": "ZombieDying"}
    if attack == "ZombieScream":
        clips["moveFast"] = "ZombieSprint"
    return clips


def pose_limits(rest_scale: float, rest_height_mm: float) -> dict[str, float]:
    """以 1× 米制角色为基准，巨型角色的峰值门槛按静姿高度给出。"""
    return {
        "nativeKeyframeMaxMm": 1.5 * rest_scale,
        "p95Mm": 1.0 * rest_scale,
        "maxMm": 3.0 if rest_scale == 1.0 else max(3.0, rest_height_mm * 0.003),
    }


def locate_batch(batch_id: str, source_root: Path | None = None) -> Path:
    """显式路径支持批次父目录或批次本身，默认优先使用当前工作区。"""
    if not re.fullmatch(r"BA-\d+-\d{3}", batch_id):
        raise ValueError("批次编号必须形如 BA-<Steam构建号>-<三位序号>")
    if source_root is not None:
        root = source_root.resolve()
        batch = root if (root / "交付").is_dir() else root / batch_id
        if not (batch / "交付").is_dir():
            raise ValueError("指定的源批次缺少交付目录")
        return batch.resolve()
    local = ROOT / BATCH_DIR / batch_id
    if local.exists():
        return local.resolve()
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=ROOT, check=True, capture_output=True, encoding="utf-8",
        )
    except (OSError, subprocess.CalledProcessError) as error:
        raise ValueError("无法定位主工作区，请指定 --source-root") from error
    common = Path(result.stdout.strip()).resolve()
    batch = common.parent / BATCH_DIR / batch_id
    if not batch.is_dir():
        raise ValueError(f"找不到逻辑批次 {batch_id}，请指定 --source-root")
    return batch.resolve()
