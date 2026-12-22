import type { MemoryEnv } from "@neu/agent-core";

const DB = "neu-agent";
const STORE = "workspaces";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
/** Xong = giao dịch đã CHỐT. Hết chỗ thì yêu cầu ghi vẫn báo thành công rồi giao dịch mới bị huỷ, nên không được dừng ở `onsuccess`. */
const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onabort = () => reject(t.error ?? req.error ?? new Error("Giao dịch bị huỷ"));
    });
  } finally {
    db.close();
  }
};

/** "read": không đọc được dữ liệu đã lưu; "write": lần lưu gần nhất hỏng; "other-tab": tab khác của trình duyệt đang giữ dự án. */
export type SaveProblem = "read" | "write" | "other-tab";
const problems = new Map<string, SaveProblem>();
let listener: (p: SaveProblem[]) => void = () => {};
export function onSaveProblem(cb: (p: SaveProblem[]) => void): void {
  listener = cb;
  if (problems.size) cb([...problems.values()]);
}
function setProblem(key: string, p: SaveProblem | null): void {
  if ((problems.get(key) ?? null) === p) return;
  if (p) problems.set(key, p);
  else problems.delete(key);
  listener([...problems.values()]);
}

/**
 * Mỗi tab trình duyệt giữ một bản sao của cả dự án và lưu cả khối, nên hai tab cùng lưu một dự án là đè mất tệp của nhau. Tab mở trước giữ khoá
 * (Web Locks) tới khi đóng; tab sau không được lưu. Khoá trống thì nhận ngay dù máy chậm; đang bị giữ mới chờ thêm một chút, vì có thể chính trang
 * này vừa tải lại và khoá cũ đang nhả.
 */
const owned = new Map<string, Promise<boolean>>();
function own(key: string): Promise<boolean> {
  let p = owned.get(key);
  if (!p) owned.set(key, (p = lock(`neu-agent:${key}`)));
  return p;
}
async function lock(name: string): Promise<boolean> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return true; // trình duyệt cũ: như trước
  const grab = (opts: LockOptions): Promise<boolean> =>
    new Promise((resolve, reject) => {
      locks
        .request(name, opts, (l) => {
          resolve(!!l);
          return l ? new Promise<void>(() => {}) : undefined; // giữ tới khi tab đóng
        })
        .catch(reject);
    });
  const ac = new AbortController();
  try {
    if (await grab({ ifAvailable: true })) return true;
    setTimeout(() => ac.abort(), 600);
    return await grab({ signal: ac.signal });
  } catch {
    return !ac.signal.aborted; // Web Locks bị chặn (không phải do tab khác): vẫn lưu
  }
}

/**
 * Nạp thư mục ảo đã lưu trong IndexedDB vào `env` rồi tự lưu sau mỗi thay đổi (gộp trong 400 ms). Không đọc được, hoặc tab khác đang giữ, thì
 * KHÔNG lưu gì (lưu là ghi đè dữ liệu thật bằng một dự án trống hay bản cũ) và báo qua onSaveProblem. Trả hàm "lưu ngay".
 */
export async function attach(key: string, env: MemoryEnv): Promise<() => Promise<void>> {
  const mine = await own(key);
  let blocked: SaveProblem | null = mine ? null : "other-tab";
  try {
    const entries = await tx<{ path: string; data: Uint8Array }[] | undefined>("readonly", (s) => s.get(key));
    if (entries?.length) env.importEntries(entries);
  } catch {
    blocked ??= "read"; // chế độ riêng tư, hồ sơ hỏng…
  }
  if (blocked) setProblem(key, blocked);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = async (): Promise<void> => {
    clearTimeout(timer);
    if (blocked) return;
    try {
      await tx("readwrite", (s) => s.put(env.exportEntries(), key));
      setProblem(key, null);
    } catch {
      setProblem(key, "write");
    }
  };
  env.onChange = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void save(), 400);
  };
  return save;
}

export async function wipe(key: string): Promise<void> {
  if (!(await own(key))) return; // tab khác đang dùng
  setProblem(key, null);
  await tx("readwrite", (s) => s.delete(key)).catch(() => undefined);
}
