/*
 * Gắn <html data-mua="noel|tet|8-3|2-9|trung-thu|20-11"> TRƯỚC lần vẽ đầu, để màu lễ (le-hoi.css) có ngay, không nháy từ màu gốc.
 * Nạp trong <head>, không defer/async (NEU_WEB_EXTRA_SCRIPT: tiền tố "head:"). Tệp riêng chứ không nội tuyến vì CSP chỉ cho script cùng nguồn.
 * Ngày, khóa tắt, ?le= và trang bỏ qua phải khớp le-hoi.js (apps/web/test/web-extra.test.ts so từng ngày).
 */
(function () {
  try { if (window.self !== window.top) return; } catch (e) { return; }
  var html = document.documentElement, OFF = "le-hoi-off:" + new URL(document.currentScript.src).pathname.replace(/[^/]*$/, "");
  var le = (location.search.match(/[?&]le=([\w-]+)/) || [])[1];
  var SKIP = /(^|\/)(exams?|thi|vao-thi|phong-thi|lam-bai|quiz(zes)?|tests?|practice|luyen-tap|luyen-de|contests?|proctor(ing)?|embed|print|present|player|checkout|thanh-toan)(\/|$)/i;
  var TET = ["2027-02-06", "2028-01-26", "2029-02-13", "2030-02-02", "2031-01-23", "2032-02-11", "2033-01-31", "2034-02-19", "2035-02-08", "2036-01-28"];
  var RAM8 = ["2027-09-15", "2028-10-03", "2029-09-22", "2030-09-12", "2031-10-01", "2032-09-19", "2033-09-08", "2034-09-26", "2035-09-16", "2036-10-04"];
  function gan() {
    var d = new Date(Date.now() + 7 * 3600e3), y = d.getUTCFullYear(), k = (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), ngay = Math.floor(d / 864e5), off = null; // giờ Việt Nam
    function near(list, a, b) { return list.some(function (s) { var n = ngay - Date.parse(s + "T00:00:00Z") / 864e5; return n >= a && n <= b; }); }
    var dip = [["noel", k >= 1215 || k <= 101], ["tet", near(TET, -7, 6)], ["8-3", k >= 304 && k <= 308], ["2-9", k >= 829 && k <= 902], ["trung-thu", near(RAM8, -7, 0)], ["20-11", k >= 1114 && k <= 1120]]
      .filter(function (x) { return le ? x[0] === le : x[1]; })[0];
    try { off = localStorage.getItem(OFF); } catch (e) {}
    var id = dip && dip[0], tat = !le && off === id + "-" + (id === "noel" && k < 200 ? y - 1 : y);
    if (id && !tat && !document.fullscreenElement && !SKIP.test(location.pathname)) html.setAttribute("data-mua", id); else html.removeAttribute("data-mua");
  }
  gan();
  // le-hoi.js gỡ hoặc gắn lớp trang trí vào <body> (bấm "Tắt trang trí", hết dịp, toàn màn hình) thì tính lại dấu.
  document.addEventListener("DOMContentLoaded", function () { new MutationObserver(gan).observe(document.body, { childList: true }); });
})();
