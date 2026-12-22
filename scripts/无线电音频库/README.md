# 无线电音频库维护脚本（`scripts/无线电音频库/`）

本目录维护仓内无线电母本库（`local-data/无线电音频库/`）与轻量化索引（[docs/无线电音频库/索引.json](../../docs/无线电音频库/索引.json)）的迁移、原创电台效果合成与全量一致性校验工具。

## 脚本清单

- [整理无线电音频库.py](整理无线电音频库.py)：
  - `--migrate-from <外部制作库目录>`：从仓外制作库导入 50 条 24kHz 单声道 PCM16 英文干声与 5 套声线母版至 `local-data/无线电音频库/`，按 [无线电报话规范](../../docs/音效与渲染/无线电报话规范.md) 校验双语台词与 SHA-256 指纹，剥离外部 Demo 音效并生成 5 项 `scavenger-synth-v2` 原创合成电台音效，最终输出纯相对路径轻量化索引 `docs/无线电音频库/索引.json`。
  - `--upgrade-v2`：原地归档旧 `scavenger-synth-v1` 本地音效至 `local-data/无线电音频库/归档/scavenger-synth-v1/`，合成 5 项 `scavenger-synth-v2` 音效并同步 `docs/无线电音频库/索引.json`（含战况 `report` 统一启用 `v002` 变体及 `v002`/`v001` 运行包指纹）。
  - `--verify`（可选 `--require-local`）：只读核验台词规范、索引条目、时长规则、`public/assets/radio/v002/` 线上包、`public/assets/radio/v001/` 冻结基线及 `local-data/无线电音频库/` 逐文件 SHA-256 一致性。
  - `--synth-effects`：仅重新生成 `local-data/无线电音频库/电台音效/` 下的 5 项 48kHz `scavenger-synth-v2` 原创电台效果 WAV。

## 常用命令

```powershell
# 只读核验仓内索引、台词规范、v001 运行包及本地干声一致性
python -X utf8 -B scripts/无线电音频库/整理无线电音频库.py --verify --require-local

# 仅核验 Git 仓内文本索引、台词规范与 v001 运行包（无 local-data 干净环境可用）
python -X utf8 -B scripts/无线电音频库/整理无线电音频库.py --verify
```
