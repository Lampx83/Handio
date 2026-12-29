import type { Env } from "./env";

/**
 * `git status`, `git diff`, `git log` chỉ đọc, nên được tự chạy. Nhưng cấu hình của CHÍNH kho (`.git/config`) có thể bảo git chạy một chương trình
 * khác khi đọc. Thư mục người dùng tải về hay nhận từ người khác có thể mang theo cấu hình như vậy, nên chỉ tự chạy khi mọi mục đều nằm trong
 * danh sách biết chắc là vô hại; có mục lạ thì hỏi người dùng như mọi lệnh khác.
 */
const SAFE_SECTIONS = new Set("alias branch user author committer pull push init color advice merge rebase rerere gc fetch lfs commit tag status apply http credential url github gitlab gui i18n column help pack index feature format versionsort".split(" "));
const SAFE_KEYS: Record<string, Set<string>> = {
  core: new Set("repositoryformatversion filemode bare logallrefupdates ignorecase precomposeunicode symlinks autocrlf safecrlf eol quotepath longpaths hidedotfiles protecthfs protectntfs excludesfile untrackedcache preloadindex commitgraph abbrev whitespace compression editor hookspath fscache checkstat trustctime commentchar".split(" ")),
  remote: new Set("url pushurl fetch push tagopt prune prunetags mirror gh-resolved skipfetchall pushdefault followremotehead".split(" ")),
  diff: new Set("renames renamelimit algorithm context mnemonicprefix noprefix colormoved indentheuristic interhunkcontext wserrorhighlight statgraphwidth submodule".split(" ")),
  log: new Set("date decorate follow abbrevcommit mailmap showroot".split(" ")),
  extensions: new Set("objectformat refstorage".split(" ")),
};
const LFS: Record<string, string> = { clean: "git-lfs clean -- %f", smudge: "git-lfs smudge -- %f", process: "git-lfs filter-process", required: "true" };

/** Cấu hình có mục nào ngoài danh sách vô hại không. `hooks`: giá trị core.hooksPath nếu có. */
export function inspectGitConfig(text: string): { safe: boolean; hooks?: string } {
  let section = "";
  let sub = "";
  let hooks: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.endsWith("\\")) return { safe: false }; // dòng nối dài: không đoán
    if (line.startsWith("[")) {
      const m = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]\s*(.*)$/.exec(line);
      if (!m) return { safe: false };
      [section, sub] = m[2] === undefined ? [m[1].split(".")[0].toLowerCase(), m[1].split(".").slice(1).join(".")] : [m[1].toLowerCase(), m[2]];
      line = m[3];
      if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    }
    const kv = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=\s*(.*))?$/.exec(line);
    if (!kv || !section) return { safe: false };
    const key = kv[1].toLowerCase();
    const value = (kv[2] ?? "true").trim();
    if (section === "core" && key === "fsmonitor" && /^(true|false)$/i.test(value)) continue;
    if (section === "filter" && sub === "lfs" && LFS[key] === value) continue;
    if (section === "submodule" && ["url", "active"].includes(key)) continue;
    if (SAFE_KEYS[section]?.has(key)) {
      if (section === "core" && key === "hookspath") hooks = value.replace(/^"(.*)"$/, "$1");
      continue;
    }
    if (!SAFE_SECTIONS.has(section)) return { safe: false };
  }
  return { safe: true, hooks };
}

/** Kho git của dự án có thể khiến một lệnh git chỉ-đọc chạy chương trình khác? Không có kho thì không. */
export async function gitMayRunCode(env: Env): Promise<boolean> {
  const text = async (p: string) => new TextDecoder().decode(await env.readBytes(p));
  try {
    let dir = env.root.replace(/[\\/]+$/, "");
    for (let i = 0; i < 12; i++) {
      const git = `${dir}/.git`;
      const st = await env.stat(git);
      if (st) {
        // .git là tệp (worktree, submodule) hay liên kết: cấu hình thật nằm chỗ khác, không đoán
        if (!st.isDir) return true;
        for (const x of ["modules", "config.worktree", "hooks/post-index-change"]) if (await env.stat(`${git}/${x}`)) return true;
        const c = await env.stat(`${git}/config`);
        if (!c) return false;
        const r = inspectGitConfig(await text(`${git}/config`));
        if (!r.safe) return true;
        if (!r.hooks) return false;
        if (/^[~/\\]|^[A-Za-z]:|\.\./.test(r.hooks)) return true;
        return !!(await env.stat(`${dir}/${r.hooks}/post-index-change`));
      }
      const up = dir.replace(/[\\/][^\\/]*$/, "");
      if (!up || up === dir) return false;
      dir = up;
    }
    return false;
  } catch {
    return true; // không đọc được thì hỏi
  }
}
