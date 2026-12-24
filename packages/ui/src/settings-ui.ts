import { DEFAULT_CONTAINER_IMAGE, DEFAULT_IMAGE_INFO, type AgentController, type CacheScope, type Mode, type SandboxStatus, type UiState } from "@neu/agent-core";
import { clear, h, store } from "./dom";
import { detailSteps, setDetailSteps } from "./activity";

export interface AccountInfo {
  email: string;
  name?: string;
  /** Cách đăng nhập (để hiện trong hồ sơ). */
  kind?: "microsoft" | "password";
  logout(): void;
}

const MODE_LABEL: Record<Mode, string> = { default: "Hỏi trước", acceptEdits: "Tự sửa tệp", auto: "Tự động", plan: "Lập kế hoạch", bypass: "Toàn quyền" };
const THEME = store("neu.theme");
const ZOOM = store("neu.zoom");
const ZOOMS: Record<string, number> = { s: 0.92, m: 1, l: 1.12 };

/** Áp giao diện đã chọn (sáng/tối, cỡ chữ). Gọi một lần lúc khởi động và mỗi khi đổi. */
export function applyAppearance(): void {
  const t = THEME.get();
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const z = ZOOMS[ZOOM.get() ?? "m"] ?? 1;
  (document.body.style as CSSStyleDeclaration & { zoom: string }).zoom = z === 1 ? "" : String(z);
}

type Tab = "general" | "model" | "perm" | "account";

/** Hộp Cài đặt: mục Giao diện, Mô hình, Quyền, Tài khoản (nếu có đăng nhập). */
export function openSettings(ctl: AgentController, st: UiState, account: AccountInfo | undefined, done: () => void): void {
  const dlg = h("dialog", { class: "set" });
  const nav = h("nav", { class: "set-nav", role: "tablist" });
  const pane = h("div", { class: "set-pane" });
  let tab: Tab = "general";
  const s = st.settings;

  const seg = (opts: [string, string][], cur: string, on: (v: string) => void) => {
    const box = h("div", { class: "seg", role: "radiogroup" });
    for (const [v, label] of opts) box.append(h("button", { type: "button", role: "radio", "aria-checked": String(v === cur), onclick: () => { on(v); for (const b of box.children) b.setAttribute("aria-checked", String(b === box.children[opts.findIndex((o) => o[0] === v)])); } }, label));
    return box;
  };
  const row = (label: string, ...ctrl: (Node | string)[]) => h("div", { class: "set-row" }, h("span", { class: "lb" }, label), h("div", { class: "ct" }, ...ctrl));

  // ---- Chẩn đoán lỗi (không gửi nội dung): bật/tắt + báo lỗi kèm xem trước đúng dữ liệu sẽ gửi
  const diagRow = (): HTMLElement => {
    const box = h("div", { class: "set-row" }, h("span", { class: "lb" }, "Chẩn đoán lỗi"));
    const ct = h("div", { class: "ct" });
    box.append(ct);
    void ctl.diagnosticsStatus!().then((d) => {
      if (!d.available) return void box.remove();
      const on = h("input", { type: "checkbox", checked: d.enabled, disabled: d.lockedByPolicy, title: d.lockedByPolicy ? "Do quản trị viên quy định" : "Chỉ gửi số liệu lỗi, không gửi câu hỏi hay tệp" });
      on.addEventListener("change", () => void ctl.saveSettings({ diagnostics: on.checked }));
      ct.append(h("label", { class: "chk" }, on, "Gửi số liệu lỗi"), h("button", { class: "btn sm", type: "button", onclick: () => openReport(ctl) }, "Báo lỗi…"));
    });
    return box;
  };

  // ---- Giao diện
  const stepsRow = (): HTMLElement => {
    const on = h("input", { type: "checkbox", checked: detailSteps() });
    on.addEventListener("change", () => setDetailSteps(on.checked));
    return row("Các bước", h("label", { class: "chk", title: "Tắt: gọn, chỉ thấy kết quả và tệp. Bật: hiện từng bước công cụ như tab Code." }, on, "Hiện từng bước chi tiết"));
  };
  const general = (): HTMLElement => h("div", {},
    st.profile === "work" ? stepsRow() : null,
    row("Giao diện", seg([["auto", "Tự động"], ["light", "Sáng"], ["dark", "Tối"]], THEME.get() ?? "auto", (v) => { THEME.set(v); applyAppearance(); })),
    row("Cỡ chữ", seg([["s", "Nhỏ"], ["m", "Vừa"], ["l", "Lớn"]], ZOOM.get() ?? "m", (v) => { ZOOM.set(v); applyAppearance(); })),
    ctl.diagnosticsStatus ? diagRow() : null,
    st.capabilities.reset ? row("Dữ liệu mẫu", h("button", { class: "btn danger sm", type: "button", title: "Xoá thay đổi của dự án này và nạp lại dữ liệu mẫu", onclick: async () => { if (confirm("Xoá mọi tệp của dự án này và nạp lại dữ liệu mẫu?")) { await ctl.resetWorkspace?.(); dlg.close(); done(); } } }, "Khôi phục")) : null,
  );

  // ---- Mô hình
  const model = (): HTMLElement => {
    const base = h("input", { type: "text", value: s.baseUrl, spellcheck: "false", disabled: st.policy.baseUrl, "aria-label": "Địa chỉ API" });
    const modelSel = h("select", { "aria-label": "Mô hình" }, h("option", { value: s.model }, s.model));
    const modelTxt = h("input", { type: "text", value: s.model, spellcheck: "false", hidden: true, "aria-label": "Tên mô hình" });
    const key = h("input", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: s.hasKey ? `Đang dùng ${s.keyHint}` : "Dán key", "aria-label": "Key API" });
    const think = h("input", { type: "checkbox", checked: s.thinking });
    const num = (v: number, min: number, max: number, step = 1) => h("input", { type: "number", value: String(v), min: String(min), max: String(max), step: String(step) });
    const temp = num(s.temperature, 0, 2, 0.1);
    const maxOut = num(s.maxOutputTokens, 256, 16384, 256);
    const steps = num(s.maxSteps, 1, 200);
    const ctxTok = num(s.contextTokens, 4096, 131072, 1024);
    const res = h("span", { class: "res", role: "status" });
    const curModel = () => (modelTxt.hidden ? modelSel.value : modelTxt.value.trim());
    const patch = () => ({ baseUrl: base.value.trim(), model: curModel(), thinking: think.checked, temperature: +temp.value, maxOutputTokens: +maxOut.value, maxSteps: +steps.value, contextTokens: +ctxTok.value, ...(key.value.trim() ? { key: key.value.trim() } : {}) });
    const loadModels = async () => {
      const list = (await ctl.listModels?.().catch(() => [])) ?? [];
      if (!list.length) { modelSel.hidden = true; modelTxt.hidden = false; return; }
      clear(modelSel);
      for (const m of new Set([curModel() || s.model, ...list])) modelSel.append(h("option", { value: m }, m));
      modelSel.value = s.model;
    };
    void loadModels();
    return h("div", {},
      st.presets.length ? h("div", { class: "chips left" }, ...st.presets.map((p) => h("button", { class: "chip", type: "button", onclick: () => { base.value = p.baseUrl; modelTxt.value = p.model; modelTxt.hidden = false; modelSel.hidden = true; } }, p.label.replace(/ \(.*\)$/, "")))) : null,
      row("Địa chỉ API", base),
      row("Mô hình", modelSel, modelTxt),
      row("Key", key),
      row("Suy nghĩ sâu", h("label", { class: "chk", title: "Tắt: chỉ tự suy nghĩ khi việc khó hoặc khi bị kẹt" }, think, "Luôn bật (chậm hơn)")),
      h("details", { class: "set-adv" }, h("summary", {}, "Nâng cao"),
        row("Nhiệt độ", temp), row("Token đầu ra tối đa", maxOut), row("Số bước tối đa", steps), row("Cửa sổ ngữ cảnh", ctxTok)),
      h("div", { class: "set-actions" }, res,
        h("button", { class: "btn", type: "button", onclick: async () => { await ctl.saveSettings({ key: "" }); dlg.close(); done(); } }, "Xoá key"),
        h("button", { class: "btn", type: "button", onclick: async () => { await ctl.saveSettings(patch()); res.className = "res"; res.textContent = "Đang thử…"; const r = await ctl.testConnection(); res.className = "res " + (r.ok ? "ok" : "bad"); res.textContent = r.message; } }, "Kiểm tra"),
        h("button", { class: "btn primary", type: "button", onclick: async () => { await ctl.saveSettings(patch()); dlg.close(); done(); } }, "Lưu")));
  };

  // ---- Container Docker cho lệnh của tab Code (Desktop): công tắc + trạng thái thật (dò lại Docker mỗi lần mở)
  const containerRow = (): HTMLElement => {
    const box = h("div", {});
    const paintRow = async () => {
      const d = await ctl.sandboxStatus!().catch(() => null);
      clear(box);
      if (!d) return void box.remove();
      const on = h("input", { type: "checkbox", checked: d.wanted, disabled: d.required, title: d.required ? "Do quản trị viên quy định" : "Lệnh chỉ thấy thư mục dự án, không thấy phần còn lại của máy" });
      const net = h("input", { type: "checkbox", checked: d.network, disabled: !d.wanted || d.networkLocked, title: d.networkLocked ? "Quản trị viên đã tắt mạng cho lệnh" : "Cần cho npm install/pip install; bật thì lệnh cũng thấy được mạng nội bộ" });
      const ports = h("input", { type: "text", value: (s.containerPorts ?? []).join(", "), placeholder: "5173, 3000", spellcheck: "false", disabled: !d.network, "aria-label": "Cổng xem trước", style: "width:9em" });
      const save = async (patch: Partial<typeof s>) => { await ctl.saveSettings(patch); Object.assign(s, patch); await paintRow(); };
      on.addEventListener("change", () => void save({ container: on.checked }));
      net.addEventListener("change", () => void save({ containerNetwork: net.checked }));
      ports.addEventListener("change", () => {
        const list = [...new Set(ports.value.split(/[\s,;]+/).filter(Boolean).map(Number))].filter((n) => Number.isInteger(n) && n >= 1024 && n <= 65535).slice(0, 5);
        void save({ containerPorts: list });
      });
      const tools = d.image === DEFAULT_CONTAINER_IMAGE ? ` (${DEFAULT_IMAGE_INFO.tools})` : "";
      const dock = d.docker.ok ? `Docker ${d.docker.version ?? ""}` : `Docker không dùng được (${d.docker.error ?? "chưa kiểm tra"})`;
      const state = d.mode === "docker" ? `Đang chạy lệnh trong container ${d.image}${tools}${d.network ? ", có mạng" : ", không mạng"}` : d.mode === "refuse" ? "Lệnh bị từ chối: " + (d.reason ?? "") : d.wanted ? d.reason ?? "" : "Lệnh chạy trực tiếp trên máy";
      box.append(
        row("Container", h("label", { class: "chk" }, on, "Chạy lệnh trong container Docker"), d.required ? h("span", { class: "res" }, "Quản trị viên bắt buộc") : ""),
        row("", h("label", { class: "chk" }, net, "Cho ra mạng"), h("span", {}, "Cổng xem trước "), ports),
        row("", h("span", { class: "res " + (d.mode === "docker" ? "ok" : d.wanted ? "bad" : ""), role: "status" }, state + " · " + dock)),
      );
      if (d.docker.ok && ctl.sandboxPullImage && (d.docker.imagePresent === false || d.pull?.running)) box.append(pullRow(d));
      if (d.docker.ok && ctl.sandboxCache) box.append(cacheRow());
    };
    // "Tải ảnh": chỉ khi người dùng bấm (docker pull đúng ảnh đã cấu hình); hiện số lớp đã tải
    const pullRow = (d: SandboxStatus): HTMLElement => {
      const size = d.image === DEFAULT_CONTAINER_IMAGE ? ` (~${DEFAULT_IMAGE_INFO.downloadMb} MB)` : "";
      const msg = h("span", { class: "res", role: "status", "aria-live": "polite" });
      const btn = h("button", { class: "btn sm", type: "button", title: `docker pull ${d.image}` }, "Tải ảnh" + size);
      const show = (p: SandboxStatus["pull"]): boolean => {
        const running = !!p?.running;
        btn.disabled = running;
        msg.className = "res" + (p && !running ? (p.ok ? " ok" : " bad") : "");
        msg.textContent = !p ? `Chưa có ${d.image}` : running ? `Đang tải… ${p.layersTotal ? `${p.layersDone}/${p.layersTotal} lớp` : ""}` : p.ok ? "Đã tải xong" : `Chưa tải được (${p.error ?? "lỗi"})`;
        return running;
      };
      const poll = async () => {
        const p = await ctl.sandboxPullStatus?.().catch(() => null);
        if (!box.isConnected) return;
        if (show(p)) setTimeout(() => void poll(), 1000);
        else void paintRow();
      };
      btn.addEventListener("click", async () => {
        if (show(await ctl.sandboxPullImage!().catch(() => null))) setTimeout(() => void poll(), 1000);
      });
      if (show(d.pull)) setTimeout(() => void poll(), 1000);
      return row("Ảnh", btn, msg);
    };
    // cache npm/pip (volume Docker theo dự án): dung lượng + xoá dự án này / tất cả / của dự án đã bỏ khỏi danh sách
    const cacheRow = (): HTMLElement => {
      const info = h("span", {}, "Đang đo…");
      const msg = h("span", { class: "res", role: "status", "aria-live": "polite" });
      const btns = h("span", { class: "chips left" });
      const r = row("Cache", info, btns, msg);
      const fmt = (b: number | null): string => (b === null ? "?" : b < 1e6 ? `${Math.round(b / 1e3)} kB` : b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1).replace(".", ",")} GB`);
      const load = async () => {
        const c = await ctl.sandboxCache!().catch(() => null);
        clear(btns);
        if (!c) return void (info.textContent = "Không đo được");
        info.textContent = `Dự án này: ${c.project.exists ? fmt(c.project.bytes) : "chưa có"} · Tất cả: ${fmt(c.total.bytes)} (${c.total.count})`;
        const act = (label: string, scope: CacheScope, ask: string, disabled: boolean) => h("button", { class: "btn sm", type: "button", disabled, onclick: async () => {
          if (!confirm(ask)) return;
          msg.className = "res";
          msg.textContent = "Đang xoá…";
          const res = await ctl.sandboxClearCache!(scope).catch(() => ({ ok: false, message: "Không xoá được." }));
          msg.className = "res " + (res.ok ? "ok" : "bad");
          msg.textContent = res.message;
          await load();
        } }, label);
        btns.append(
          act("Xoá cache dự án", "project", "Xoá cache npm/pip của dự án này? Lần cài sau sẽ tải lại.", !c.project.exists),
          act("Xoá tất cả", "all", `Xoá cache npm/pip của mọi dự án (${c.total.count})?`, !c.total.count),
          ...(c.orphans.count ? [act(`Dọn dự án đã xoá (${c.orphans.count})`, "orphans", `Xoá ${c.orphans.count} cache của dự án không còn trong danh sách?`, false)] : []),
        );
      };
      void load();
      return r;
    };
    void paintRow();
    return box;
  };

  // ---- Quyền
  const perm = (): HTMLElement => {
    const n = s.permissions?.allow?.length ?? 0;
    const sel = h("select", { "aria-label": "Chế độ mặc định" }, ...st.allowedModes.filter((m) => m !== "bypass").map((m) => h("option", { value: m, selected: m === s.mode }, MODE_LABEL[m])));
    const cnt = h("span", {}, n ? `${n} quy tắc đã nhớ` : "Chưa nhớ quy tắc nào");
    const clearBtn = h("button", { class: "btn sm", type: "button", disabled: !n, title: "Bỏ các lựa chọn “Luôn cho phép” đã lưu", onclick: async () => { await ctl.resetPermissions?.(); cnt.textContent = "Chưa nhớ quy tắc nào"; clearBtn.disabled = true; } }, "Xoá");
    return h("div", {},
      row("Chế độ mặc định", sel, h("button", { class: "btn sm", type: "button", onclick: async () => { await ctl.saveSettings({ mode: sel.value as Mode }); await ctl.setMode(sel.value as Mode); done(); } }, "Áp dụng")),
      row("Luôn cho phép", cnt, clearBtn),
      st.profile === "code" && st.capabilities.exec && ctl.sandboxStatus ? containerRow() : null);
  };

  // ---- Tài khoản
  const acc = (): HTMLElement => h("div", {},
    row("Đăng nhập", h("span", {}, account?.name ? `${account.name} · ` : "", h("b", {}, account?.email ?? ""))),
    ...(account?.kind ? [row("Loại", h("span", {}, account.kind === "microsoft" ? "Microsoft 365" : "Tài khoản nội bộ"))] : []),
    h("div", { class: "set-actions" }, h("button", { class: "btn danger", type: "button", onclick: () => account?.logout() }, "Đăng xuất")));

  const tabs: [Tab, string, () => HTMLElement][] = [["general", "Giao diện", general], ["model", "Mô hình", model], ["perm", "Quyền", perm], ...(account ? ([["account", "Tài khoản", acc]] as [Tab, string, () => HTMLElement][]) : [])];
  const paint = () => {
    clear(nav);
    for (const [id, label] of tabs) nav.append(h("button", { type: "button", role: "tab", "aria-selected": String(id === tab), onclick: () => { tab = id; paint(); } }, label));
    clear(pane);
    pane.append(tabs.find((t) => t[0] === tab)![2]());
  };
  dlg.append(h("div", { class: "dh" }, "Cài đặt", h("button", { class: "btn sm", type: "button", onclick: () => dlg.close() }, "Đóng")), h("div", { class: "set-body" }, nav, pane));
  dlg.addEventListener("close", () => dlg.remove());
  paint();
  document.body.append(dlg);
  dlg.showModal();
}

/** Hộp “Báo lỗi”: ghi chú ngắn, XEM TRƯỚC đúng dữ liệu sẽ gửi (chỉ số liệu, không nội dung), rồi gửi. */
export function openReport(ctl: AgentController): void {
  const dlg = h("dialog", { class: "proj-dlg" });
  const note = h("textarea", { rows: "3", maxlength: "500", placeholder: "Mô tả ngắn vấn đề (không bắt buộc)", "aria-label": "Mô tả vấn đề" });
  const pre = h("pre", { class: "rep-pre" });
  const res = h("span", { class: "res", role: "status" });
  const send = h("button", { class: "btn primary", type: "button", disabled: true, onclick: async () => { send.disabled = true; const r = await ctl.diagnosticsSend!(); res.className = "res " + (r.ok ? "ok" : "bad"); res.textContent = r.ok ? "Đã gửi, cảm ơn bạn." : "Chưa gửi được. Thử lại sau."; if (r.ok) setTimeout(() => dlg.close(), 900); else send.disabled = false; } }, "Gửi");
  const refresh = async () => { const j = await ctl.diagnosticsPreview!(note.value); pre.textContent = j ?? "Chưa có dữ liệu để gửi."; send.disabled = !j; };
  note.addEventListener("input", () => void refresh());
  dlg.append(h("div", { class: "dh" }, "Báo lỗi", h("button", { class: "btn sm", type: "button", onclick: () => dlg.close() }, "Đóng")),
    h("div", { class: "db" }, note, h("details", { class: "set-adv", open: true }, h("summary", {}, "Dữ liệu sẽ gửi (không có câu hỏi, tệp, đường dẫn)"), pre)),
    h("div", { class: "df" }, res, send));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  void refresh();
}
