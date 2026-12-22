import { basename } from "./path";

const NAME_RX: RegExp[] = [
  /^\.env(\..+)?$/i, /\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn|ppk|asc|gpg|crt)$/i, /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.(npmrc|pypirc|netrc|git-credentials|htpasswd|pgpass|my\.cnf)$/i, /^(credentials|secrets?|token|tokens|apikey|api[-_]?keys?)(\.\w+)?$/i,
  /^(service[-_]?account|client[-_]?secret).*\.json$/i, /^\.?(aws|ssh|gnupg|kube|docker)$/i,
];
const DIR_RX = /(^|\/)\.(aws|ssh|gnupg|kube|docker)(\/|$)/i;
const SAFE_SUFFIX = /\.(example|sample|template|dist|tpl)$/i;

// tên tiêu biểu để thử xem một mẫu của shell (`.env*`, `*.pem`, `*`) có thể khớp tệp bí mật không: lúc xét quyền ta chưa biết shell sẽ mở mẫu ra những tệp nào
const SAMPLE_FILES = [".env", ".env.local", ".env.production", ".npmrc", ".pypirc", ".netrc", ".pgpass", ".git-credentials", ".htpasswd", "id_rsa", "id_ed25519", "server.pem", "server.key", "cert.p12", "cert.pfx", "credentials", "credentials.json", "secret", "secrets.json", "secrets.yml", "secrets.yaml", "service-account.json", "client_secret.json"];
const SAMPLE_DIRS = [".aws", ".ssh", ".gnupg", ".kube", ".docker"];

/** Mẫu của shell có thể mở ra tệp/thư mục bí mật? `*` được tính là khớp cả tên bắt đầu bằng dấu chấm (tuỳ shell): thà hỏi thừa. */
export function globMayBeSensitive(word: string): boolean {
  const parts = word.replace(/\\/g, "/").split("/");
  const hit = (pat: string, names: string[]): boolean => {
    if (!/[*?[]/.test(pat)) return false;
    let rx = "";
    for (let i = 0; i < pat.length; i++) {
      const c = pat[i];
      const end = c === "[" ? pat.indexOf("]", i + 2) : -1;
      if (c === "*") rx += ".*";
      else if (c === "?") rx += ".";
      else if (end > 0) {
        rx += "[" + pat.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\") + "]";
        i = end;
      } else rx += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    try {
      const r = new RegExp("^" + rx + "$", "i");
      return names.some((n) => r.test(n));
    } catch {
      return true;
    }
  };
  return parts.some((p, i) => hit(p, SAMPLE_DIRS) || (i === parts.length - 1 && hit(p, SAMPLE_FILES)));
}

/** Tệp có thể chứa bí mật (khoá, mật khẩu, token): agent chỉ đọc/ghi khi người dùng duyệt, và tìm kiếm hàng loạt bỏ qua. */
export function isSensitivePath(p: string): boolean {
  const norm = p.replace(/\\/g, "/");
  if (DIR_RX.test(norm)) return true;
  const name = basename(norm);
  if (SAFE_SUFFIX.test(name)) return false;
  return NAME_RX.some((r) => r.test(name));
}
