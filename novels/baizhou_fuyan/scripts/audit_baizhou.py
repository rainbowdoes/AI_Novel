#!/usr/bin/env python3
"""Audit script for 《白昼复演》 Volume 1.
Verifies chapter numbering, strict character counts, forbidden premature spoilers,
duplicate paragraphs, and compiles README.md TOC & volume_01_full.md.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path("/home/antigravity/rainbowdoes/AI_Novel/novels/baizhou_fuyan")
CHAPTERS_DIR = ROOT / "chapters"

# Terms strictly forbidden in Volume 1 (must remain hidden until Volumes 2-4)
FORBIDDEN_TERMS = [
    "总账本",
    "公理裂隙",
    "活体编译",
    "私律·三段式",
    "破律修订",
    "公理筹码",
    "物象域",
    "感官域",
    "时序域",
    "信息域",
    "连结域",
]


def count_text(text: str):
    lines = text.splitlines()
    # Exclude markdown top title & chapter title for pure body count, also measure full
    body_lines = [l for l in lines if not l.startswith("#")]
    body = "\n".join(body_lines)
    non_ws = len(re.sub(r"\s+", "", body))
    cjk = len(re.findall(r"[\u4e00-\u9fff]", body))
    return non_ws, cjk


def extract_title(text: str, ch_num: int) -> str:
    for line in text.splitlines():
        m = re.match(r"^##\s+第\s*\d+\s*章[\s　]+(.+)$", line.strip())
        if m:
            return m.group(1).strip()
    return f"第 {ch_num} 章"


def main():
    files = sorted(CHAPTERS_DIR.glob("[0-9][0-9][0-9][0-9].md"))
    if not files:
        print("No chapters found.")
        sys.exit(1)

    total_non_ws = 0
    total_cjk = 0
    issues = []
    toc_rows = []
    compiled_parts = ["# 《白昼复演》第一卷\n"]

    seen_paragraphs = {}

    for idx, f in enumerate(files, 1):
        expected = f"{idx:04d}.md"
        if f.name != expected:
            issues.append(f"Missing/misnumbered chapter: expected {expected}, found {f.name}")

        raw = f.read_text(encoding="utf-8")
        non_ws, cjk = count_text(raw)
        title = extract_title(raw, idx)
        total_non_ws += non_ws
        total_cjk += cjk

        if non_ws < 4500:
            issues.append(f"{f.name} ({title}) is short: {non_ws} non-ws ({cjk} CJK)")

        for term in FORBIDDEN_TERMS:
            if term in raw:
                issues.append(f"{f.name} contains forbidden premature term: '{term}'")

        # Check duplicate long paragraphs across the entire novel
        for para in raw.split("\n\n"):
            p = re.sub(r"\s+", "", para)
            if len(p) >= 60 and not p.startswith("#"):
                if p in seen_paragraphs:
                    issues.append(f"Duplicate paragraph in {f.name} (already in {seen_paragraphs[p]}): {p[:30]}...")
                else:
                    seen_paragraphs[p] = f.name

        toc_rows.append(f"| 第 {idx} 章 | [{title}](chapters/{f.name}) | {non_ws:,} 字 |")

        # Strip top "# 《白昼复演》" for compiled volume file
        cleaned = re.sub(r"^#\s*《白昼复演》\s*\n+", "", raw.strip())
        compiled_parts.append(cleaned + "\n")

    # Write README.md
    readme = [
        "# 《白昼复演》",
        "",
        "> 近未来海湾学园孤岛 × 严苛条件/代价型超能力 × 设定系校园悬疑推理 × 明牌阳谋智斗爽文",
        "",
        f"- **当前进度**：第一卷 第 1–{len(files)} 章",
        f"- **正文总字数（含中文标点）**：**{total_non_ws:,} 字**",
        f"- **纯汉字字数**：**{total_cjk:,} 字**",
        f"- **纯净 TXT 版**：[第一卷纯净 TXT 版](baizhou_fuyan_vol1.txt)（UTF-8 标准章节格式，适配微信读书、阅读、静读天下、Kindle、iPhone/电脑记事本等）",
        f"- **离线阅读器（手机 / 电脑通用）**：[第一卷单文件离线 HTML 阅读版](baizhou_fuyan_vol1.html)（下载后直接用手机或电脑浏览器打开即可，支持目录、搜索、书签与夜间模式）",
        f"- **合集阅读**：[第一卷完整合集（Markdown）](volume_01_full.md)",
        "",
        "## 设定与总纲",
        "- [第一卷总纲与伏笔总账](bible/volume1_master_plan.md)",
        "- [文风与创作规范](bible/style_guide.md)",
        "- [连载连续性备忘录](bible/continuity_log.md)",
        "",
        "## 目录",
        "",
        "| 章节 | 章名 | 正文字数 |",
        "| --- | --- | --- |",
        *toc_rows,
        "",
    ]
    (ROOT / "README.md").write_text("\n".join(readme), encoding="utf-8")
    (ROOT / "volume_01_full.md").write_text("\n---\n\n".join(compiled_parts), encoding="utf-8")

    print(f"Chapters: {len(files)}")
    print(f"Total body non-ws chars: {total_non_ws:,}")
    print(f"Total body pure CJK chars: {total_cjk:,}")
    print(f"Avg non-ws/chapter: {total_non_ws // len(files):,}")
    if issues:
        print(f"\nISSUES ({len(issues)}):")
        for it in issues:
            print("  -", it)
    else:
        print("\nAUDIT PASSED: Zero issues detected!")


if __name__ == "__main__":
    main()
