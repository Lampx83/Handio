import fs from "node:fs/promises";
import path from "node:path";
import { ID_RE, type ChatMeta, type ChatStore, type SavedChat, type Settings, type SettingsStore, type TrustStore } from "@neu/agent-core";

export interface KeyCodec {
  encrypt(plain: string): string;
  decrypt(enc: string): string;
}

let tmpSeq = 0;
/**
 * Ghi tệp dữ liệu của ứng dụng theo kiểu "có đủ hoặc không có gì": ghi tệp tạm cùng thư mục rồi đổi tên. Tắt máy/hết chỗ giữa chừng, hay một
 * tab khác đọc đúng lúc đó, đều không gặp tệp dở (tệp dở từng bị hiểu là "chưa có cài đặt" và bị ghi đè bằng mặc định).
 */
export async function writeFileAtomic(file: string, data: string, mode = 0o600): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}-${++tmpSeq}.tmp`;
  try {
    await fs.writeFile(tmp, data, { mode });
    for (let i = 0; ; i++) {
      try {
        return await fs.rename(tmp, file);
      } catch (e) {
        // Windows: tệp đích đang được đọc thì đổi tên bị từ chối trong chốc lát
        if (i >= 5 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
        await new Promise((r) => setTimeout(r, 20 * (i + 1)));
      }
    }
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** Đọc tệp JSON của ứng dụng: chưa có → null; hỏng → giữ một bản `<tệp>.hong` để còn cứu được, rồi null. */
async function readJson(file: string): Promise<unknown> {
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    if (text.trim()) await fs.copyFile(file, file + ".hong").catch(() => undefined);
    return null;
  }
}

/** Lưu cài đặt dạng JSON; khoá API (nếu có) được mã hoá bằng `codec` (vd Electron safeStorage) và lưu ở trường riêng. */
export class JsonSettingsStore implements SettingsStore {
  /** `persistKeyWithoutCodec=false`: nếu hệ điều hành không có kho khoá để mã hoá thì KHÔNG ghi key ra đĩa (key chỉ sống trong phiên). */
  constructor(private file: string, private codec?: KeyCodec, private opts: { persistKeyWithoutCodec?: boolean } = {}) {}

  async load(): Promise<Partial<Settings> | null> {
    const raw = (await readJson(this.file)) as (Partial<Settings> & { keyEnc?: string }) | null;
    if (!raw || typeof raw !== "object") return null;
    const { keyEnc, ...rest } = raw;
    if (keyEnc && this.codec) {
      try {
        rest.key = this.codec.decrypt(keyEnc);
      } catch {
        /* khoá hỏng: bắt nhập lại */
      }
    }
    return rest;
  }

  async save(s: Settings): Promise<void> {
    const { key, ...rest } = s;
    const out: Record<string, unknown> = { ...rest };
    if (key) {
      if (this.codec) {
        try {
          out.keyEnc = this.codec.encrypt(key);
        } catch {
          /* kho khoá của hệ điều hành không dùng được: KHÔNG ghi key ra đĩa (key chỉ sống trong phiên) */
        }
      } else if (this.opts.persistKeyWithoutCodec !== false) out.key = key;
    }
    await writeFileAtomic(this.file, JSON.stringify(out, null, 2));
  }
}

export class JsonTrustStore implements TrustStore {
  constructor(private file: string) {}
  private async read(): Promise<string[]> {
    const j = await readJson(this.file);
    return Array.isArray(j) ? j.filter((x) => typeof x === "string") : [];
  }
  async isTrusted(root: string): Promise<boolean> {
    return (await this.read()).includes(root);
  }
  async setTrusted(root: string, trusted: boolean): Promise<void> {
    const list = (await this.read()).filter((r) => r !== root);
    if (trusted) list.push(root);
    await writeFileAtomic(this.file, JSON.stringify(list, null, 2));
  }
}

/** Lịch sử trò chuyện ở thư mục dữ liệu của ứng dụng (KHÔNG ghi vào thư mục dự án của người dùng): <dir>/<mã dự án>/<mã cuộc>.json. */
export class JsonChatStore implements ChatStore {
  constructor(private dir: string, private maxPerProject = 100) {}
  private folder(projectId: string): string {
    if (!ID_RE.test(projectId)) throw new Error("Mã dự án không hợp lệ");
    return path.join(this.dir, projectId);
  }
  private file(projectId: string, id: string): string {
    if (!ID_RE.test(id)) throw new Error("Mã cuộc trò chuyện không hợp lệ");
    return path.join(this.folder(projectId), id + ".json");
  }
  async list(projectId: string): Promise<ChatMeta[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.folder(projectId));
    } catch {
      return [];
    }
    const out: ChatMeta[] = [];
    for (const n of names) {
      if (!n.endsWith(".json")) continue;
      try {
        const c = JSON.parse(await fs.readFile(path.join(this.folder(projectId), n), "utf8")) as SavedChat;
        out.push({ id: c.id, title: String(c.title ?? ""), updated: Number(c.updated) || 0, turns: Number(c.turns) || 0, ...(c.unfinished ? { unfinished: true } : {}), ...(typeof c.task === "string" && ID_RE.test(c.task) ? { task: c.task } : {}) });
      } catch {
        /* tệp hỏng: bỏ qua */
      }
    }
    return out;
  }
  async load(projectId: string, id: string): Promise<SavedChat | null> {
    try {
      const c = JSON.parse(await fs.readFile(this.file(projectId, id), "utf8")) as SavedChat;
      return c && c.id === id && Array.isArray(c.messages) ? c : null;
    } catch {
      return null;
    }
  }
  async save(projectId: string, chat: SavedChat): Promise<void> {
    const f = this.file(projectId, chat.id);
    await fs.mkdir(path.dirname(f), { recursive: true, mode: 0o700 });
    const tmp = f + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(chat), { mode: 0o600 });
    await fs.rename(tmp, f);
    const all = (await this.list(projectId)).sort((a, b) => b.updated - a.updated);
    for (const old of all.slice(this.maxPerProject)) await this.remove(projectId, old.id);
  }
  async remove(projectId: string, id: string): Promise<void> {
    await fs.rm(this.file(projectId, id), { force: true });
  }
}

/**
 * Bản cũ để lịch sử của cả ba tab chung một thư mục `<dir>/<mã dự án>`, mà dự án đầu tiên của tab nào cũng mang mã "default": bỏ dự án đó ở một
 * tab là mất lịch sử của cả ba. Nay mỗi tab một thư mục `<dir>/<tab>/<mã dự án>`; hàm này chuyển dữ liệu cũ một lần lúc mở ứng dụng.
 * `owners`: tab → các mã dự án của tab. Mã có ở nhiều tab thì mỗi tab nhận một bản (không biết cuộc nào của tab nào). Chỉ bỏ thư mục cũ khi MỌI
 * tab đã có đủ tệp; mã không tab nào nhận thì để nguyên.
 */
export async function splitChatsByTab(dir: string, owners: Record<string, string[]>): Promise<void> {
  const tabs = Object.keys(owners);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isDirectory() || tabs.includes(e.name)) continue;
    const mine = tabs.filter((t) => owners[t].includes(e.name));
    if (!mine.length) continue;
    const src = path.join(dir, e.name);
    try {
      const names = (await fs.readdir(src)).filter((n) => n.endsWith(".json"));
      for (const t of mine) {
        const dst = path.join(dir, t, e.name);
        await fs.mkdir(dst, { recursive: true, mode: 0o700 });
        const have = new Set(await fs.readdir(dst));
        for (const n of names) {
          if (have.has(n)) continue; // tab đã có bản riêng (mới hơn)
          await fs.copyFile(path.join(src, n), path.join(dst, n + ".tmp"));
          await fs.rename(path.join(dst, n + ".tmp"), path.join(dst, n));
        }
      }
      await fs.rm(src, { recursive: true, force: true });
    } catch {
      /* chép chưa trọn (đĩa đầy…): giữ nguyên thư mục cũ, lần mở sau làm tiếp */
    }
  }
}

const PACK_TEXT = /\.(md|json|txt|csv|html|css|js|mjs)$/i;

/**
 * Đọc các gói mở rộng (xem packages/core/src/packs.ts, docs/EXTENSIONS.md) từ thư mục trên đĩa: mỗi thư mục con của `dir` là một gói.
 * Chỉ đọc tệp chữ, giới hạn kích thước và số lượng; không theo liên kết tượng trưng. Thư mục không tồn tại thì bỏ qua.
 */
export async function readPackDirs(dir: string, origin: "org" | "user"): Promise<import("@neu/agent-core").RawPack[]> {
  const out: import("@neu/agent-core").RawPack[] = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of entries.filter((e) => e.isDirectory()).slice(0, 50)) {
    const files: Record<string, string> = {};
    let count = 0;
    const walk = async (abs: string, rel: string, depth: number): Promise<void> => {
      for (const e of await fs.readdir(abs, { withFileTypes: true }).catch(() => [])) {
        if (count > 400) return;
        const r = rel ? rel + "/" + e.name : e.name;
        if (e.isDirectory()) {
          if (depth < 4) await walk(path.join(abs, e.name), r, depth + 1);
        } else if (e.isFile() && PACK_TEXT.test(e.name)) {
          const p = path.join(abs, e.name);
          const st = await fs.stat(p).catch(() => null);
          if (st && st.size <= 100_000) {
            files[r] = await fs.readFile(p, "utf8");
            count++;
          }
        }
      }
    };
    await walk(path.join(dir, d.name), "", 0);
    out.push({ dir: d.name, origin, files });
  }
  return out;
}
