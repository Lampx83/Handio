import { globMayBeSensitive, isSensitivePath } from "./sensitive";

/**
 * Phân tích lệnh shell ở mức đủ để ra quyết định về quyền:
 *  - tách lệnh ghép (`&&`, `||`, `;`, `|`, xuống dòng) thành từng đoạn;
 *  - TỪ CHỐI hiểu (trả null → luôn hỏi người dùng) mọi thứ có thể chạy/đọc thứ không nhìn thấy:
 *    `$VAR`, `$(…)`, dấu backtick, `( )`, `<`, `&` nền, brace-expansion.
 */

export interface Segment {
  argv: string[];
  raw: string;
  /** Có ghi ra file bằng `>` / `>>` (trừ /dev/null và `2>&1`). */
  redirectsOut: boolean;
  /** Những từ có `*`, `?`, `[` ngoài nháy: shell sẽ mở ra thành tên tệp mà ở đây không thấy được. */
  globs?: string[];
}

/** Trình chạy lệnh: "posix" (sh/zsh, macOS, Linux, container) hay "cmd" (cmd.exe trên Windows: nháy đơn, `\\`, `^`, `%` có nghĩa khác hẳn). */
export type ShellKind = "posix" | "cmd";
export const shellOf = (env: { platform: string }): ShellKind => (/shell: cmd\b/i.test(env.platform) ? "cmd" : "posix");

export function parseCommand(cmd: string, shell: ShellKind = "posix"): Segment[] | null {
  if (shell === "cmd") {
    // cmd.exe không coi ' là nháy, dùng ^ để thoát, %X% là biến, \\" khác sh: gặp những thứ này thì không đoán, luôn hỏi người dùng
    if (/['^%\r\n]|\\"/.test(cmd)) return null;
    cmd = cmd.replace(/\\/g, "/"); // \\ chỉ là dấu ngăn thư mục (sh thì nuốt mất, làm "..\\.." trông như một tên tệp)
  }
  const n = cmd.length;
  const segs: Segment[] = [];
  let words: string[] = [];
  let globs: string[] = [];
  let isGlob = false;
  let cur = "";
  let inWord = false;
  let redirect = false;
  let rawStart = 0;
  let i = 0;

  const pushWord = () => {
    if (inWord) {
      words.push(cur);
      if (isGlob) globs.push(cur);
      isGlob = false;
      cur = "";
      inWord = false;
    }
  };
  const endSeg = (end: number) => {
    pushWord();
    if (words.length || redirect) segs.push({ argv: words, raw: cmd.slice(rawStart, end).trim(), redirectsOut: redirect, ...(globs.length ? { globs } : {}) });
    words = [];
    globs = [];
    redirect = false;
  };

  while (i < n) {
    const c = cmd[i];
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      if (j < 0) return null;
      cur += cmd.slice(i + 1, j);
      inWord = true;
      i = j + 1;
    } else if (c === '"') {
      i++;
      while (i < n && cmd[i] !== '"') {
        const d = cmd[i];
        if (d === "$" || d === "`") return null;
        if (d === "\\" && i + 1 < n && '"\\$`\n'.includes(cmd[i + 1])) {
          cur += cmd[i + 1];
          i += 2;
          continue;
        }
        cur += d;
        i++;
      }
      if (i >= n) return null;
      i++;
      inWord = true;
    } else if (c === "\\") {
      if (i + 1 >= n) return null;
      if (cmd[i + 1] === "\n") {
        i += 2;
        continue;
      }
      cur += cmd[i + 1];
      inWord = true;
      i += 2;
    } else if (c === "$" || c === "`" || c === "(" || c === ")" || c === "<") {
      return null;
    } else if (c === "{") {
      const j = cmd.indexOf("}", i);
      if (j > 0 && /[,]|\.\./.test(cmd.slice(i, j))) return null; // brace expansion
      cur += c;
      inWord = true;
      i++;
    } else if (c === ";") {
      endSeg(i);
      i++;
      rawStart = i;
    } else if (c === "&") {
      if (cmd[i + 1] === "&") {
        endSeg(i);
        i += 2;
        rawStart = i;
      } else return null; // chạy nền hoặc `&>`
    } else if (c === "|") {
      endSeg(i);
      i += cmd[i + 1] === "|" || cmd[i + 1] === "&" ? 2 : 1;
      rawStart = i;
    } else if (c === "\n") {
      endSeg(i);
      i++;
      rawStart = i;
    } else if (c === ">") {
      if (inWord && /^\d$/.test(cur)) {
        cur = "";
        inWord = false;
      } else pushWord();
      i++;
      if (cmd[i] === "&" && /[\d-]/.test(cmd[i + 1] ?? "")) {
        i += 2; // 2>&1
        continue;
      }
      if (cmd[i] === ">") i++;
      const m = /^\s*\/dev\/null(?=[\s;&|]|$)/.exec(cmd.slice(i));
      if (m) i += m[0].length;
      else redirect = true;
    } else if (c === " " || c === "\t") {
      pushWord();
      i++;
    } else {
      if (c === "*" || c === "?" || c === "[") isGlob = true;
      cur += c;
      inWord = true;
      i++;
    }
  }
  endSeg(n);
  return segs;
}

// ---------------------------------------------------------------- nguy hiểm

const BROAD_TARGETS = new Set(["/", "~", ".", "..", "*", "./*", "/*", "~/", "./", "../"]);

function isBroadTarget(t: string, root: string): boolean {
  if (BROAD_TARGETS.has(t) || t === root || t === root + "/") return true;
  if (t.startsWith("~") || t.startsWith("..")) return true;
  if (t.startsWith("/") && !(t === root || t.startsWith(root + "/"))) return true;
  return false;
}

const WRAPPERS = new Set(["env", "command", "nohup", "time", "exec", "nice", "builtin"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

/** cmd.exe: `rd /s`, `del /s` trên ổ đĩa, thư mục nhà, thư mục cha hay toàn bộ dự án; `format X:`. */
function dangerousCmd(command: string, root: string): string | null {
  if (/(^|[&|(\s])format(\.com)?\s+[a-z]:/i.test(command)) return "lệnh hệ thống nguy hiểm";
  for (const m of command.matchAll(/(?:^|[&|(\s])(?:rd|rmdir|del|erase)\b([^&|\r\n]*)/gi)) {
    const words = m[1].replace(/["']/g, "").replace(/\\/g, "/").split(/\s+/).filter(Boolean);
    if (!words.some((w) => /^(\/[a-z])*\/s/i.test(w))) continue;
    const r = root.toLowerCase();
    const broad = (t: string): boolean => {
      const p = t.toLowerCase();
      return BROAD_TARGETS.has(p) || p === "*.*" || p.startsWith("..") || p.startsWith("%") || p === r || p === r + "/" || p === r + "/*" || (/^([a-z]:|\/\/)/.test(p) && !p.startsWith(r + "/"));
    };
    if (words.filter((w) => !/^(\/[a-z])+$/i.test(w)).some(broad)) return "xoá đệ quy ổ đĩa/thư mục nhà/toàn bộ dự án";
  }
  return null;
}

/** Có phải lệnh phá hoại nặng, chặn ở mọi chế độ kể cả bypass? (Không phải rào chắn tuyệt đối.) */
export function dangerousReason(command: string, root: string, depth = 0, shell: ShellKind = "posix"): string | null {
  if (shell === "cmd") {
    const d = dangerousCmd(command, root);
    if (d) return d;
  }
  // $HOME, $PWD viết thẳng ra để nhận được đích: "rm -rf $HOME" cũng là xoá thư mục nhà
  if (shell === "posix") command = command.replace(/\$(?:HOME\b|\{HOME\})/g, "~").replace(/\$(?:PWD\b|\{PWD\})/g, () => root);
  if (/(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/.test(command)) return "tải mã từ mạng rồi chạy thẳng";
  if (/:\(\)\s*\{/.test(command)) return "fork bomb";
  if (/\bsudo\b|\bdoas\b/.test(command)) return "dùng quyền root (sudo)";
  const segs = parseCommand(command, shell);
  if (!segs) {
    if (/\brm\s+(-\S+\s+)*\S*[/~*]/.test(command) && /-[a-zA-Z]*[rR]/.test(command)) return "xoá đệ quy không xác định được đích";
    return null;
  }
  for (const s of segs) {
    let argv = s.argv.slice();
    while (argv.length && (WRAPPERS.has(argv[0]) || /^\w+=/.test(argv[0]))) argv = argv.slice(1);
    if (!argv.length) continue;
    const cmd = argv[0].replace(/^.*\/(?=[^/]+$)/, ""); // /bin/rm cũng là rm
    const rest = argv.slice(1);
    if (SHELLS.has(cmd) && depth < 3) {
      const ci = rest.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (ci >= 0 && rest[ci + 1]) {
        const r = dangerousReason(rest[ci + 1], root, depth + 1);
        if (r) return r;
      }
    }
    if (cmd === "rm") {
      const flags = rest.filter((a) => a.startsWith("-") && !a.startsWith("--")).join("") + (rest.includes("--recursive") ? "r" : "");
      const targets = rest.filter((a) => !a.startsWith("-"));
      if (/[rR]/.test(flags) && targets.some((t) => isBroadTarget(t, root))) return "xoá đệ quy thư mục gốc/thư mục nhà/toàn bộ dự án";
    }
    if (["mkfs", "shutdown", "reboot", "halt", "poweroff"].some((x) => cmd === x || cmd.startsWith(x + "."))) return "lệnh hệ thống nguy hiểm";
    if (cmd === "dd" && rest.some((a) => a.startsWith("if=") || a.startsWith("of=/dev"))) return "ghi thẳng lên thiết bị";
    if (cmd === "chmod" && rest.includes("-R") && rest.some((a) => /^0?777$/.test(a)) && rest.some((a) => a === "/" || a === "~")) return "chmod -R 777 trên thư mục gốc";
    if (cmd === "git" && rest[0] === "push" && rest.some((a) => a === "-f" || a.startsWith("--force") || /^\+\S/.test(a))) return "git push --force";
  }
  return null;
}

// ---------------------------------------------------------------- chỉ-đọc an toàn

const SIMPLE_READONLY = new Set(["ls", "pwd", "cat", "head", "tail", "wc", "echo", "which", "tree", "date", "whoami", "grep", "stat", "file", "du", "df", "diff", "basename", "dirname", "true", "false"]);
const GIT_READONLY = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "blame"]);
const VERSION_PHRASES = [/^(python3?|node|npm|pip3?|git|go|cargo|java|ruby) (--version|-v|-V|version)$/];

function pathEscapes(arg: string, root: string): boolean {
  if (arg.startsWith("-") && !arg.includes("/")) return false;
  if (arg.startsWith("~")) return true;
  if (arg.split("/").includes("..")) return true;
  if (/^[a-z]:/i.test(arg)) {
    // ổ đĩa Windows (kể cả "D:x"): chỉ trong dự án mới được; Windows không phân biệt hoa thường
    const [a, r] = [arg.toLowerCase(), root.toLowerCase()];
    return !(a === r || a.startsWith(r + "/"));
  }
  if (arg.startsWith("/") && !(arg === root || arg.startsWith(root + "/"))) return true;
  return false;
}

/** Chỉ in tên/kích thước, không đọc nội dung: `ls *` thì không lộ gì. */
const NAMES_ONLY = new Set(["ls", "echo", "du", "tree", "stat", "file", "basename", "dirname", "find", "wc"]);

/** Đoạn lệnh có thể đụng tới tệp bí mật: nêu thẳng tên, qua ký tự đại diện, trong `--tuỳ-chọn=…`, hoặc `git show HEAD:.env`. */
function touchesSecret(s: Segment): boolean {
  const [cmd, ...args] = s.argv;
  if (args.some((a) => (a.startsWith("-") ? !a.startsWith("--exclude") && a.includes("=") && isSensitivePath(a.slice(a.indexOf("=") + 1)) : isSensitivePath(a)))) return true;
  if (cmd === "git" && args.some((a) => !a.startsWith("-") && a.includes(":") && isSensitivePath(a.slice(a.indexOf(":") + 1)))) return true;
  return !NAMES_ONLY.has(cmd) && !!s.globs?.some((g) => !g.startsWith("-") && globMayBeSensitive(g));
}

/** Đường dẫn ra ngoài dự án nằm trong tuỳ chọn: `--from-file=/etc/passwd`, `-f/etc/passwd`. */
function optionEscapes(arg: string, root: string): boolean {
  if (!arg.startsWith("-")) return false;
  const eq = arg.indexOf("=");
  if (eq > 0) return pathEscapes(arg.slice(eq + 1), root);
  return !arg.startsWith("--") && arg.includes("/") && pathEscapes(arg.slice(arg.indexOf("/")), root);
}

const GREP_VALUE = new Set(["-A", "-B", "-C", "-m", "-e", "-f", "--include", "--exclude", "--exclude-dir", "--regexp", "--file", "--max-count", "--context", "--after-context", "--before-context"]);
/** `grep -r` quét cả dự án thì đọc luôn .env ở gốc (công cụ `grep` có sẵn thì bỏ qua). Được nếu chỉ quét thư mục con, giới hạn loại tệp, hoặc đã loại .env. */
function grepReadsAll(args: string[], root: string): boolean {
  if (!args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === "--recursive" || a === "--dereference-recursive" || a === "recurse" || a === "--directories=recurse")) return false;
  const includes: string[] = [];
  const excludes: string[] = [];
  const free: string[] = [];
  let hasPattern = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("-")) {
      free.push(a);
      continue;
    }
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    const value = eq > 0 ? a.slice(eq + 1) : GREP_VALUE.has(a) ? (args[++i] ?? "") : "";
    if (name === "--include") includes.push(value);
    if (name === "--exclude") excludes.push(value);
    if (/^(-[a-zA-Z]*[ef]|--regexp|--file)/.test(name)) hasPattern = true;
  }
  const targets = hasPattern ? free : free.slice(1);
  if (targets.length && !targets.some((t) => [".", "./", root, root + "/"].includes(t))) return false;
  if (includes.length && includes.every((g) => !isSensitivePath(g) && !globMayBeSensitive(g))) return false;
  return !excludes.some((g) => g === ".env*" || g === ".*" || g === ".env");
}

/** rg mặc định bỏ qua tệp ẩn; `--hidden`, `-uu` hay `-g` chỉ đích danh thì không. */
function rgReadsSecret(args: string[]): boolean {
  let u = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--hidden") return true;
    if (a === "--unrestricted") u++;
    const g = /^(?:--i?glob=|-g(?=.))(.*)$/.exec(a)?.[1] ?? (/^(-g|--i?glob)$/.test(a) ? args[++i] : undefined);
    if (g !== undefined) {
      if (!g.startsWith("!") && (isSensitivePath(g) || globMayBeSensitive(g))) return true;
    } else if (/^-[a-zA-Z.]+$/.test(a)) {
      if (a.includes(".")) return true;
      u += (a.match(/u/g) ?? []).length;
    }
  }
  return u >= 2;
}

/** Đoạn lệnh có chắc chắn chỉ đọc và không đụng ra ngoài thư mục dự án? */
export function isReadonlySegment(s: Segment, root: string): boolean {
  if (s.redirectsOut || !s.argv.length) return false;
  if (touchesSecret(s)) return false; // cat .env, cat .env*, grep x id_rsa…
  const [cmd, ...args] = s.argv;
  const line = s.argv.join(" ");
  if (VERSION_PHRASES.some((r) => r.test(line))) return true;
  if (args.some((a) => pathEscapes(a, root) || optionEscapes(a, root))) return false;
  if (cmd === "grep" && grepReadsAll(args, root)) return false;
  if (SIMPLE_READONLY.has(cmd)) {
    if (cmd === "tree" && args.some((a) => a === "-o" || a.startsWith("--output"))) return false;
    if (cmd === "diff" && args.some((a) => a.startsWith("--to-file") || a === "-")) return false;
    return true;
  }
  if (cmd === "rg") return !args.some((a) => /^--(pre|pre-glob|hostname-bin|search-zip)/.test(a) || a === "-z") && !rgReadsSecret(args);
  if (cmd === "sort") return !args.some((a) => a === "-o" || a.startsWith("--output") || /^-[a-zA-Z]*o/.test(a) || a.startsWith("-T") || a.startsWith("--compress-program"));
  if (cmd === "uniq") return args.filter((a) => !a.startsWith("-")).length <= 1;
  if (cmd === "find") return !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(a));
  if (cmd === "git") {
    const sub = args[0];
    if (!sub || sub.startsWith("-")) return false; // git -c … / git -C … có thể đổi hành vi
    if (GIT_READONLY.has(sub)) return !args.some((a) => a.startsWith("--output") || a === "--ext-diff" || a.startsWith("--exec"));
    if (sub === "branch") return args.slice(1).every((a) => ["-a", "-r", "-v", "-vv", "--list", "--show-current", "--all", "--remotes"].includes(a));
    if (sub === "remote") return args.length === 1 || (args.length === 2 && args[1] === "-v");
    if (sub === "stash") return args[1] === "list";
    if (sub === "tag") return args.length === 1 || args.slice(1).every((a) => a === "-l" || a === "--list");
    return false;
  }
  return false;
}

// ---------------------------------------------------------------- việc thường ngày (chế độ “Tự động”)

const PKG_ROUTINE = new Set(["run", "run-script", "test", "t", "build", "start", "install", "i", "ci", "add", "ls", "list", "outdated", "init"]);
const TOOLS_ROUTINE = new Set(["tsc", "vitest", "jest", "pytest", "eslint", "prettier", "ruff", "mypy", "black", "make", "mkdir", "touch", "cp", "mv", "cd", "node", "python", "python3", "pwd"]);
const GIT_ROUTINE = new Set(["add", "commit", "status", "diff", "log", "show", "branch", "tag", "checkout", "switch", "restore", "stash", "init"]);
const GIT_DISCARD = new Set([".", "-f", "--force", "--discard-changes", "-B", "-C"]);
/** Lệnh git cục bộ làm mất việc chưa lưu, nhánh, hay ngăn xếp: không tự chạy ở chế độ tự động. */
function gitLosesWork(sub: string, args: string[]): boolean {
  const free = args.filter((a) => !a.startsWith("-"));
  if (["checkout", "switch", "restore"].includes(sub) && args.some((a) => GIT_DISCARD.has(a))) return true;
  if (sub === "restore") return !(args.includes("--staged") || args.includes("-S")) || args.includes("--worktree") || args.includes("-W");
  // "checkout tệp" bỏ thay đổi của tệp; "checkout nhánh" thì git tự từ chối nếu sẽ mất
  if (sub === "checkout") return args.includes("--") || args.some((a) => /^(-p|--patch|--ours|--theirs|--pathspec)/.test(a)) || (!args.some((a) => a === "-b" || a === "--orphan") && (free.length > 1 || /\.[A-Za-z0-9]{1,5}$/.test(free[0] ?? "")));
  if (sub === "stash") return ["drop", "clear"].includes(args[0] ?? "");
  if (sub === "branch") return args.some((a) => /^-[a-zA-Z]*[DMCf]/.test(a) || a === "--force");
  if (sub === "tag") return args.some((a) => /^-[a-zA-Z]*[df]/.test(a) || a === "--delete" || a === "--force");
  return false;
}

/**
 * Lệnh thường ngày khi lập trình, an toàn để tự chạy trong dự án: build/test/cài gói, tạo/chép/đổi tên, git cục bộ.
 * KHÔNG gồm: xoá (rm), đẩy lên mạng (git push/pull), chạy gói tải về (npx), đổi quyền, sudo, ghi ra file bằng `>`, đường dẫn ra ngoài dự án.
 */
export function isRoutineSegment(s: Segment, root: string): boolean {
  if (isReadonlySegment(s, root)) return true;
  if (s.redirectsOut || !s.argv.length) return false;
  const [cmd, ...args] = s.argv;
  if (touchesSecret(s)) return false;
  if (args.some((a) => pathEscapes(a, root))) return false;
  if (["npm", "pnpm", "yarn"].includes(cmd)) return !!args[0] && PKG_ROUTINE.has(args[0]);
  if (cmd === "pip" || cmd === "pip3") return ["install", "list", "freeze", "show"].includes(args[0] ?? "");
  if (cmd === "uv") return ["pip", "sync", "add", "run", "venv"].includes(args[0] ?? "");
  if (cmd === "cargo") return ["build", "test", "run", "check", "fmt", "clippy"].includes(args[0] ?? "");
  if (cmd === "go") return ["build", "test", "run", "vet", "fmt", "mod"].includes(args[0] ?? "");
  if (cmd === "git") {
    const sub = args[0];
    if (!sub || sub.startsWith("-") || !GIT_ROUTINE.has(sub)) return false;
    if (gitLosesWork(sub, args.slice(1))) return false;
    return !args.some((a) => a.startsWith("--exec") || a.startsWith("--output"));
  }
  return TOOLS_ROUTINE.has(cmd);
}
