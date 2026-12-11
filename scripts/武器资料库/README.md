# 武器资料库脚本说明（`scripts/武器资料库/`）

本目录维护 `docs/武器资料库/`（`weapon-vault-v1`）的离线单文件编译导出工具（Python 3.11+ 标准库，超限时自动调用可选 `Pillow` 对内嵌副本执行内存自适应降采样以严格控制 `< 5 MB`，不改动 `docs/` 原图）。

## 脚本入口

- [`导出离线图鉴.py`](导出离线图鉴.py)：读取 `docs/武器资料库/索引.json` 及全部已入库条目的 `规格.json`、`文献与媒体索引.json`、`图库/来源清单.json`、`档案.md` 与压缩 WebP 展示图（Base64 内嵌），生成零外网依赖、可直接脱机双击查阅的单文件 HTML 至 `reports/武器资料库/武器资料库-v<vaultVersion>.html`，并执行本机绝对路径泄露拦截。

```powershell
python -X utf8 -B scripts/武器资料库/导出离线图鉴.py
```

## 关联文档与前端

- 数据规范与模板：[docs/武器资料库/规范与模板.md](../../docs/武器资料库/规范与模板.md)
- 8800 活体前端：[src/武器资料库/README.md](../../src/武器资料库/README.md)
- 全仓同步门禁：[scripts/检查项目结构.py](../检查项目结构.py)
