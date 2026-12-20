#!/usr/bin/env python3
"""Build a self-contained, 100% offline, mobile & desktop responsive HTML reader
for 《白昼复演》 Volume 1 (Chapters 1-88).
"""
import html
import json
import pathlib
import re

ROOT = pathlib.Path("/home/antigravity/rainbowdoes/AI_Novel/novels/baizhou_fuyan")
CHAPTERS_DIR = ROOT / "chapters"
OUTPUT_HTML = ROOT / "baizhou_fuyan_vol1.html"

ARCS = [
    {"id": 1, "name": "第一篇 · 404 玻璃实验室", "range": (1, 10), "desc": "白鸥线入岛首案、公开证伪台《复演》首秀与「余白屋」初成"},
    {"id": 2, "name": "第二篇 · 第 301 份幽灵考卷", "range": (11, 20), "desc": "白盒联考奇案、晏清河《界线》明牌对决与第一道认知裂缝"},
    {"id": 3, "name": "第三篇 · 零点十二分的轻轨幽灵", "range": (21, 30), "desc": "海底隧道缺失的十二秒、首次极窄自限《复演》与图书馆论句"},
    {"id": 4, "name": "第四篇 · 盲区钟楼：没有影子的午后", "range": (31, 40), "desc": "反偏十五度的诡异人影、许听白进阶「属性定格」与空白薄蜡签"},
    {"id": 5, "name": "第五篇 · 白盒棋局与地下胶片库", "range": (41, 56), "desc": "十二强迷宫九秒暗窗、广播塔阳谋清场与十年前无名灰档开封"},
    {"id": 6, "name": "第六篇 · 倒叙的告白信", "range": (57, 64), "desc": "消失的七分钟独奏、大礼堂无人弹琴神迹与三楼茶局撕破假面"},
    {"id": 7, "name": "第七篇 · 暴风雨前夜", "range": (65, 72), "desc": "五日隔空抢点、旧渡口首遇《暂存》与草图漏画的铸铁主水管"},
    {"id": 8, "name": "第八篇 · 消失的七十二小时：白鸥旧馆", "range": (73, 88), "desc": "整栋红砖楼凭空蒸发、雨夜天台跨过第二道门与卷末复印件核爆"},
]


def parse_inline_md(text: str) -> str:
    """Convert minimal Markdown inline syntax (**bold**, *italic*, `code`) safely to HTML."""
    escaped = html.escape(text, quote=False)
    # Inline code
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    # Bold **...**
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)
    # Italic *...*
    escaped = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", escaped)
    return escaped


def md_body_to_html(body: str) -> str:
    """Convert chapter Markdown body into clean semantic HTML paragraphs and blocks."""
    lines = body.splitlines()
    blocks = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i].rstrip()
        stripped = line.strip()
        if not stripped:
            i += 1
            continue

        # Scene break (…… or --- or ***)
        if stripped in ("……", "......", "---", "***", "— — —"):
            blocks.append('<div class="scene-break" aria-hidden="true"><span></span><span></span><span></span></div>')
            i += 1
            continue

        # Centered volume colophon
        if stripped.startswith("——") and stripped.endswith("——") and len(stripped) <= 36:
            blocks.append(f'<div class="colophon">{parse_inline_md(stripped)}</div>')
            i += 1
            continue

        # Blockquote (group consecutive > lines into one elegant card)
        if stripped.startswith(">"):
            q_lines = []
            while i < n and lines[i].strip().startswith(">"):
                q_text = re.sub(r"^>\s?", "", lines[i].strip())
                if q_text:
                    q_lines.append(f"<p>{parse_inline_md(q_text)}</p>")
                i += 1
            blocks.append(f'<blockquote class="note-card">{"".join(q_lines)}</blockquote>')
            continue

        # Unordered list
        if stripped.startswith("- "):
            li_items = []
            while i < n and lines[i].strip().startswith("- "):
                item_text = lines[i].strip()[2:].strip()
                li_items.append(f"<li>{parse_inline_md(item_text)}</li>")
                i += 1
            blocks.append(f'<ul class="novel-list">{"".join(li_items)}</ul>')
            continue

        # Subheading inside chapter if any
        if stripped.startswith("### "):
            blocks.append(f'<h3>{parse_inline_md(stripped[4:].strip())}</h3>')
            i += 1
            continue

        # Normal paragraph (join consecutive non-special lines if soft-wrapped with trailing spaces)
        para_parts = [stripped]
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
            para_parts.append(nxt)
            i += 1

        joined = "<br>".join(parse_inline_md(p) for p in para_parts)
        # Standalone italicized card/letter lines look great without indent if whole paragraph is italic
        is_card_line = (
            len(para_parts) == 1
            and para_parts[0].startswith("*")
            and para_parts[0].endswith("*")
            and not para_parts[0].startswith("**")
            and para_parts[0].count("*") == 2
        )
        cls = ' class="card-quote"' if is_card_line else ""
        blocks.append(f"<p{cls}>{joined}</p>")

    return "\n".join(blocks)


def load_chapters():
    files = sorted(CHAPTERS_DIR.glob("[0-9][0-9][0-9][0-9].md"))
    chapters = []
    total_non_ws = 0
    total_cjk = 0

    for idx, f in enumerate(files, 1):
        raw = f.read_text(encoding="utf-8")
        lines = raw.splitlines()
        title = f"第 {idx} 章"
        body_lines = []
        for l in lines:
            m = re.match(r"^##\s+第\s*\d+\s*章[\s　]+(.+)$", l.strip())
            if m:
                title = m.group(1).strip()
                continue
            if l.strip().startswith("# 《"):
                continue
            body_lines.append(l)

        body_text = "\n".join(body_lines).strip()
        non_ws = len(re.sub(r"\s+", "", body_text))
        cjk = len(re.findall(r"[\u4e00-\u9fff]", body_text))
        total_non_ws += non_ws
        total_cjk += cjk

        arc_id = 1
        for arc in ARCS:
            if arc["range"][0] <= idx <= arc["range"][1]:
                arc_id = arc["id"]
                break

        chapters.append(
            {
                "num": idx,
                "title": title,
                "arc": arc_id,
                "chars": non_ws,
                "cjk": cjk,
                "html": md_body_to_html(body_text),
            }
        )
    return chapters, total_non_ws, total_cjk


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="zh-CN" data-theme="paper" data-font="serif">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="description" content="《白昼复演》第一卷全 88 章完整离线阅读版（手机与电脑通用）——近未来海湾学园孤岛 × 严苛条件/代价型超能力 × 设定系校园悬疑推理 × 明牌阳谋智斗。" />
  <meta name="theme-color" content="#FAF8F4" id="meta-theme-color" />
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23275A7B'/%3E%3Ctext x='32' y='44' text-anchor='middle' font-size='34' font-family='serif' fill='%23FAF8F4'%3E%E6%98%BC%3C/text%3E%3C/svg%3E" />
  <title>《白昼复演》第一卷 · 全 88 章离线阅读版</title>
  <style>
    /* ========= Design Tokens ========= */
    :root {
      color-scheme: light;
      --bg: #FAF8F4;
      --bg-elev: #FFFFFF;
      --bg-subtle: #F2EFE9;
      --text: #1F2329;
      --text-muted: #666D78;
      --text-faint: #98A0AB;
      --border: rgba(31, 35, 41, 0.10);
      --border-strong: rgba(31, 35, 41, 0.18);
      --accent: #275A7B;
      --accent-soft: rgba(39, 90, 123, 0.10);
      --accent-text: #FFFFFF;
      --card-bg: #F5F2EB;
      --card-border: rgba(39, 90, 123, 0.28);
      --mark-bg: rgba(235, 185, 65, 0.38);
      --shadow: 0 12px 32px rgba(20, 30, 42, 0.08);
      --topbar-bg: rgba(250, 248, 244, 0.90);

      --font-serif: "Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", "SimSun", Georgia, serif;
      --font-sans: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

      --reader-font: var(--font-serif);
      --reader-size: 19px;
      --reader-lh: 1.95;
      --reader-width: 720px;
      --sidebar-width: 312px;
      --topbar-h: 54px;
    }

    html[data-theme="sepia"] {
      --bg: #F3ECD9;
      --bg-elev: #FAF4E6;
      --bg-subtle: #EAE0C8;
      --text: #342A1F;
      --text-muted: #756552;
      --text-faint: #9E8F7B;
      --border: rgba(52, 42, 31, 0.12);
      --border-strong: rgba(52, 42, 31, 0.22);
      --accent: #8B572A;
      --accent-soft: rgba(139, 87, 42, 0.11);
      --accent-text: #FFFDF8;
      --card-bg: #ECE3CE;
      --card-border: rgba(139, 87, 42, 0.30);
      --mark-bg: rgba(224, 155, 52, 0.34);
      --topbar-bg: rgba(243, 236, 217, 0.92);
    }

    html[data-theme="mist"] {
      --bg: #EBF1EE;
      --bg-elev: #F5F9F7;
      --bg-subtle: #DFE8E3;
      --text: #1C2924;
      --text-muted: #586E65;
      --text-faint: #849990;
      --border: rgba(28, 41, 36, 0.11);
      --border-strong: rgba(28, 41, 36, 0.20);
      --accent: #2E6A5C;
      --accent-soft: rgba(46, 106, 92, 0.11);
      --accent-text: #FFFFFF;
      --card-bg: #E2EBE6;
      --card-border: rgba(46, 106, 92, 0.28);
      --mark-bg: rgba(235, 185, 65, 0.35);
      --topbar-bg: rgba(235, 241, 238, 0.92);
    }

    html[data-theme="night"] {
      color-scheme: dark;
      --bg: #15171A;
      --bg-elev: #1D2025;
      --bg-subtle: #24282F;
      --text: #D4D1C9;
      --text-muted: #8E95A0;
      --text-faint: #636A75;
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.16);
      --accent: #77A7C7;
      --accent-soft: rgba(119, 167, 199, 0.14);
      --accent-text: #10151A;
      --card-bg: #1C1F24;
      --card-border: rgba(119, 167, 199, 0.32);
      --mark-bg: rgba(217, 169, 66, 0.32);
      --shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
      --topbar-bg: rgba(21, 23, 26, 0.90);
    }

    html[data-font="sans"] {
      --reader-font: var(--font-sans);
    }

    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }

    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      transition: background-color 0.22s ease, color 0.22s ease;
      scroll-behavior: auto;
      overflow-x: hidden;
    }

    /* ========= Reading Progress Bar ========= */
    #progress-track {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 2.5px;
      background: transparent;
      z-index: 60;
      pointer-events: none;
    }
    #progress-fill {
      height: 100%;
      width: 0%;
      background: var(--accent);
      transition: width 0.12s linear;
    }

    /* ========= Top Bar ========= */
    .topbar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: calc(var(--topbar-h) + env(safe-area-inset-top));
      padding-top: env(safe-area-inset-top);
      padding-left: max(12px, env(safe-area-inset-left));
      padding-right: max(12px, env(safe-area-inset-right));
      background: var(--topbar-bg);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      z-index: 40;
      transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.22s ease;
    }
    body.chrome-hidden .topbar {
      transform: translateY(-105%);
    }

    .topbar-left, .topbar-right {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .topbar-center {
      flex: 1;
      min-width: 0;
      text-align: center;
      cursor: pointer;
      padding: 4px 8px;
      border-radius: 8px;
    }
    .topbar-center:hover { background: var(--bg-subtle); }
    .topbar-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 1.25;
    }
    .topbar-sub {
      font-size: 11px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 1px;
    }

    .icon-btn {
      appearance: none;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text);
      height: 38px;
      min-width: 38px;
      padding: 0 9px;
      border-radius: 9px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .icon-btn:hover { background: var(--bg-subtle); }
    .icon-btn.active {
      background: var(--accent-soft);
      color: var(--accent);
      border-color: var(--card-border);
    }
    .icon-btn svg { width: 18px; height: 18px; flex-shrink: 0; }
    .btn-label { display: inline; }

    /* ========= Layout Shell ========= */
    .app-shell {
      display: flex;
      min-height: 100vh;
      padding-top: calc(var(--topbar-h) + env(safe-area-inset-top));
    }

    /* ========= Sidebar TOC ========= */
    .sidebar-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(10, 14, 18, 0.42);
      backdrop-filter: blur(2px);
      z-index: 45;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.22s ease;
    }
    .sidebar-backdrop.open {
      opacity: 1;
      pointer-events: auto;
    }

    .sidebar {
      position: fixed;
      top: calc(var(--topbar-h) + env(safe-area-inset-top));
      bottom: 0;
      left: 0;
      width: var(--sidebar-width);
      max-width: 86vw;
      background: var(--bg-elev);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      z-index: 50;
      transform: translateX(-100%);
      transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.22s ease;
    }
    .sidebar.open { transform: translateX(0); }

    .sidebar-head {
      padding: 14px 16px 10px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .sidebar-tabs {
      display: flex;
      background: var(--bg-subtle);
      padding: 3px;
      border-radius: 9px;
      gap: 2px;
      flex: 1;
    }
    .sidebar-tab {
      flex: 1;
      border: 0;
      background: transparent;
      color: var(--text-muted);
      font-size: 13px;
      font-weight: 500;
      padding: 6px 8px;
      border-radius: 7px;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .sidebar-tab.active {
      background: var(--bg-elev);
      color: var(--text);
      box-shadow: 0 1px 3px rgba(0,0,0,0.08);
    }

    .sidebar-filter {
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
    }
    .sidebar-filter input {
      width: 100%;
      height: 36px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid var(--border-strong);
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      outline: none;
    }
    .sidebar-filter input:focus { border-color: var(--accent); }

    .sidebar-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 8px 10px calc(24px + env(safe-area-inset-bottom));
      -webkit-overflow-scrolling: touch;
    }

    .arc-group { margin-bottom: 10px; }
    .arc-header {
      width: 100%;
      border: 0;
      background: var(--bg-subtle);
      color: var(--text);
      padding: 9px 10px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
    }
    .arc-header:hover { filter: brightness(0.98); }
    .arc-chevron {
      width: 14px;
      height: 14px;
      color: var(--text-muted);
      transition: transform 0.2s ease;
      flex-shrink: 0;
    }
    .arc-group.collapsed .arc-chevron { transform: rotate(-90deg); }
    .arc-group.collapsed .arc-list { display: none; }
    .arc-list {
      padding: 4px 0 2px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .toc-item {
      width: 100%;
      border: 0;
      background: transparent;
      color: var(--text);
      padding: 9px 10px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      cursor: pointer;
      text-align: left;
      font-size: 13.5px;
      line-height: 1.35;
      transition: background-color 0.14s ease, color 0.14s ease;
    }
    .toc-item:hover { background: var(--bg-subtle); }
    .toc-item.active {
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
    }
    .toc-item-main {
      display: flex;
      align-items: baseline;
      gap: 7px;
      min-width: 0;
    }
    .toc-num {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-faint);
      flex-shrink: 0;
      width: 24px;
    }
    .toc-item.active .toc-num { color: var(--accent); }
    .toc-title {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .toc-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      font-size: 11px;
      color: var(--text-faint);
    }
    .read-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--accent);
      opacity: 0.45;
    }

    .bookmark-item {
      padding: 10px 12px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--bg);
      margin-bottom: 8px;
      cursor: pointer;
      transition: border-color 0.15s ease;
    }
    .bookmark-item:hover { border-color: var(--accent); }
    .bookmark-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
    }
    .bookmark-snippet {
      margin-top: 5px;
      font-size: 12px;
      color: var(--text-muted);
      line-height: 1.5;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .bookmark-del {
      border: 0;
      background: transparent;
      color: var(--text-faint);
      cursor: pointer;
      padding: 2px 5px;
      border-radius: 5px;
      font-size: 12px;
    }
    .bookmark-del:hover { color: #C0392B; background: rgba(192,57,43,0.1); }
    .empty-state {
      padding: 36px 16px;
      text-align: center;
      color: var(--text-muted);
      font-size: 13px;
      line-height: 1.7;
    }

    /* ========= Main Reader Column ========= */
    .main-area {
      flex: 1;
      min-width: 0;
      width: 100%;
      transition: padding-left 0.26s cubic-bezier(0.22, 1, 0.36, 1);
    }

    @media (min-width: 1060px) {
      body.sidebar-pinned .main-area {
        padding-left: var(--sidebar-width);
      }
      body.sidebar-pinned .sidebar-backdrop {
        display: none;
      }
    }

    /* ========= Cover View ========= */
    .cover-view {
      max-width: 820px;
      margin: 0 auto;
      padding: 40px 22px calc(72px + env(safe-area-inset-bottom));
    }
    .cover-hero {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 40px 36px;
      box-shadow: var(--shadow);
      position: relative;
      overflow: hidden;
    }
    .cover-hero::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 4px;
      background: var(--accent);
    }
    .cover-eyebrow {
      font-size: 12px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--accent);
      font-weight: 600;
      margin-bottom: 12px;
    }
    .cover-title {
      font-family: var(--font-serif);
      font-size: clamp(32px, 6vw, 46px);
      font-weight: 700;
      letter-spacing: 0.08em;
      margin: 0 0 10px;
      line-height: 1.2;
    }
    .cover-vol {
      font-size: 16px;
      color: var(--text-muted);
      margin: 0 0 22px;
      font-weight: 400;
    }
    .cover-blurb {
      font-family: var(--font-serif);
      font-size: 16px;
      line-height: 1.9;
      color: var(--text);
      margin: 0 0 28px;
      max-width: 62ch;
    }
    .cover-stats {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 28px;
    }
    .stat-box {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 11px;
      padding: 13px 14px;
    }
    .stat-num {
      font-family: var(--font-mono);
      font-size: 19px;
      font-weight: 700;
      color: var(--text);
    }
    .stat-label {
      font-size: 12px;
      color: var(--text-muted);
      margin-top: 3px;
    }
    .cover-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .btn-primary, .btn-secondary {
      appearance: none;
      border-radius: 10px;
      padding: 12px 22px;
      font-size: 14.5px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: transform 0.12s ease, opacity 0.15s ease, background-color 0.15s ease;
    }
    .btn-primary {
      border: 0;
      background: var(--accent);
      color: var(--accent-text);
    }
    .btn-primary:hover { opacity: 0.92; }
    .btn-primary:active { transform: scale(0.98); }
    .btn-secondary {
      border: 1px solid var(--border-strong);
      background: var(--bg);
      color: var(--text);
    }
    .btn-secondary:hover { background: var(--bg-subtle); }

    .arc-grid-title {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0.08em;
      color: var(--text-muted);
      margin: 34px 0 14px;
    }
    .arc-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .arc-card {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
      cursor: pointer;
      text-align: left;
      transition: border-color 0.16s ease, transform 0.16s ease;
    }
    .arc-card:hover {
      border-color: var(--accent);
      transform: translateY(-1px);
    }
    .arc-card-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .arc-card-name {
      font-size: 14.5px;
      font-weight: 600;
      color: var(--text);
    }
    .arc-card-range {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--accent);
      flex-shrink: 0;
    }
    .arc-card-desc {
      font-size: 12.5px;
      color: var(--text-muted);
      line-height: 1.55;
    }

    /* ========= Reader View ========= */
    .reader-view {
      max-width: var(--reader-width);
      margin: 0 auto;
      padding: 36px 24px calc(108px + env(safe-area-inset-bottom));
    }
    .chapter-head {
      padding-bottom: 24px;
      margin-bottom: 28px;
      border-bottom: 1px solid var(--border);
    }
    .chapter-arc-tag {
      font-size: 12px;
      color: var(--accent);
      font-weight: 600;
      letter-spacing: 0.06em;
      margin-bottom: 10px;
    }
    .chapter-title {
      font-family: var(--reader-font);
      font-size: clamp(24px, 5vw, 31px);
      font-weight: 700;
      line-height: 1.35;
      margin: 0 0 12px;
      letter-spacing: 0.02em;
    }
    .chapter-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 14px;
      font-size: 12.5px;
      color: var(--text-muted);
    }

    .chapter-content {
      font-family: var(--reader-font);
      font-size: var(--reader-size);
      line-height: var(--reader-lh);
      letter-spacing: 0.02em;
      text-align: justify;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .chapter-content p {
      margin: 0 0 1.05em;
      text-indent: 2em;
    }
    body.no-indent .chapter-content p {
      text-indent: 0;
    }
    .chapter-content p.card-quote {
      text-indent: 0;
      margin: 1.4em 0;
      padding: 14px 18px;
      background: var(--card-bg);
      border-left: 3px solid var(--accent);
      border-radius: 0 10px 10px 0;
      font-style: normal;
      color: var(--text);
    }
    .chapter-content p.card-quote em {
      font-style: normal;
      font-weight: 500;
    }
    .chapter-content blockquote.note-card {
      margin: 1.45em 0;
      padding: 16px 20px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-left: 3.5px solid var(--accent);
      border-radius: 10px;
      font-size: 0.94em;
    }
    .chapter-content blockquote.note-card p {
      text-indent: 0;
      margin: 0 0 0.65em;
    }
    .chapter-content blockquote.note-card p:last-child {
      margin-bottom: 0;
    }
    .chapter-content ul.novel-list {
      margin: 1.1em 0 1.3em;
      padding-left: 1.5em;
    }
    .chapter-content ul.novel-list li {
      margin-bottom: 0.5em;
    }
    .chapter-content strong { font-weight: 700; }
    .chapter-content em { font-style: italic; }
    .chapter-content code {
      font-family: var(--font-mono);
      font-size: 0.88em;
      padding: 1px 6px;
      border-radius: 5px;
      background: var(--bg-subtle);
    }
    .chapter-content mark.search-hit {
      background: var(--mark-bg);
      color: inherit;
      padding: 1px 2px;
      border-radius: 3px;
    }
    .scene-break {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      margin: 2.2em 0;
      opacity: 0.45;
    }
    .scene-break span {
      width: 4px;
      height: 4px;
      border-radius: 50%;
      background: var(--text-muted);
    }
    .colophon {
      margin: 2.8em 0 1em;
      text-align: center;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: var(--accent);
      font-size: 1.05em;
    }

    /* ========= Chapter Footer Navigation ========= */
    .chapter-nav {
      margin-top: 48px;
      padding-top: 24px;
      border-top: 1px solid var(--border);
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      gap: 12px;
      align-items: stretch;
    }
    .nav-card {
      appearance: none;
      border: 1px solid var(--border-strong);
      background: var(--bg-elev);
      color: var(--text);
      padding: 14px 16px;
      border-radius: 12px;
      cursor: pointer;
      text-align: left;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 4px;
      min-width: 0;
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }
    .nav-card.next { text-align: right; }
    .nav-card:hover:not(:disabled) {
      border-color: var(--accent);
      background: var(--accent-soft);
    }
    .nav-card:disabled {
      opacity: 0.38;
      cursor: not-allowed;
    }
    .nav-card-dir {
      font-size: 11.5px;
      color: var(--text-muted);
    }
    .nav-card-title {
      font-size: 14px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nav-mid {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      color: var(--text);
      padding: 0 16px;
      border-radius: 12px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .nav-mid:hover { border-color: var(--accent); color: var(--accent); }

    /* ========= Mobile Bottom Action Bar ========= */
    .mobile-bottom {
      display: none;
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      padding: 8px max(14px, env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
      background: var(--topbar-bg);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-top: 1px solid var(--border);
      z-index: 40;
      justify-content: space-around;
      align-items: center;
      transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
    }
    body.chrome-hidden .mobile-bottom {
      transform: translateY(108%);
    }
    .mob-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--text);
      min-width: 54px;
      padding: 6px 8px;
      border-radius: 9px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      font-size: 11px;
      cursor: pointer;
    }
    .mob-btn:active { background: var(--bg-subtle); }
    .mob-btn:disabled { opacity: 0.35; }
    .mob-btn svg { width: 19px; height: 19px; }

    /* ========= Settings & Search Popovers / Sheets ========= */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(10, 14, 18, 0.42);
      backdrop-filter: blur(2px);
      z-index: 70;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal-backdrop.open { display: flex; }

    .sheet-card {
      width: 100%;
      max-width: 460px;
      max-height: 85vh;
      background: var(--bg-elev);
      border: 1px solid var(--border-strong);
      border-radius: 16px;
      box-shadow: var(--shadow);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .sheet-card.wide { max-width: 620px; }

    .sheet-head {
      padding: 15px 18px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .sheet-title {
      font-size: 15px;
      font-weight: 700;
      margin: 0;
    }
    .sheet-body {
      padding: 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .setting-row {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .setting-label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 13px;
      color: var(--text-muted);
      font-weight: 500;
    }
    .theme-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
    }
    .theme-chip {
      border: 1.5px solid var(--border-strong);
      border-radius: 10px;
      padding: 10px 6px;
      cursor: pointer;
      font-size: 12.5px;
      font-weight: 600;
      text-align: center;
      transition: transform 0.12s ease, border-color 0.15s ease;
    }
    .theme-chip.active {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }
    .seg-group {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: 1fr;
      gap: 6px;
      background: var(--bg-subtle);
      padding: 3px;
      border-radius: 10px;
    }
    .seg-btn {
      border: 0;
      background: transparent;
      color: var(--text-muted);
      padding: 8px 6px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }
    .seg-btn.active {
      background: var(--bg-elev);
      color: var(--text);
      font-weight: 600;
      box-shadow: 0 1px 3px rgba(0,0,0,0.08);
    }
    .range-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .range-wrap input[type="range"] {
      flex: 1;
      accent-color: var(--accent);
      height: 6px;
    }

    /* ========= Search Modal ========= */
    .search-input-row {
      display: flex;
      gap: 8px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
    }
    .search-input-row input {
      flex: 1;
      height: 40px;
      padding: 0 13px;
      border-radius: 9px;
      border: 1px solid var(--border-strong);
      background: var(--bg);
      color: var(--text);
      font-size: 14px;
      outline: none;
    }
    .search-input-row input:focus { border-color: var(--accent); }
    .search-results {
      padding: 10px 14px 18px;
      overflow-y: auto;
      max-height: 58vh;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .search-status {
      font-size: 12px;
      color: var(--text-muted);
      padding: 4px 4px 2px;
    }
    .search-item {
      border: 1px solid var(--border);
      background: var(--bg);
      border-radius: 10px;
      padding: 11px 13px;
      cursor: pointer;
      text-align: left;
      transition: border-color 0.14s ease;
    }
    .search-item:hover { border-color: var(--accent); }
    .search-item-head {
      font-size: 13px;
      font-weight: 600;
      color: var(--accent);
      margin-bottom: 4px;
    }
    .search-item-text {
      font-size: 12.5px;
      line-height: 1.6;
      color: var(--text);
    }
    .search-item-text mark {
      background: var(--mark-bg);
      color: inherit;
      padding: 0 2px;
      border-radius: 2px;
    }

    /* ========= Toast ========= */
    .toast {
      position: fixed;
      left: 50%;
      bottom: calc(76px + env(safe-area-inset-bottom));
      transform: translate(-50%, 16px);
      background: var(--text);
      color: var(--bg);
      padding: 9px 16px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 500;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
      z-index: 90;
      white-space: nowrap;
    }
    .toast.show {
      opacity: 0.94;
      transform: translate(-50%, 0);
    }

    .hidden { display: none !important; }

    /* ========= Mobile Breakpoint ========= */
    @media (max-width: 720px) {
      .btn-label { display: none; }
      .cover-view { padding: 20px 14px calc(86px + env(safe-area-inset-bottom)); }
      .cover-hero { padding: 26px 20px; border-radius: 14px; }
      .cover-stats { gap: 8px; }
      .stat-num { font-size: 16px; }
      .arc-grid { grid-template-columns: 1fr; }
      .reader-view { padding: 24px 18px calc(98px + env(safe-area-inset-bottom)); }
      .chapter-nav { grid-template-columns: 1fr 1fr; }
      .nav-mid { display: none; }
      .mobile-bottom { display: flex; }
      .modal-backdrop { align-items: flex-end; padding: 0; }
      .sheet-card {
        max-width: 100%;
        border-radius: 18px 18px 0 0;
        padding-bottom: env(safe-area-inset-bottom);
      }
      .desktop-only { display: none !important; }
    }
  </style>
</head>
<body>
  <div id="progress-track"><div id="progress-fill"></div></div>

  <!-- Top Bar -->
  <header class="topbar" id="topbar">
    <div class="topbar-left">
      <button class="icon-btn" id="btn-toc" title="目录与书签 (M)" aria-label="打开目录">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h11"/></svg>
        <span class="btn-label">目录</span>
      </button>
      <button class="icon-btn" id="btn-cover" title="封面总览" aria-label="返回封面">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
        <span class="btn-label">封面</span>
      </button>
    </div>

    <div class="topbar-center" id="topbar-center" title="回到顶部 / 切换目录">
      <div class="topbar-title" id="topbar-title">《白昼复演》第一卷</div>
      <div class="topbar-sub" id="topbar-sub">全 88 章 · __TOTAL_NON_WS__ 字</div>
    </div>

    <div class="topbar-right">
      <button class="icon-btn" id="btn-search" title="全文搜索 (/)" aria-label="全文搜索">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <span class="btn-label">搜索</span>
      </button>
      <button class="icon-btn" id="btn-bookmark" title="添加/移除书签" aria-label="书签">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
        <span class="btn-label">书签</span>
      </button>
      <button class="icon-btn" id="btn-settings" title="阅读设置 (S)" aria-label="阅读设置">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h4m4 0h8M4 17h10m4 0h2"/><circle cx="10" cy="7" r="2"/><circle cx="16" cy="17" r="2"/></svg>
        <span class="btn-label">排版</span>
      </button>
    </div>
  </header>

  <!-- Sidebar TOC & Bookmarks -->
  <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
  <aside class="sidebar" id="sidebar" aria-label="章节目录与书签">
    <div class="sidebar-head">
      <div class="sidebar-tabs">
        <button class="sidebar-tab active" data-tab="toc">目录 (88)</button>
        <button class="sidebar-tab" data-tab="bookmarks" id="tab-bookmarks">书签 (0)</button>
      </div>
      <button class="icon-btn" id="btn-close-sidebar" aria-label="关闭侧栏">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>
    <div class="sidebar-filter" id="toc-filter-wrap">
      <input type="search" id="toc-filter" placeholder="筛选章号或章名…" autocomplete="off" />
    </div>
    <div class="sidebar-scroll" id="sidebar-scroll"></div>
  </aside>

  <!-- Main Workspace -->
  <div class="app-shell">
    <main class="main-area" id="main-area">
      <!-- Cover View -->
      <section class="cover-view" id="cover-view">
        <div class="cover-hero">
          <div class="cover-eyebrow">明汐学园特区 · 设定系校园悬疑智斗</div>
          <h1 class="cover-title">白昼复演</h1>
          <p class="cover-vol">第一卷完结全集 · 手机 / 电脑离线单文件阅读版</p>
          <p class="cover-blurb">
            跨海轻轨「白鸥线」驶入明汐学园孤岛。在这里，少年少女各自握有一条带明确条件与代价的奇特能力，校园异能奇案以七十二小时自治规则裁决胜负。高二转学生季昼随身揣着一叠写满日常琐事的白卡——只要亲眼看懂对手的原理，下一秒便由他原样复演。从 404 玻璃实验室开始，顺着一封封纯白渡鸦火漆信，一场掀翻孤岛表层常识的白昼棋局就此展开。
          </p>
          <div class="cover-stats">
            <div class="stat-box">
              <div class="stat-num">88 章</div>
              <div class="stat-label">八大篇章 · 全卷完结</div>
            </div>
            <div class="stat-box">
              <div class="stat-num">__TOTAL_WAN__ 万字</div>
              <div class="stat-label">纯汉字 __TOTAL_CJK__ 字</div>
            </div>
            <div class="stat-box">
              <div class="stat-num" id="cover-progress-val">0%</div>
              <div class="stat-label" id="cover-progress-label">尚未开始阅读</div>
            </div>
          </div>
          <div class="cover-actions">
            <button class="btn-primary" id="btn-start-read">开始阅读第 1 章</button>
            <button class="btn-secondary" id="btn-open-toc-from-cover">浏览完整目录</button>
            <button class="btn-secondary" id="btn-open-search-from-cover">全卷检索</button>
          </div>
        </div>

        <div class="arc-grid-title">第一卷 · 八大篇章速览</div>
        <div class="arc-grid" id="arc-grid"></div>
      </section>

      <!-- Reader View -->
      <article class="reader-view hidden" id="reader-view">
        <header class="chapter-head">
          <div class="chapter-arc-tag" id="ch-arc-tag"></div>
          <h2 class="chapter-title" id="ch-title"></h2>
          <div class="chapter-meta">
            <span id="ch-num-meta"></span>
            <span id="ch-words-meta"></span>
            <span id="ch-readtime-meta"></span>
          </div>
        </header>

        <div class="chapter-content" id="chapter-content"></div>

        <nav class="chapter-nav" aria-label="章节翻页">
          <button class="nav-card prev" id="btn-prev-bottom">
            <span class="nav-card-dir">← 上一章</span>
            <span class="nav-card-title" id="prev-title-bottom">无</span>
          </button>
          <button class="nav-mid" id="btn-toc-bottom">目录</button>
          <button class="nav-card next" id="btn-next-bottom">
            <span class="nav-card-dir">下一章 →</span>
            <span class="nav-card-title" id="next-title-bottom">无</span>
          </button>
        </nav>
      </article>
    </main>
  </div>

  <!-- Mobile Bottom Bar -->
  <nav class="mobile-bottom" id="mobile-bottom" aria-label="手机端阅读工具栏">
    <button class="mob-btn" id="mob-prev">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>
      <span>上一章</span>
    </button>
    <button class="mob-btn" id="mob-toc">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h11"/></svg>
      <span>目录</span>
    </button>
    <button class="mob-btn" id="mob-theme">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
      <span>昼夜</span>
    </button>
    <button class="mob-btn" id="mob-settings">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h4m4 0h8M4 17h10m4 0h2"/><circle cx="10" cy="7" r="2"/><circle cx="16" cy="17" r="2"/></svg>
      <span>排版</span>
    </button>
    <button class="mob-btn" id="mob-next">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 18 6-6-6-6"/></svg>
      <span>下一章</span>
    </button>
  </nav>

  <!-- Typography & Theme Settings Modal -->
  <div class="modal-backdrop" id="settings-modal" role="dialog" aria-modal="true" aria-label="阅读排版设置">
    <div class="sheet-card">
      <div class="sheet-head">
        <h3 class="sheet-title">阅读排版与外观</h3>
        <button class="icon-btn" id="btn-close-settings" aria-label="关闭设置">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="sheet-body">
        <div class="setting-row">
          <div class="setting-label"><span>配色主题</span></div>
          <div class="theme-grid">
            <button class="theme-chip" data-theme-val="paper" style="background:#FAF8F4;color:#1F2329">纸白</button>
            <button class="theme-chip" data-theme-val="sepia" style="background:#F3ECD9;color:#342A1F">羊皮</button>
            <button class="theme-chip" data-theme-val="mist" style="background:#EBF1EE;color:#1C2924">海雾</button>
            <button class="theme-chip" data-theme-val="night" style="background:#15171A;color:#D4D1C9">夜读</button>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-label"><span>正文字体</span></div>
          <div class="seg-group">
            <button class="seg-btn" data-font-val="serif">宋体 · 纸书质感</button>
            <button class="seg-btn" data-font-val="sans">黑体 · 现代清晰</button>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-label"><span>字号大小</span><span id="font-size-val">19px</span></div>
          <div class="range-wrap">
            <span style="font-size:13px">A-</span>
            <input type="range" id="font-size-range" min="15" max="26" step="1" value="19" />
            <span style="font-size:19px">A+</span>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-label"><span>行距</span></div>
          <div class="seg-group">
            <button class="seg-btn" data-lh-val="1.75">紧凑</button>
            <button class="seg-btn" data-lh-val="1.95">舒适</button>
            <button class="seg-btn" data-lh-val="2.2">舒展</button>
          </div>
        </div>

        <div class="setting-row desktop-only">
          <div class="setting-label"><span>桌面版心宽度</span></div>
          <div class="seg-group">
            <button class="seg-btn" data-width-val="640px">窄栏</button>
            <button class="seg-btn" data-width-val="740px">标准</button>
            <button class="seg-btn" data-width-val="880px">宽幅</button>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-label"><span>段首缩进（两字符）</span></div>
          <div class="seg-group">
            <button class="seg-btn" data-indent-val="on">开启缩进</button>
            <button class="seg-btn" data-indent-val="off">顶格排版</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Full-Text Search Modal -->
  <div class="modal-backdrop" id="search-modal" role="dialog" aria-modal="true" aria-label="全卷搜索">
    <div class="sheet-card wide">
      <div class="sheet-head">
        <h3 class="sheet-title">全卷 88 章极速搜索</h3>
        <button class="icon-btn" id="btn-close-search" aria-label="关闭搜索">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="search-input-row">
        <input type="search" id="global-search-input" placeholder="输入人物、能力或线索关键词，如：蓝色耳机、售货机、陆闻声…" autocomplete="off" />
      </div>
      <div class="search-results" id="search-results">
        <div class="empty-state">输入至少 1 个关键词，瞬时检索全卷 71 万字正文与章名。<br/>桌面端可随时按 <code>/</code> 呼出搜索，<code>←</code> <code>→</code> 切换章节。</div>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script id="novel-data" type="application/json">__NOVEL_JSON__</script>

  <script>
    (function () {
      const DATA = JSON.parse(document.getElementById("novel-data").textContent);
      const CHAPTERS = DATA.chapters;
      const ARCS = DATA.arcs;
      const STORAGE_KEY = "baizhou_fuyan_vol1_reader_v1";

      const THEME_COLORS = {
        paper: "#FAF8F4",
        sepia: "#F3ECD9",
        mist: "#EBF1EE",
        night: "#15171A"
      };

      const defaultState = {
        view: "cover", // "cover" | "reader"
        chapter: 1,
        scrollRatio: 0,
        readChapters: [],
        bookmarks: [],
        prefs: {
          theme: "paper",
          font: "serif",
          size: window.innerWidth <= 720 ? 18 : 19,
          lh: "1.95",
          width: "740px",
          indent: "on"
        }
      };

      function loadState() {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) return structuredClone(defaultState);
          const parsed = JSON.parse(raw);
          return {
            ...structuredClone(defaultState),
            ...parsed,
            prefs: { ...defaultState.prefs, ...(parsed.prefs || {}) }
          };
        } catch (e) {
          return structuredClone(defaultState);
        }
      }

      const state = loadState();
      let sidebarTab = "toc";
      let sidebarOpen = window.innerWidth >= 1060;
      let activeHighlight = "";
      let toastTimer = null;

      function saveState() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
      }

      function showToast(msg) {
        const el = document.getElementById("toast");
        el.textContent = msg;
        el.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove("show"), 2000);
      }

      // ========= Apply Preferences =========
      function applyPrefs() {
        const p = state.prefs;
        document.documentElement.setAttribute("data-theme", p.theme);
        document.documentElement.setAttribute("data-font", p.font);
        document.documentElement.style.setProperty("--reader-size", p.size + "px");
        document.documentElement.style.setProperty("--reader-lh", p.lh);
        document.documentElement.style.setProperty("--reader-width", p.width);
        document.body.classList.toggle("no-indent", p.indent === "off");
        const meta = document.getElementById("meta-theme-color");
        if (meta) meta.setAttribute("content", THEME_COLORS[p.theme] || "#FAF8F4");

        // Sync settings UI
        document.querySelectorAll("[data-theme-val]").forEach(b => b.classList.toggle("active", b.dataset.themeVal === p.theme));
        document.querySelectorAll("[data-font-val]").forEach(b => b.classList.toggle("active", b.dataset.fontVal === p.font));
        document.querySelectorAll("[data-lh-val]").forEach(b => b.classList.toggle("active", b.dataset.lhVal === String(p.lh)));
        document.querySelectorAll("[data-width-val]").forEach(b => b.classList.toggle("active", b.dataset.widthVal === p.width));
        document.querySelectorAll("[data-indent-val]").forEach(b => b.classList.toggle("active", b.dataset.indentVal === p.indent));
        document.getElementById("font-size-range").value = p.size;
        document.getElementById("font-size-val").textContent = p.size + "px";
      }

      // ========= Sidebar =========
      function setSidebar(open) {
        sidebarOpen = open;
        const sb = document.getElementById("sidebar");
        const bd = document.getElementById("sidebar-backdrop");
        sb.classList.toggle("open", open);
        bd.classList.toggle("open", open);
        document.body.classList.toggle("sidebar-pinned", open && window.innerWidth >= 1060);
        document.getElementById("btn-toc").classList.toggle("active", open);
      }

      function renderSidebar() {
        const scrollEl = document.getElementById("sidebar-scroll");
        const filterWrap = document.getElementById("toc-filter-wrap");
        document.getElementById("tab-bookmarks").textContent = `书签 (${state.bookmarks.length})`;

        if (sidebarTab === "bookmarks") {
          filterWrap.classList.add("hidden");
          if (!state.bookmarks.length) {
            scrollEl.innerHTML = '<div class="empty-state">暂无书签。<br/>阅读时点击顶部「书签」图标，即可精准收藏当前章节与位置。</div>';
            return;
          }
          scrollEl.innerHTML = state.bookmarks.map((bm, idx) => `
            <div class="bookmark-item" data-bm-idx="${idx}">
              <div class="bookmark-top">
                <span>第 ${bm.chapter} 章 · ${escapeHtml(bm.title)}</span>
                <button class="bookmark-del" data-del-bm="${idx}" title="删除书签">删除</button>
              </div>
              <div class="bookmark-snippet">${escapeHtml(bm.snippet || "章节起始处")}</div>
            </div>
          `).join("");
          return;
        }

        filterWrap.classList.remove("hidden");
        const q = document.getElementById("toc-filter").value.trim().toLowerCase();
        const readSet = new Set(state.readChapters);

        if (q) {
          const matches = CHAPTERS.filter(c =>
            (`第${c.num}章 ${c.num} ${c.title}`).toLowerCase().includes(q)
          );
          if (!matches.length) {
            scrollEl.innerHTML = '<div class="empty-state">没有匹配的章节</div>';
            return;
          }
          scrollEl.innerHTML = `<div class="arc-list">${matches.map(c => tocItemHtml(c, readSet)).join("")}</div>`;
          return;
        }

        scrollEl.innerHTML = ARCS.map(arc => {
          const arcChs = CHAPTERS.filter(c => c.arc === arc.id);
          return `
            <div class="arc-group" data-arc-id="${arc.id}">
              <button class="arc-header" type="button">
                <span>${escapeHtml(arc.name)}</span>
                <svg class="arc-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
              </button>
              <div class="arc-list">${arcChs.map(c => tocItemHtml(c, readSet)).join("")}</div>
            </div>
          `;
        }).join("");

        const activeBtn = scrollEl.querySelector(".toc-item.active");
        if (activeBtn && sidebarOpen) {
          activeBtn.scrollIntoView({ block: "center", behavior: "instant" });
        }
      }

      function tocItemHtml(c, readSet) {
        const isActive = state.view === "reader" && state.chapter === c.num;
        const isRead = readSet.has(c.num);
        return `
          <button class="toc-item${isActive ? " active" : ""}" data-ch="${c.num}" type="button">
            <span class="toc-item-main">
              <span class="toc-num">${String(c.num).padStart(2, "0")}</span>
              <span class="toc-title">${escapeHtml(c.title)}</span>
            </span>
            <span class="toc-meta">
              ${isRead ? '<span class="read-dot" title="已读"></span>' : ""}
              <span>${(c.chars / 1000).toFixed(1)}k</span>
            </span>
          </button>
        `;
      }

      // ========= Cover View =========
      function renderCover() {
        state.view = "cover";
        document.body.classList.remove("chrome-hidden");
        document.getElementById("cover-view").classList.remove("hidden");
        document.getElementById("reader-view").classList.add("hidden");
        document.getElementById("progress-fill").style.width = "0%";
        document.getElementById("topbar-title").textContent = "《白昼复演》第一卷";
        document.getElementById("topbar-sub").textContent = `全 ${CHAPTERS.length} 章 · ${DATA.totalChars.toLocaleString()} 字`;
        document.getElementById("btn-cover").classList.add("active");
        document.getElementById("btn-bookmark").classList.remove("active");

        const pct = Math.round((state.readChapters.length / CHAPTERS.length) * 100);
        document.getElementById("cover-progress-val").textContent = pct + "%";
        const hasProgress = state.readChapters.length > 0 || state.chapter > 1 || state.scrollRatio > 0.02;
        const currentChObj = CHAPTERS[state.chapter - 1] || CHAPTERS[0];
        document.getElementById("cover-progress-label").textContent = hasProgress
          ? `上次读至第 ${currentChObj.num} 章`
          : "尚未开始阅读";
        document.getElementById("btn-start-read").textContent = hasProgress
          ? `继续阅读 · 第 ${currentChObj.num} 章 ${currentChObj.title}`
          : "开始阅读 · 第 1 章";

        const arcGrid = document.getElementById("arc-grid");
        arcGrid.innerHTML = ARCS.map(arc => `
          <button class="arc-card" data-jump-ch="${arc.range[0]}" type="button">
            <div class="arc-card-top">
              <span class="arc-card-name">${escapeHtml(arc.name)}</span>
              <span class="arc-card-range">第 ${arc.range[0]}–${arc.range[1]} 章</span>
            </div>
            <div class="arc-card-desc">${escapeHtml(arc.desc)}</div>
          </button>
        `).join("");

        updateMobileNavState();
        renderSidebar();
        saveState();
        window.scrollTo(0, 0);
      }

      // ========= Reader View =========
      function openChapter(num, opts = {}) {
        const clamped = Math.max(1, Math.min(CHAPTERS.length, num));
        const ch = CHAPTERS[clamped - 1];
        const arc = ARCS.find(a => a.id === ch.arc) || ARCS[0];

        state.view = "reader";
        state.chapter = clamped;
        if (!state.readChapters.includes(clamped)) {
          state.readChapters.push(clamped);
        }

        document.getElementById("cover-view").classList.add("hidden");
        document.getElementById("reader-view").classList.remove("hidden");
        document.getElementById("btn-cover").classList.remove("active");

        document.getElementById("ch-arc-tag").textContent = arc.name;
        document.getElementById("ch-title").textContent = `第 ${ch.num} 章　${ch.title}`;
        document.getElementById("ch-num-meta").textContent = `全卷进度 ${ch.num} / ${CHAPTERS.length}`;
        document.getElementById("ch-words-meta").textContent = `本章约 ${ch.chars.toLocaleString()} 字`;
        document.getElementById("ch-readtime-meta").textContent = `预计阅读 ${Math.max(1, Math.round(ch.chars / 500))} 分钟`;

        document.getElementById("topbar-title").textContent = `第 ${ch.num} 章　${ch.title}`;
        document.getElementById("topbar-sub").textContent = `${arc.name} · ${ch.num}/${CHAPTERS.length}`;

        const contentEl = document.getElementById("chapter-content");
        contentEl.innerHTML = ch.html;

        // Highlight search hit if jumping from search
        activeHighlight = opts.highlight || "";
        if (activeHighlight) {
          highlightTerm(contentEl, activeHighlight);
        }

        // Prev / Next footer buttons
        const prevBtn = document.getElementById("btn-prev-bottom");
        const nextBtn = document.getElementById("btn-next-bottom");
        if (clamped > 1) {
          prevBtn.disabled = false;
          document.getElementById("prev-title-bottom").textContent = `第 ${clamped - 1} 章 ${CHAPTERS[clamped - 2].title}`;
        } else {
          prevBtn.disabled = true;
          document.getElementById("prev-title-bottom").textContent = "已是第一章";
        }
        if (clamped < CHAPTERS.length) {
          nextBtn.disabled = false;
          document.getElementById("next-title-bottom").textContent = `第 ${clamped + 1} 章 ${CHAPTERS[clamped].title}`;
        } else {
          nextBtn.disabled = true;
          document.getElementById("next-title-bottom").textContent = "第一卷完";
        }

        updateBookmarkButton();
        updateMobileNavState();
        renderSidebar();

        if (window.innerWidth < 1060) {
          setSidebar(false);
        }

        requestAnimationFrame(() => {
          suppressAutoHideUntil = Date.now() + 450;
          document.body.classList.remove("chrome-hidden");
          if (opts.highlight) {
            const firstHit = contentEl.querySelector("mark.search-hit");
            if (firstHit) {
              firstHit.scrollIntoView({ behavior: "smooth", block: "center" });
              lastY = window.scrollY;
              updateScrollProgress();
              return;
            }
          }
          if (typeof opts.scrollRatio === "number" && opts.scrollRatio > 0) {
            const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            window.scrollTo(0, Math.round(maxScroll * opts.scrollRatio));
          } else {
            window.scrollTo(0, 0);
          }
          lastY = window.scrollY;
          state.scrollRatio = opts.scrollRatio || 0;
          updateScrollProgress();
          saveState();
        });
      }

      function highlightTerm(container, term) {
        if (!term) return;
        const lowerTerm = term.toLowerCase();
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let node;
        while ((node = walker.nextNode())) {
          if (node.nodeValue.toLowerCase().includes(lowerTerm)) nodes.push(node);
        }
        let hits = 0;
        for (const tn of nodes) {
          if (hits > 60) break;
          const text = tn.nodeValue;
          const frag = document.createDocumentFragment();
          let last = 0;
          const lower = text.toLowerCase();
          let pos;
          while ((pos = lower.indexOf(lowerTerm, last)) !== -1) {
            if (pos > last) frag.appendChild(document.createTextNode(text.slice(last, pos)));
            const mark = document.createElement("mark");
            mark.className = "search-hit";
            mark.textContent = text.slice(pos, pos + term.length);
            frag.appendChild(mark);
            last = pos + term.length;
            hits++;
          }
          if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
          tn.parentNode.replaceChild(frag, tn);
        }
      }

      function updateMobileNavState() {
        const isReader = state.view === "reader";
        document.getElementById("mob-prev").disabled = !isReader || state.chapter <= 1;
        document.getElementById("mob-next").disabled = !isReader || state.chapter >= CHAPTERS.length;
      }

      function updateBookmarkButton() {
        const has = state.view === "reader" && state.bookmarks.some(b => b.chapter === state.chapter);
        document.getElementById("btn-bookmark").classList.toggle("active", has);
      }

      function toggleBookmark() {
        if (state.view !== "reader") {
          showToast("进入章节阅读后可添加书签");
          return;
        }
        const ch = CHAPTERS[state.chapter - 1];
        const ratio = getScrollRatio();
        // Grab first visible paragraph snippet
        let snippet = "";
        const paras = document.querySelectorAll("#chapter-content p");
        for (const p of paras) {
          const r = p.getBoundingClientRect();
          if (r.bottom > 70) {
            snippet = p.textContent.trim().slice(0, 68);
            break;
          }
        }
        const existingIdx = state.bookmarks.findIndex(b => b.chapter === ch.num && Math.abs(b.scrollRatio - ratio) < 0.08);
        if (existingIdx !== -1) {
          state.bookmarks.splice(existingIdx, 1);
          showToast(`已移除第 ${ch.num} 章此处书签`);
        } else {
          state.bookmarks.unshift({
            chapter: ch.num,
            title: ch.title,
            scrollRatio: ratio,
            snippet: snippet || getPlain(ch).slice(0, 68),
            ts: Date.now()
          });
          showToast(`已添加书签：第 ${ch.num} 章`);
        }
        updateBookmarkButton();
        renderSidebar();
        saveState();
      }

      // ========= Scroll & Auto-Hide Chrome =========
      function getScrollRatio() {
        const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        return Math.max(0, Math.min(1, window.scrollY / maxScroll));
      }

      let lastY = 0;
      let scrollSaveTimer = null;
      let suppressAutoHideUntil = 0;

      function updateScrollProgress() {
        if (state.view !== "reader") return;
        const ratio = getScrollRatio();
        document.getElementById("progress-fill").style.width = (ratio * 100).toFixed(2) + "%";
        state.scrollRatio = ratio;
      }

      window.addEventListener("scroll", () => {
        if (state.view !== "reader") return;
        updateScrollProgress();

        const y = window.scrollY;
        if (window.innerWidth <= 720 && Date.now() >= suppressAutoHideUntil) {
          if (y > 100 && y > lastY + 12) {
            document.body.classList.add("chrome-hidden");
          } else if (y < lastY - 12 || y < 40) {
            document.body.classList.remove("chrome-hidden");
          }
        }
        lastY = y;

        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = setTimeout(saveState, 350);
      }, { passive: true });

      // Tap center of mobile reader text to toggle chrome cleanly
      document.getElementById("chapter-content").addEventListener("click", (e) => {
        if (window.innerWidth > 720) return;
        if (window.getSelection && window.getSelection().toString()) return;
        if (e.target.closest("a, button")) return;
        document.body.classList.toggle("chrome-hidden");
      });

      // ========= Full-Text Search =========
      function getPlain(ch) {
        if (ch._plain === undefined) {
          ch._plain = ch.html
            .replace(/<[^>]+>/g, " ")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, "&")
            .replace(/\s+/g, " ")
            .trim();
        }
        return ch._plain;
      }

      function highlightExcerpt(excerpt, q) {
        const lowerEx = excerpt.toLowerCase();
        const lowerQ = q.toLowerCase();
        let out = "";
        let last = 0;
        let pos;
        while ((pos = lowerEx.indexOf(lowerQ, last)) !== -1) {
          if (pos > last) out += escapeHtml(excerpt.slice(last, pos));
          out += `<mark>${escapeHtml(excerpt.slice(pos, pos + q.length))}</mark>`;
          last = pos + q.length;
        }
        if (last < excerpt.length) out += escapeHtml(excerpt.slice(last));
        return out;
      }

      function runGlobalSearch(rawQ) {
        const q = rawQ.trim();
        const box = document.getElementById("search-results");
        if (!q) {
          box.innerHTML = '<div class="empty-state">输入至少 1 个关键词，瞬时检索全卷 71 万字正文与章名。<br/>桌面端可随时按 <code>/</code> 呼出搜索，<code>←</code> <code>→</code> 切换章节。</div>';
          return;
        }
        const lower = q.toLowerCase();
        const hits = [];
        for (const ch of CHAPTERS) {
          const titleHit = ch.title.toLowerCase().includes(lower);
          const plain = getPlain(ch);
          const pLower = plain.toLowerCase();
          let pos = pLower.indexOf(lower);
          if (titleHit || pos !== -1) {
            let excerpt = "";
            if (pos !== -1) {
              const start = Math.max(0, pos - 28);
              const end = Math.min(plain.length, pos + q.length + 52);
              excerpt = (start > 0 ? "…" : "") + plain.slice(start, end) + (end < plain.length ? "…" : "");
            } else {
              excerpt = plain.slice(0, 80) + "…";
            }
            hits.push({ ch, excerpt });
            if (hits.length >= 60) break;
          }
        }
        if (!hits.length) {
          box.innerHTML = `<div class="empty-state">未在全卷 88 章中找到“${escapeHtml(q)}”</div>`;
          return;
        }
        box.innerHTML = `<div class="search-status">共匹配到 ${hits.length}${hits.length === 60 ? "+" : ""} 个章节</div>` +
          hits.map(h => {
            const marked = highlightExcerpt(h.excerpt, q);
            return `
              <button class="search-item" data-search-ch="${h.ch.num}" type="button">
                <div class="search-item-head">第 ${h.ch.num} 章　${escapeHtml(h.ch.title)}</div>
                <div class="search-item-text">${marked}</div>
              </button>
            `;
          }).join("");
      }

      // ========= Utilities =========
      function escapeHtml(s) {
        return String(s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      // ========= Event Bindings =========
      document.getElementById("btn-toc").addEventListener("click", () => setSidebar(!sidebarOpen));
      document.getElementById("btn-close-sidebar").addEventListener("click", () => setSidebar(false));
      document.getElementById("sidebar-backdrop").addEventListener("click", () => setSidebar(false));
      document.getElementById("btn-toc-bottom").addEventListener("click", () => setSidebar(true));
      document.getElementById("mob-toc").addEventListener("click", () => setSidebar(true));
      document.getElementById("btn-open-toc-from-cover").addEventListener("click", () => setSidebar(true));

      document.getElementById("btn-cover").addEventListener("click", renderCover);
      document.getElementById("btn-start-read").addEventListener("click", () => {
        openChapter(state.chapter || 1, { scrollRatio: state.scrollRatio || 0 });
      });

      document.getElementById("topbar-center").addEventListener("click", () => {
        if (state.view === "reader") window.scrollTo({ top: 0, behavior: "smooth" });
      });

      document.getElementById("btn-bookmark").addEventListener("click", toggleBookmark);

      // Prev / Next
      document.getElementById("btn-prev-bottom").addEventListener("click", () => openChapter(state.chapter - 1));
      document.getElementById("btn-next-bottom").addEventListener("click", () => openChapter(state.chapter + 1));
      document.getElementById("mob-prev").addEventListener("click", () => openChapter(state.chapter - 1));
      document.getElementById("mob-next").addEventListener("click", () => openChapter(state.chapter + 1));

      // Mobile quick day/night toggle
      document.getElementById("mob-theme").addEventListener("click", () => {
        state.prefs.theme = state.prefs.theme === "night" ? "paper" : "night";
        applyPrefs();
        saveState();
        showToast(state.prefs.theme === "night" ? "已切换夜读模式" : "已切换纸白模式");
      });

      // Sidebar tabs & clicks
      document.querySelectorAll(".sidebar-tab").forEach(btn => {
        btn.addEventListener("click", () => {
          sidebarTab = btn.dataset.tab;
          document.querySelectorAll(".sidebar-tab").forEach(t => t.classList.toggle("active", t === btn));
          renderSidebar();
        });
      });

      document.getElementById("toc-filter").addEventListener("input", renderSidebar);

      document.getElementById("sidebar-scroll").addEventListener("click", (e) => {
        const arcBtn = e.target.closest(".arc-header");
        if (arcBtn) {
          arcBtn.parentElement.classList.toggle("collapsed");
          return;
        }
        const chBtn = e.target.closest(".toc-item");
        if (chBtn) {
          openChapter(Number(chBtn.dataset.ch));
          return;
        }
        const delBtn = e.target.closest("[data-del-bm]");
        if (delBtn) {
          e.stopPropagation();
          state.bookmarks.splice(Number(delBtn.dataset.delBm), 1);
          updateBookmarkButton();
          renderSidebar();
          saveState();
          return;
        }
        const bmItem = e.target.closest(".bookmark-item");
        if (bmItem) {
          const bm = state.bookmarks[Number(bmItem.dataset.bmIdx)];
          if (bm) openChapter(bm.chapter, { scrollRatio: bm.scrollRatio });
        }
      });

      document.getElementById("arc-grid").addEventListener("click", (e) => {
        const card = e.target.closest(".arc-card");
        if (card) openChapter(Number(card.dataset.jumpCh));
      });

      // Settings modal
      const settingsModal = document.getElementById("settings-modal");
      const openSettings = () => settingsModal.classList.add("open");
      const closeSettings = () => settingsModal.classList.remove("open");
      document.getElementById("btn-settings").addEventListener("click", openSettings);
      document.getElementById("mob-settings").addEventListener("click", openSettings);
      document.getElementById("btn-close-settings").addEventListener("click", closeSettings);
      settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) closeSettings(); });

      document.querySelectorAll("[data-theme-val]").forEach(b => b.addEventListener("click", () => {
        state.prefs.theme = b.dataset.themeVal; applyPrefs(); saveState();
      }));
      document.querySelectorAll("[data-font-val]").forEach(b => b.addEventListener("click", () => {
        state.prefs.font = b.dataset.fontVal; applyPrefs(); saveState();
      }));
      document.getElementById("font-size-range").addEventListener("input", (e) => {
        state.prefs.size = Number(e.target.value); applyPrefs(); saveState();
      });
      document.querySelectorAll("[data-lh-val]").forEach(b => b.addEventListener("click", () => {
        state.prefs.lh = b.dataset.lhVal; applyPrefs(); saveState();
      }));
      document.querySelectorAll("[data-width-val]").forEach(b => b.addEventListener("click", () => {
        state.prefs.width = b.dataset.widthVal; applyPrefs(); saveState();
      }));
      document.querySelectorAll("[data-indent-val]").forEach(b => b.addEventListener("click", () => {
        state.prefs.indent = b.dataset.indentVal; applyPrefs(); saveState();
      }));

      // Search modal
      const searchModal = document.getElementById("search-modal");
      const searchInput = document.getElementById("global-search-input");
      const openSearch = () => {
        searchModal.classList.add("open");
        setTimeout(() => searchInput.focus(), 40);
      };
      const closeSearch = () => searchModal.classList.remove("open");
      document.getElementById("btn-search").addEventListener("click", openSearch);
      document.getElementById("btn-open-search-from-cover").addEventListener("click", openSearch);
      document.getElementById("btn-close-search").addEventListener("click", closeSearch);
      searchModal.addEventListener("click", (e) => { if (e.target === searchModal) closeSearch(); });

      let searchDebounce = null;
      searchInput.addEventListener("input", () => {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => runGlobalSearch(searchInput.value), 120);
      });
      document.getElementById("search-results").addEventListener("click", (e) => {
        const item = e.target.closest(".search-item");
        if (!item) return;
        const q = searchInput.value.trim();
        closeSearch();
        openChapter(Number(item.dataset.searchCh), { highlight: q });
      });

      // Keyboard shortcuts (Desktop)
      window.addEventListener("keydown", (e) => {
        const inInput = ["INPUT", "TEXTAREA"].includes(document.activeElement.tagName);
        if (e.key === "Escape") {
          closeSettings();
          closeSearch();
          if (window.innerWidth < 1060) setSidebar(false);
          return;
        }
        if (inInput) return;
        if (e.key === "/") {
          e.preventDefault();
          openSearch();
        } else if (e.key === "m" || e.key === "M") {
          setSidebar(!sidebarOpen);
        } else if (e.key === "s" || e.key === "S") {
          settingsModal.classList.toggle("open");
        } else if (state.view === "reader" && e.key === "ArrowLeft" && state.chapter > 1) {
          openChapter(state.chapter - 1);
        } else if (state.view === "reader" && e.key === "ArrowRight" && state.chapter < CHAPTERS.length) {
          openChapter(state.chapter + 1);
        }
      });

      window.addEventListener("resize", () => {
        document.body.classList.toggle("sidebar-pinned", sidebarOpen && window.innerWidth >= 1060);
      });

      // ========= Boot =========
      applyPrefs();
      setSidebar(sidebarOpen);
      if (state.view === "reader") {
        openChapter(state.chapter, { scrollRatio: state.scrollRatio });
      } else {
        renderCover();
      }
    })();
  </script>
</body>
</html>
"""


def main():
    chapters, total_non_ws, total_cjk = load_chapters()
    payload = {
        "title": "白昼复演",
        "volume": "第一卷",
        "totalChars": total_non_ws,
        "totalCjk": total_cjk,
        "arcs": ARCS,
        "chapters": chapters,
    }
    # Escape </script> safely inside inline JSON script tag
    json_str = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

    out = (
        HTML_TEMPLATE.replace("__TOTAL_NON_WS__", f"{total_non_ws:,}")
        .replace("__TOTAL_WAN__", f"{total_non_ws / 10000:.1f}")
        .replace("__TOTAL_CJK__", f"{total_cjk:,}")
        .replace("__NOVEL_JSON__", json_str)
    )
    OUTPUT_HTML.write_text(out, encoding="utf-8")
    size_mb = OUTPUT_HTML.stat().st_size / (1024 * 1024)
    print(f"Built {OUTPUT_HTML}")
    print(f"Chapters: {len(chapters)} | Non-ws: {total_non_ws:,} | Pure CJK: {total_cjk:,} | Size: {size_mb:.2f} MB")


if __name__ == "__main__":
    main()
