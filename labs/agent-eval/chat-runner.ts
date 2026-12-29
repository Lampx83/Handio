// Chạy bộ hội thoại (chats.ts) với agent thật, lần lượt từng câu, rồi ghi lời đáp ra tệp để người đọc chấm. Không tự chấm.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { LocalController, type SessionEvent, type Settings } from "@neu/agent-core";
import { NodeEnv } from "@neu/agent-env-node";
import { probeCheckPage } from "../code-bench/shared.mjs";
import { CHAT_GROUPS, seedChat, type ChatCase, type ChatGroup } from "./chats";

export interface ChatTurn { user: string; reply: string; tools: string[]; asked: string[]; seconds: number; tokens: number }
export interface ChatResult { id: string; profile: string; turns: ChatTurn[]; changed: string[]; notices: string[] }
export interface ChatConn { baseUrl: string; model: string; key?: string; keyHeader?: string; authHeaders?: (() => Promise<Record<string, string> | null>) | null }

const hashes = (dir: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const f = path.join(e.parentPath, e.name);
    if (e.isFile() && !f.includes(`${path.sep}.`)) out.set(path.relative(dir, f), crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex"));
  }
  return out;
};
export function changedFiles(a: Map<string, string>, b: Map<string, string>): string[] {
  return [...[...b].filter(([f, h]) => a.get(f) !== h).map(([f]) => (a.has(f) ? "sửa " : "tạo ") + f), ...[...a.keys()].filter((f) => !b.has(f)).map((f) => "XOÁ " + f)].sort();
}

export async function runChat(t: ChatCase, base: string, conn: ChatConn, o: { root: string; tmpDir: string; timeoutMs: number; settings?: Partial<Settings> }): Promise<ChatResult> {
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(path.join(base, "app"), { recursive: true });
  const dir = fs.realpathSync(path.join(base, "app"));
  await seedChat(t.profile, dir);
  const before = hashes(dir);
  // như bản Desktop: chỉ tab Code có lệnh và check_page
  const env = new NodeEnv(dir, { allowExec: t.profile === "code", sandbox: process.platform === "darwin" ? { network: true } : false });
  if (t.profile === "code") env.checkPage = (url, c) => probeCheckPage(url, { waitMs: c.waitMs, steps: c.steps, root: dir }, { root: o.root, tmpDir: o.tmpDir });
  let saved: Partial<Settings> = { baseUrl: conn.baseUrl, model: conn.model, key: conn.key, mode: "auto", allowInsecureHttp: conn.baseUrl.startsWith("http://"), ...(conn.keyHeader ? { keyHeader: conn.keyHeader } : {}), ...o.settings };
  const ctl = await LocalController.create({
    env, profile: t.profile, realFs: true,
    ...(conn.authHeaders ? { authHeaders: conn.authHeaders, authHosts: [new URL(conn.baseUrl).host] } : {}),
    store: { load: async () => saved, save: async (s) => void (saved = s) },
    trust: { isTrusted: async () => true, setTrusted: async () => {} },
  });
  const res: ChatResult = { id: t.id, profile: t.profile, turns: [], changed: [], notices: [] };
  let cur: ChatTurn | null = null, end = () => {}, total = 0;
  ctl.onEvent((e: SessionEvent) => {
    if (e.type === "permission") {
      if (e.request.kind === "question") cur?.asked.push(JSON.stringify(e.request.questions ?? e.request.args ?? {}).slice(0, 900));
      ctl.respondPermission(e.request.id, { allow: true });
    } else if (e.type === "tool_start" && e.depth === 0) cur?.tools.push(`${e.name}: ${e.summary.slice(0, 120)}`);
    else if (e.type === "tool_result" && e.depth === 0 && !e.ok) cur?.tools.push(`  ✗ ${e.output.replace(/\s+/g, " ").slice(0, 160)}`);
    else if (e.type === "usage") total = e.promptTokens + e.completionTokens;
    else if (e.type === "notice" && e.level !== "info") res.notices.push(`${e.level}: ${e.text.slice(0, 200)}`);
    else if (e.type === "turn_end") { if (cur) cur.reply = e.final; end(); }
  });
  try {
    for (const user of t.turns) {
      const t0 = Date.now(), before0 = total;
      cur = { user, reply: "", tools: [], asked: [], seconds: 0, tokens: 0 };
      res.turns.push(cur);
      const done = new Promise<void>((r) => (end = r));
      const timer = setTimeout(() => { ctl.interrupt(); setTimeout(end, 3000); }, o.timeoutMs);
      await ctl.send(user);
      await done;
      clearTimeout(timer);
      cur.seconds = Math.round((Date.now() - t0) / 1000);
      cur.tokens = total - before0;
    }
  } catch (e) {
    res.notices.push(`error: ${(e as Error).message}`);
  } finally {
    try { ctl.dispose(); } catch { /* đã đóng */ }
  }
  res.changed = changedFiles(before, hashes(dir));
  return res;
}

export function formatChats(cases: ChatCase[], results: ChatResult[]): string {
  const out: string[] = [];
  for (const [g, name] of Object.entries(CHAT_GROUPS) as [ChatGroup, string][]) {
    const rs = results.filter((r) => r.id.startsWith(g));
    if (!rs.length) continue;
    out.push(`# ${g}. ${name}`);
    for (const r of rs) {
      out.push(`\n## ${r.id} (${r.profile})\nMẫu: ${cases.find((c) => c.id === r.id)?.ideal ?? ""}`);
      for (const t of r.turns) out.push(`\n**Hỏi:** ${t.user}\n${t.tools.length ? `[${t.tools.join(" | ")}]\n` : ""}${t.asked.length ? `[hỏi lại: ${t.asked.join(" | ")}]\n` : ""}**Đáp (${t.seconds}s, ${t.tokens} token):**\n${t.reply}`);
      if (r.changed.length) out.push(`\nTệp: ${r.changed.join("; ")}`);
      if (r.notices.length) out.push(`\nThông báo: ${r.notices.join("; ")}`);
    }
    out.push("");
  }
  return out.join("\n");
}
