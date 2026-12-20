#!/usr/bin/env python3
"""Build a clean, reading-app-friendly UTF-8 TXT edition of 《白昼复演》 Volume 1 (Chapters 1-88).

Designed for universal compatibility across mobile & desktop TXT readers
(Apple Books, Kindle, WeRead, Legado/阅读, Moon+ Reader, iOS Files, Windows Notepad, etc.):
- Standard chapter headings (`第1章 标题`) recognized by all auto-TOC parsers
- Zero Markdown artifacts (**, *, `, >, #, -)
- Full-width Chinese paragraph indentation (`　　`) with breathable spacing
"""
import pathlib
import re

ROOT = pathlib.Path("/home/antigravity/rainbowdoes/AI_Novel/novels/baizhou_fuyan")
CHAPTERS_DIR = ROOT / "chapters"
OUTPUT_TXT = ROOT / "baizhou_fuyan_vol1.txt"

ARC_STARTS = {
    1: "【第一篇 · 404 玻璃实验室】",
    11: "【第二篇 · 第 301 份幽灵考卷】",
    21: "【第三篇 · 零点十二分的轻轨幽灵】",
    31: "【第四篇 · 盲区钟楼：没有影子的午后】",
    41: "【第五篇 · 白盒棋局与地下胶片库】",
    57: "【第六篇 · 倒叙的告白信】",
    65: "【第七篇 · 暴风雨前夜】",
    73: "【第八篇 · 消失的七十二小时：白鸥旧馆】",
}


def strip_inline_md(text: str) -> str:
    """Remove inline Markdown syntax while preserving exact Chinese prose and punctuation."""
    s = re.sub(r"`([^`]+)`", r"\1", text)
    s = re.sub(r"\*\*([^*]+)\*\*", r"\1", s)
    s = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"\1", s)
    return s


def md_body_to_txt(body: str) -> str:
    """Convert chapter Markdown body into clean, indented Chinese novel plain text."""
    lines = body.splitlines()
    blocks = []
    i = 0
    n = len(lines)

    while i < n:
        stripped = lines[i].strip()
        if not stripped:
            i += 1
            continue

        # Scene break
        if stripped in ("……", "......", "---", "***", "— — —"):
            blocks.append("　　……")
            i += 1
            continue

        # Centered volume colophon
        if stripped.startswith("——") and stripped.endswith("——") and len(stripped) <= 36:
            blocks.append(strip_inline_md(stripped))
            i += 1
            continue

        # Blockquote lines
        if stripped.startswith(">"):
            q_lines = []
            while i < n and lines[i].strip().startswith(">"):
                q_text = re.sub(r"^>\s?", "", lines[i].strip())
                if q_text:
                    q_lines.append("　　" + strip_inline_md(q_text))
                i += 1
            if q_lines:
                blocks.append("\n".join(q_lines))
            continue

        # Unordered list
        if stripped.startswith("- "):
            li_lines = []
            while i < n and lines[i].strip().startswith("- "):
                item_text = lines[i].strip()[2:].strip()
                li_lines.append("　　· " + strip_inline_md(item_text))
                i += 1
            if li_lines:
                blocks.append("\n".join(li_lines))
            continue

        # Subheading if any
        if stripped.startswith("### "):
            blocks.append("　　" + strip_inline_md(stripped[4:].strip()))
            i += 1
            continue

        # Normal paragraph
        para_parts = [strip_inline_md(stripped)]
        i += 1
        while i < n:
            nxt = lines[i].strip()
            if (
                not nxt
                or nxt.startswith(">")
                or nxt.startswith("- ")
                or nxt.startswith("#")
                or nxt in ("……", "......", "---", "***")
            ):
                break
            para_parts.append(strip_inline_md(nxt))
            i += 1
        blocks.append("　　" + "\n　　".join(para_parts))

    return "\n\n".join(blocks)


def main():
    files = sorted(CHAPTERS_DIR.glob("[0-9][0-9][0-9][0-9].md"))
    if not files:
        raise SystemExit("No chapters found.")

    total_non_ws = 0
    total_cjk = 0
    chapter_blocks = []

    for idx, f in enumerate(files, 1):
        raw = f.read_text(encoding="utf-8")
        title = f"第{idx}章"
        body_lines = []
        for line in raw.splitlines():
            m = re.match(r"^##\s+第\s*\d+\s*章[\s　]+(.+)$", line.strip())
            if m:
                title = m.group(1).strip()
                continue
            if line.strip().startswith("# 《"):
                continue
            body_lines.append(line)

        body_text = "\n".join(body_lines).strip()
        total_non_ws += len(re.sub(r"\s+", "", body_text))
        total_cjk += len(re.findall(r"[\u4e00-\u9fff]", body_text))

        parts = []
        if idx in ARC_STARTS:
            parts.append(ARC_STARTS[idx])
            parts.append("")
        parts.append(f"第{idx}章 {title}")
        parts.append("")
        parts.append(md_body_to_txt(body_text))
        chapter_blocks.append("\n".join(parts))

    header = "\n".join(
        [
            "《白昼复演》第一卷",
            "近未来海湾学园孤岛 × 严苛条件/代价型超能力 × 设定系校园悬疑推理 × 明牌阳谋智斗",
            f"全卷 {len(files)} 章 ｜ 正文 {total_non_ws:,} 字（纯汉字 {total_cjk:,} 字）",
            "",
            "========================================",
        ]
    )

    full_txt = header + "\n\n\n" + "\n\n\n".join(chapter_blocks) + "\n"
    OUTPUT_TXT.write_text(full_txt, encoding="utf-8")
    size_mb = OUTPUT_TXT.stat().st_size / (1024 * 1024)
    print(f"Built {OUTPUT_TXT}")
    print(f"Chapters: {len(files)} | Non-ws: {total_non_ws:,} | Pure CJK: {total_cjk:,} | Size: {size_mb:.2f} MB")


if __name__ == "__main__":
    main()
