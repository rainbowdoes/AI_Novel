// Deterministic draft checks shared by the director page and the review queue.
// They do not judge literary quality; they catch mechanical failures a model's
// self-assessment tends to miss.

export type LintResult = { blocking: string[]; warnings: string[]; stats: { words: number; target: number; repeated: string[]; selfRepeat: string[] } };

const compact = (s: string) => s.replace(/\s/g, "");
const sentences = (s: string) => compact(s).split(/[。！？!?…]+/).map(x => x.replace(/[“”「」『』"]/g, "")).filter(Boolean);

/** Parse a target length like "约 1800 字", "2000-3000字" or "3k"; 0 when unknown. */
export function targetWords(length: string) {
  const s = length.replace(/,/g, "");
  const k = s.match(/(\d+(?:\.\d+)?)\s*[kK千]/);
  if (k) return Math.round(Number(k[1]) * 1000);
  const w = s.match(/(\d+(?:\.\d+)?)\s*万/);
  if (w) return Math.round(Number(w[1]) * 10000);
  const nums = (s.match(/\d+/g) ?? []).map(Number).filter(n => n >= 100);
  if (!nums.length) return 0;
  return nums.length >= 2 ? Math.round((nums[0] + nums[1]) / 2) : nums[0];
}

/** Words listed after "禁词：" / "禁用词：" lines in limits or constraints, separated by 、，, or spaces. */
export function bannedWords(...texts: string[]) {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(/禁(?:用)?词[：:]\s*([^\n]+)/g))
    for (const w of m[1].split(/[、，,;；\s]+/)) if (w.trim().length >= 1) out.add(w.trim());
  return [...out];
}

export function lintDraft(o: { body: string; length: string; previous: string[]; banned?: string[]; partial?: boolean }): LintResult {
  const blocking: string[] = [], warnings: string[] = [];
  const words = compact(o.body).length, target = o.partial ? 0 : targetWords(o.length);
  if (target) {
    // Advisory only: a deliberately short or long chapter is the author's call.
    const r = words / target;
    if (r < 0.4 || r > 2.5) warnings.push("字数 " + words + "，与目标约 " + target + " 字相差过大。");
    else if (r < 0.6 || r > 1.6) warnings.push("字数 " + words + "，偏离目标约 " + target + " 字。");
  }
  const seen = new Set(o.previous.flatMap(s => sentences(s.slice(-12000))));
  const mine = sentences(o.body);
  const repeated = [...new Set(mine.filter(s => s.length >= 12 && seen.has(s)))];
  if (repeated.length >= 3) blocking.push("有 " + repeated.length + " 句与前文完全相同，疑似复述前章：「" + repeated[0].slice(0, 24) + "」");
  else if (repeated.length) warnings.push("有 " + repeated.length + " 句与前文相同：「" + repeated[0].slice(0, 24) + "」");
  const counts = new Map<string, number>();
  for (const p of o.body.split(/\n+/).map(x => compact(x)).filter(x => x.length >= 20)) counts.set(p, (counts.get(p) ?? 0) + 1);
  const selfRepeat = [...counts].filter(([, n]) => n > 1).map(([p]) => p);
  if (selfRepeat.length) warnings.push("本章有 " + selfRepeat.length + " 段重复出现，可能是模型复读：「" + selfRepeat[0].slice(0, 24) + "」");
  const hits = (o.banned ?? []).filter(w => o.body.includes(w));
  if (hits.length) blocking.push("出现禁词：" + hits.slice(0, 8).join("、"));
  return { blocking, warnings, stats: { words, target, repeated: repeated.slice(0, 5), selfRepeat: selfRepeat.slice(0, 3) } };
}
