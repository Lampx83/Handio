/* Bộ hình ngày lễ riêng của NEU Agent: tài liệu, mã nguồn, bản vẽ (ba tab Work, Code, Design) và biểu tượng chữ N. Dùng cùng le-hoi.js. */
window.LE_HOI_RIENG = function (L) {
  var f = L.f;
  function at(x, y, k, a, body) { return "<g transform='translate(" + f(x) + " " + f(y) + ") rotate(" + f(a) + ") scale(" + f(k * 100) / 100 + ")'>" + body + "</g>"; }

  // Năm tấm thẻ, gốc (0,0) ở giữa mép trên, rộng khoảng 20, cao khoảng 25.
  var CARDS = [
    "<path d='M-9 0H5l4 4v20H-9z' fill='#fff' stroke='#a9bbd9' stroke-width='.9'/><path d='M5 0v4h4z' fill='#b9cdf3'/><path d='M-6 6h7' stroke='#2f6be0' stroke-width='2.6'/><path d='M-6 11H6M-6 15H6M-6 19H2' stroke='#a9b8d3' stroke-width='1.6'/>",
    "<path d='M-10 0h20v24h-20z' fill='#fff' stroke='#a9bbd9' stroke-width='.9'/><path d='M-10 0h20v6h-20z' fill='#1f9d63'/><path d='M-10 12h20M-10 18h20M-3.500 6v18M3.500 6v18' stroke='#a6d8c0' stroke-width='1.3'/><path d='M-3.500 12h7v6h-7z' fill='#1f9d63' opacity='.35'/>",
    "<rect x='-12' width='24' height='21' rx='2.500' fill='#12264f'/><path d='M-5 6l-4 4.500 4 4.500M5 6l4 4.500-4 4.500' fill='none' stroke='#7fd0ff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/><path d='M2 5l-4 11' stroke='#ffcf5c' stroke-width='2' stroke-linecap='round'/>",
    "<rect x='-13' width='26' height='19' rx='2' fill='#fff' stroke='#a9bbd9' stroke-width='.9'/><path d='M-13 2q0-2 2-2h22q2 0 2 2v3h-26z' fill='#ef7a3a'/><path d='M-7 16v-4M-2 16V9M3 16v-3M8 16V8' stroke='#ef7a3a' stroke-width='3'/>",
    "<path d='M0 0c8 0 12 5 12 11 0 5-4 6-7 5-3-1-4 1-3 3 1 3-1 4-3 4-7 0-11-6-11-12S-7 0 0 0z' fill='#fdf1da'/><circle cx='-6' cy='9' r='2.300' fill='#e0483e'/><circle cx='-1' cy='4.500' r='2.300' fill='#f2b632'/><circle cx='5' cy='6.500' r='2.300' fill='#2f6be0'/><circle cx='-6' cy='15.500' r='2.300' fill='#1f9d63'/>"
  ];
  var PEG = "<path d='M-1.700-4h3.400v7h-3.400z' fill='#d8a548'/>";

  // Ô chữ N đội mũ Noel, viền tuyết.
  function tile(x, y, s) {
    return "<g transform='translate(" + x + " " + y + ") scale(" + f(s * 100) / 100 + ")'><rect width='36' height='36' rx='8.500' fill='#1f55c4'/><path d='M0 22V8.500Q0 0 8.500 0h19Q36 0 36 8.500V12Z' fill='#3f7bea' opacity='.55'/><path d='M12 26V10l12 16V10' fill='none' stroke='#fff' stroke-width='4' stroke-linejoin='round' stroke-linecap='round'/><path d='M11 31h14' stroke='#f4b740' stroke-width='2' stroke-linecap='round'/></g>";
  }
  function hat(x, y, s) { return "<g transform='translate(" + x + " " + y + ") rotate(16) scale(" + s + ")'><path d='M-11 0Q-6-15 7-15q8 0 9 9-5-4-8-1 3 3 3 7z' fill='#d3303a'/><rect x='-13' y='-2.500' width='26' height='6' rx='3' fill='#fff' stroke='#a9bbd9' stroke-width='.9'/><circle cx='16' cy='-5' r='3.200' fill='#fff' stroke='#a9bbd9' stroke-width='.9'/></g>"; }

  /* Chữ N ở màn hình bắt đầu ngồi xe trượt, ba tấm thẻ làm tuần lộc kéo. Khung 300x112; logo thật (64x64) nằm ở (70, 24). */
  function deer(x, y, i, lead) {
    var c = CARDS[[1, 0, 2][i]];
    return "<g transform='translate(" + x + " " + y + ")'><g class='t" + i + "'><path d='M-7 23l-4 9M-3 23l1 9M4 23l5 8M8 22l7 6' stroke='#8a5a34' stroke-width='2.400' stroke-linecap='round'/>" +
      "<path d='M-4 0q-1-6-6-8M-5.500-4.500q-4 1-6-1M4 0q1-6 6-8M5.500-4.500q4 1 6-1' fill='none' stroke='#9a6a3c' stroke-width='2' stroke-linecap='round'/>" + at(0, 0, 1.08, 0, c) +
      (lead ? "<circle cx='13' cy='13' r='7' fill='#ff5a4d' opacity='.3' class='w'/><circle cx='13' cy='13' r='3.300' fill='#e8392f'/>" : "") + "</g></g>";
  }
  function spk(x, y, r, c, d) { return "<path class='w' style='--p:-" + d + "ms' d='M" + x + " " + (y - r) + "Q" + x + " " + y + " " + (x + r) + " " + y + "Q" + x + " " + y + " " + x + " " + (y + r) + "Q" + x + " " + y + " " + (x - r) + " " + y + "Q" + x + " " + y + " " + x + " " + (y - r) + "z' fill='" + c + "'/>"; }
  function sleigh() {
    var s = "<svg viewBox='0 0 300 112'>";
    s += spk(40, 88, 7, "#f0ae2e", 0) + spk(24, 70, 5, "#5b95ff", 900) + spk(12, 92, 4.5, "#f0ae2e", 1700) + spk(38, 52, 4, "#5b95ff", 2400);
    s += "<path d='M144 72Q170 82 184 72T222 70T268 66' fill='none' stroke='#c98f3a' stroke-width='1.800'/>";
    s += deer(184, 58, 0) + deer(224, 52, 1) + deer(264, 47, 2, true);
    s += "<path d='M57 100.500H140q15 0 15-12 0-7-6-7' fill='none' stroke='#dba53c' stroke-width='3.400' stroke-linecap='round'/><path d='M80 92v8M122 92v8' stroke='#dba53c' stroke-width='3'/>";
    s += "<path d='M54 50q9-3 11 8v22q0 9 9 9h56q8 0 9-10l1-9q8 1 8 8-1 15-16 15H72q-16 0-16-12V62q0-7-5-7-1-4 3-5z' fill='#d3303a'/><path d='M66 90h64' stroke='#f7c65a' stroke-width='2' stroke-linecap='round'/>";
    return s + hat(119, 23, 1.45) + "</svg>";
  }

  // Cảnh trên thiệp: cửa sổ ứng dụng, cây thông xếp từ tài liệu, mã và bản vẽ; con trỏ vừa đặt ô chữ N lên ngọn.
  function scene() {
    var s = L.sky("#081a40", "#173a7c", "#3f6db8") + L.stars(46, 210), i, r = L.rng(91);
    s += "<path d='M0 300q90-26 190-8t190-6v74H0z' fill='#dfeaf9'/><path d='M0 318q110-20 210-4t170-8v54H0z' fill='#fff'/>";
    s += "<rect x='52' y='44' width='276' height='258' rx='12' fill='#0d2452' stroke='#5f8ad6' stroke-width='2'/><path d='M53 72V56q0-11 11-11h252q11 0 11 11v16z' fill='#1c4390'/><circle cx='68' cy='58' r='4' fill='#ff8f7a'/><circle cx='81' cy='58' r='4' fill='#ffd15c'/><circle cx='94' cy='58' r='4' fill='#8fe0b4'/><rect x='128' y='52' width='124' height='12' rx='6' fill='#0d2452' opacity='.65'/>";
    // cây: ba tầng tán, trên tán kẹp các tấm thẻ
    s += "<path d='M180 268h20v30h-20z' fill='#7d5233'/><path d='M190 106l44 62h-22l40 50h-24l40 54H112l40-54h-24l40-50h-22z' fill='#1e7a52'/><path d='M190 106l44 62h-22l40 50h-24l40 54h-78z' fill='#17633f'/>";
    s += "<g fill='none' stroke='#ffe2a0' stroke-width='1.6' opacity='.85'><path d='M160 160q30 16 66 2M146 208q44 22 94 2M130 260q60 22 124 0'/></g>";
    [[176, 134, 0.8, -8, 0], [205, 142, 0.72, 9, 2], [160, 176, 0.95, -6, 1], [203, 180, 0.95, 7, 4], [139, 224, 1.08, -7, 3], [184, 226, 1.12, 3, 0], [230, 224, 1.08, 8, 2]].forEach(function (c) { s += at(c[0], c[1], c[2], c[3], CARDS[c[4]] + PEG); });
    [[190, 160], [168, 166], [222, 167], [158, 214], [214, 217], [142, 264], [166, 272], [214, 272], [240, 264], [186, 216]].forEach(function (p, k) { s += "<circle class='w' style='--p:-" + k * 470 + "ms' cx='" + p[0] + "' cy='" + p[1] + "' r='3.600' fill='" + ["#ffd66b", "#ff9b86", "#9cc6ff"][k % 3] + "'/>"; });
    s += "<g class='w' style='--p:0ms'><circle cx='190' cy='96' r='30' fill='#ffd66b' opacity='.22'/></g>" + tile(174, 80, 0.89);
    s += "<path d='M214 104l5 24 6-8 9 9 5-5-9-9 9-4z' fill='#fff' stroke='#0d2452' stroke-width='1.800' stroke-linejoin='round'/>";
    // quà: màu của tài liệu, bảng tính, trình chiếu
    [[84, 284, 40, 34, "#2f6be0"], [258, 288, 36, 30, "#ef7a3a"], [296, 296, 28, 24, "#1f9d63"]].forEach(function (q) { s += "<path d='M" + q[0] + " " + q[1] + "h" + q[2] + "v" + q[3] + "h-" + q[2] + "z' fill='" + q[4] + "'/><path d='M" + (q[0] + q[2] / 2) + " " + q[1] + "v" + q[3] + "M" + q[0] + " " + (q[1] + q[3] * 0.4) + "h" + q[2] + "' stroke='#fff3d2' stroke-width='4'/><path d='M" + (q[0] + q[2] / 2) + " " + q[1] + "q-12-12-13-3 0 5 13 3 12-12 13-3 0 5-13 3' fill='none' stroke='#fff3d2' stroke-width='3'/>"; });
    for (i = 0; i < 9; i++) s += "<circle cx='" + f(r() * 380) + "' cy='" + f(326 + r() * 28) + "' r='1.600' fill='#c5d7f0'/>";
    return L.pic("Cây thông xếp từ tài liệu, bảng tính, mã nguồn và bản vẽ trong cửa sổ NEU Agent", s);
  }

  // Tia sáng bốn cánh rơi nhẹ.
  function spark(g) {
    g.beginPath(); g.moveTo(0, -15);
    [[15, 0], [0, 15], [-15, 0], [0, -15]].forEach(function (p) { g.quadraticCurveTo(0, 0, p[0], p[1]); });
    g.fill();
  }
  /* Áo đỏ Noel: chỉ đổi biến màu, chỉ ở màn hình bắt đầu; vào cuộc trò chuyện là về xanh NEU. */
  function aoDo() {
    var man = ":has(.panel:not([hidden]) .welcome)", sang = ":root" + man, toi = ":root[data-theme=\"dark\"]" + man, may = ":root:not([data-theme=\"light\"])" + man;
    var mauToi = "{--bg:#140e10;--accent:#f58a8a;--accent-hover:#ffa3a1;--accent-fg:#2a0a0d;--accent-soft:#3a1a1f;--err:#ffb066;--err-soft:#35220f;--mode-bypass:#ffb066}";
    return sang + "{--bg:#fbf7f5;--accent:#b3202c;--accent-hover:#8a1620;--accent-fg:#ffffff;--accent-soft:#fdeeee;--err:#8a4300;--err-soft:#fff0df;--mode-bypass:#8a4300}" +
      sang + " .topbar{background:#8f1824;border-color:#741019}" +
      // chỉ đổi trên nút và tab của thanh đầu trang, bảng chọn thả xuống giữ màu thường
      sang + " .topbar :is(.brand,.tabs,.iconbtn,.btn){--text:#ffffff;--muted:#ffdcd9;--raise:#b3202c;--panel:#8f1824;--panel2:#741019;--border:#ad4650;--border-strong:#d07a80;--hover:rgb(255 255 255/.12);--accent:#ffd66b;--accent-fg:#4a0d15;--accent-soft:#6b0f18}" +
      toi + mauToi + toi + " .topbar{background:#5c0f19}" +
      "@media (prefers-color-scheme:dark){" + may + mauToi + may + " .topbar{background:#5c0f19}}";
  }
  return {
    chung: { garland: false },   // năm dịp kia dùng hình mặc định, không treo dải ngang
    noel: {
      nut: ["Thả tia sáng", "Drop sparkles"], orn: false, scene: scene,
      trang: aoDo(), logo: ".topbar .brand-mark", tuyet: { o: "dau", vao: ".topbar", hat: 24, h: 10, hNho: 8 },
      lop: [{ kieu: "gan", vao: ".welcome .brand-mark", w: 300, wNho: 300, h: 112, ax: 0.5, ay: 0.5, bx: 0.34, by: 0.5, mo: true, lop: "xe", svg: sleigh }],
      // quả châu mặc định chỉ là dự phòng khi xe trượt không hiện được: chờ 3 giây kể từ lúc màn hình bắt đầu mở, khỏi nháy
      css: ".o{animation:cho 3s steps(1)!important}@keyframes cho{0%,100%{visibility:hidden}}.xe .t0,.xe .t1,.xe .t2{animation:nhay 1.5s ease-in-out infinite}.xe .t1{animation-delay:-.5s}.xe .t2{animation-delay:-1s}@keyframes nhay{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}",
      fall: { draw: spark, size: [8, 15], spin: 0.8 }, colors: ["#ffd15c", "#ff9a93", "#ffffff"],
      card: ["#0f2a5e", "#cfdef8"], nutMau: ["#ffd15c", "#0f2a5e"],
      vi: { h: "Giáng sinh an lành", p: "Cảm ơn bạn đã làm việc cùng NEU Agent. Chúc bạn kỳ nghỉ ấm áp, việc cuối năm nhẹ tay." },
      en: { h: "Merry Christmas", p: "Thank you for working with NEU Agent. Have a warm holiday and a light end-of-year to-do list." }
    }
  };
};
