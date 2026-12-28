"""验证全仓检查的正反例。使用内存源码，禁止改写正式配置和水位基线。"""

import ast
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import 检查代码规范 as code
import 检查协作交接 as handover
import 检查项目结构 as structure


class ImportTests(unittest.TestCase):
    def cycles(self, sources):
        files = {code.ROOT / path: text for path, text in sources.items()}
        with patch.object(Path, "read_text", lambda path, **kwargs: files[path]):
            return code.find_import_cycles(list(files))

    def test_multiline_import_and_reexport(self):
        a, b = "src/主入口/页面.mjs", "src/界面规范/控件.mjs"
        sources = {
            a: "import {\n x,\n y\n} from '/ui/控件.mjs';\nexport const z = 1;",
            b: "export {\n z as x,\n z as y\n} from '/src/主入口/页面.mjs';",
        }
        self.assertEqual(self.cycles(sources), [[a, b, a]])
        sources[b] = "// import '/src/主入口/页面.mjs'\nexport const x = 1, y = 2;"
        self.assertEqual(self.cycles(sources), [])

    def test_dynamic_literal_and_service_alias(self):
        a, b = "src/主入口/入口.mjs", "src/资源加载/压缩模型加载.mjs"
        self.assertEqual(self.cycles({
            a: "import('/compressed-loader.mjs');",
            b: "import '../主入口/入口.mjs';",
        }), [[a, b, a]])

    def test_no_execution(self):
        sources = {"src/主入口/入口.mjs": "throw new Error('不应执行');"}
        self.assertEqual(self.cycles(sources), [])

    def test_invalid_module_is_not_an_empty_graph(self):
        with self.assertRaisesRegex(RuntimeError, "解析失败"):
            self.cycles({"src/主入口/入口.mjs": "import {"})


class RenderTests(unittest.TestCase):
    def check(self, old=None, new=None):
        config = structure.ROOT / "src/程序化地图/渲染基线.mjs"
        nav = (structure.ROOT / "docs/apps-code-map.md").read_text(encoding="utf-8")
        original = Path.read_text

        def read(path, *args, **kwargs):
            text = original(path, *args, **kwargs)
            if path == config and old:
                self.assertIn(old, text)
                return text.replace(old, new, 1)
            return text

        errors = []
        with patch.object(Path, "read_text", read):
            structure.check_render_baseline_sync(errors, nav)
        return "\n".join(errors)

    def test_current_baseline(self):
        self.assertEqual(self.check(), "")

    def test_document_table_despite_other_matching_numbers(self):
        doc = (structure.ROOT / "docs/渲染风格与分辨率基线规范.md").read_text(encoding="utf-8")
        for old, new, field in [
            ("`540`**（`540p`）", "`541`**（`540p`）", "固定垂直渲染高度"),
            ("960 × 540", "960 × 541", "16:9标准输出"),
            ("1280 × 540", "1282 × 540", "21:9标准输出"),
        ]:
            with self.subTest(field=field):
                errors = []
                structure.check_render_table(errors, doc.replace(old, new, 1))
                self.assertEqual(len(errors), 1)
                self.assertIn(field, errors[0])

    def test_config_despite_other_matching_numbers(self):
        for old, new, field in [
            ("verticalHeight: 540", "verticalHeight: 541", "verticalHeight"),
            ("width: 1280", "width: 1282", "aspects.21:9.width"),
            ("exposure: 1.05", "exposure: 1.06 /* exposure: 1.05 */", "webgl.exposure"),
        ]:
            with self.subTest(field=field):
                self.assertIn(field, self.check(old, new))

    def test_actual_output(self):
        self.assertIn("full @1920×1080 height", self.check("height: baseH,", "height: baseH + 1,"))
        self.assertIn("canvas.width", self.check("setSize(spec.width,", "setSize(spec.width + 2,"))


class HandoverTests(unittest.TestCase):
    def test_effect_task_guidance(self):
        # 模拟新实战特效的四个查阅步骤，不连接看板或创建真实工作项。
        for step, name, route in [
            ("建单", ".agents/skills/workboard-item-create/references/工作项编写规范与模板.md", "8800/play"),
            ("查资料", "docs/技术资料库/README.md", "8800/dev/tech-vault"),
            ("开发", ".agents/skills/workboard-item-exec/SKILL.md", "8800/play"),
            ("提测", "docs/开发者测试面板规范.md", "127.0.0.1:8800"),
        ]:
            text = (code.ROOT / name).read_text(encoding="utf-8")
            for term in (route, "540p", "V3.0"):
                with self.subTest(step=step, term=term):
                    self.assertIn(term, text)

    def test_module_presets(self):
        path = code.ROOT / "scripts/工作项看板/数据库.py"
        tree = ast.parse(path.read_text(encoding="utf-8"))
        presets = next(ast.literal_eval(node.value) for node in tree.body
                       if isinstance(node, ast.AnnAssign) and node.target.id == "SCAVENGER_PRESET_MODULES")
        self.assertTrue(presets)
        for preset in presets:
            for entry in preset["entry_paths"]:
                with self.subTest(module=preset["name"], path=entry):
                    self.assertTrue((code.ROOT / entry).exists())
                    if entry.startswith("src/"):
                        self.assertIn(Path(entry).parts[1], code.ACTIVE_DIRS)

    def test_task_route_and_template(self):
        errors = []
        structure.check_current_guidance(errors)
        self.assertEqual(errors, [])
        original = Path.read_text

        def old_guidance(path, *args, **kwargs):
            text = original(path, *args, **kwargs)
            if path == code.ROOT / "docs/README.md":
                return text.replace("127.0.0.1:8800/play", "127.0.0.1:8814")
            if path.name == "工作项编写规范与模板.md":
                return text.replace("540p", "680p旧画幅")
            return text

        with patch.object(Path, "read_text", old_guidance):
            structure.check_current_guidance(errors)
        self.assertEqual(len(errors), 2)

    def test_offline_attributes_and_sections(self):
        parser = handover.PreviewResources()
        parser.feed('<img src="data:image/png;base64,AA=="><use href="#icon"/>')
        self.assertFalse(parser.hits)
        parser.feed('<img src="https://example.invalid/test">')
        self.assertTrue(parser.hits)
        self.assertIn("实战载具标注-v007", handover.anchors("### 实战载具标注 V007"))


class LimitTests(unittest.TestCase):
    def run_tighten(self, sources, previous, expect_error=None):
        files = {code.ROOT / name: text for name, text in sources.items()}
        baseline = {"schema": "frontend-arch-v1-ratchet", "allowed_legacy_assets": [],
                    "mjs_max_lines": previous, "html_inline_js_max_lines": {}}
        with patch.object(code, "iter_active_files", lambda exts: [p for p in files if p.suffix in exts]), \
                patch.object(Path, "read_bytes", return_value=json.dumps(baseline).encode()), \
                patch.object(Path, "read_text", lambda p, **kwargs: files[p]), \
                patch.object(Path, "write_text") as write:
            if expect_error:
                with self.assertRaisesRegex(ValueError, expect_error):
                    code.tighten_baseline_file()
                write.assert_not_called()
                return
            payload = code.tighten_baseline_file()
            self.assertEqual(payload["allowed_legacy_assets"], [])
            if payload == baseline:
                write.assert_not_called()
            else:
                write.assert_called_once()
                self.assertEqual(json.loads(write.call_args.args[0]), payload)
            return payload

    def test_new_exception_never_written(self):
        self.run_tighten({"a.mjs": "//\n" * 1501}, {}, "禁止为新超限")
        self.run_tighten({"a.mjs": "//\n" * 1600, "b.html": "<script>" + "//\n" * 101 + "</script>"},
                         {"a.mjs": 1700}, "禁止为新超限")

    def test_growth_refused(self):
        self.run_tighten({"a.mjs": "//\n" * 1601}, {"a.mjs": 1600}, "禁止放宽")

    def test_reduce_remove_and_noop(self):
        previous = {"a.mjs": 1700, "b.mjs": 1600}
        result = self.run_tighten({"a.mjs": "//\n" * 1600, "b.mjs": "//\n" * 1500}, previous)
        self.assertEqual(result["mjs_max_lines"], {"a.mjs": 1600})
        self.run_tighten({"a.mjs": "//\n" * 1600}, {"a.mjs": 1600})


if __name__ == "__main__":
    unittest.main()
