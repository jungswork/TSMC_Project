/* ============================================================
 * 3D 場景：真實比例的 FAB 與廠務棟、依期數增減的園區，以及用 OpenStreetMap 圖資建立的周邊環境
 * 座標：世界 X 向東、Y 向上、Z 向南（所以北方是 −Z），單位公尺。
 * 需要全域的 THREE（three.js r149）。對外介面掛在 window.Fab3D。
 *
 * 場景有兩套：
 *   戶外：園區全景、FAB 外觀、剖面共用，有周邊環境與日光
 *   展示台：分層展開專用，沒有底圖，只有深色背景與設備
 * ============================================================ */
(function () {
"use strict";
const T = window.THREE;
if (!T) { window.Fab3D = null; return; }

const DEG = Math.PI / 180;
const col = hex => new T.Color(hex).convertSRGBToLinear();          // 顏色一律以 sRGB 指定，轉成線性再給 three
const rgb = hex => { const c = col(hex); return [c.r, c.g, c.b]; };
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/* ---------- 把彩色三角形累積成一個幾何體 ---------- */
class Mesher {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, color, nrm) {
    if (!nrm) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nrm = [nx / l, ny / l, nz / l];
    }
    for (const v of [a, b, c]) { this.p.push(v[0], v[1], v[2]); this.n.push(nrm[0], nrm[1], nrm[2]); this.c.push(color[0], color[1], color[2]); }
  }
  quad(a, b, c, d, color, nrm) { this.tri(a, b, c, color, nrm); this.tri(a, c, d, color, nrm); }
  // 以中心與尺寸畫軸向方塊
  box(cx, cy, cz, sx, sy, sz, color) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color, [0, 1, 0]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, [0, -1, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, [0, 0, 1]);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, [0, 0, -1]);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, [-1, 0, 0]);
    return this;
  }
  // 上緣有倒角的方塊：機殼的邊緣會反光，看起來比純方塊立體
  bev(cx, cy, cz, sx, sy, sz, color, b = .12) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2, ym = y1 - b;
    const X0 = x0 + b, X1 = x1 - b, Z0 = z0 + b, Z1 = z1 - b;
    this.quad([X0, y1, Z1], [X1, y1, Z1], [X1, y1, Z0], [X0, y1, Z0], color, [0, 1, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, ym, z1], [x0, ym, z1], color, [0, 0, 1]);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, ym, z0], [x1, ym, z0], color, [0, 0, -1]);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, ym, z0], [x1, ym, z1], color, [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, ym, z1], [x0, ym, z0], color, [-1, 0, 0]);
    const s = Math.SQRT1_2;
    this.quad([x0, ym, z1], [x1, ym, z1], [X1, y1, Z1], [X0, y1, Z1], color, [0, s, s]);
    this.quad([x1, ym, z0], [x0, ym, z0], [X0, y1, Z0], [X1, y1, Z0], color, [0, s, -s]);
    this.quad([x1, ym, z1], [x1, ym, z0], [X1, y1, Z0], [X1, y1, Z1], color, [s, s, 0]);
    this.quad([x0, ym, z0], [x0, ym, z1], [X0, y1, Z1], [X0, y1, Z0], color, [-s, s, 0]);
    return this;
  }
  // 圓柱：axis 為 "x"、"y" 或 "z"，中心在 (cx,cy,cz)，長度 len；法線逐頂點計算，表面才會平滑
  cyl(cx, cy, cz, r, len, color, axis = "y", seg = 14, r2 = r) {
    const P = (a, t, rad) => {
      const u = Math.cos(a) * rad, v = Math.sin(a) * rad;
      return axis === "y" ? [cx + u, cy + t, cz + v] : axis === "x" ? [cx + t, cy + u, cz + v] : [cx + u, cy + v, cz + t];
    };
    const N = a => { const u = Math.cos(a), v = Math.sin(a); return axis === "y" ? [u, 0, v] : axis === "x" ? [0, u, v] : [u, v, 0]; };
    const h = len / 2, flip = axis === "y";
    const put = (v, n) => { this.p.push(v[0], v[1], v[2]); this.n.push(n[0], n[1], n[2]); this.c.push(color[0], color[1], color[2]); };
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2, n0 = N(a0), n1 = N(a1);
      const q = [[P(a0, -h, r), n0], [P(a1, -h, r), n1], [P(a1, h, r2), n1], [P(a0, h, r2), n0]];
      if (flip) q.reverse();
      for (const k of [0, 1, 2, 0, 2, 3]) put(q[k][0], q[k][1]);
      const top = [P(0, h, 0), P(a0, h, r2), P(a1, h, r2)], bot = [P(0, -h, 0), P(a1, -h, r), P(a0, -h, r)];
      if (flip) { top.reverse(); bot.reverse(); }
      const nt = axis === "y" ? [0, 1, 0] : axis === "x" ? [1, 0, 0] : [0, 0, 1];
      this.tri(top[0], top[1], top[2], color, nt); this.tri(bot[0], bot[1], bot[2], color, nt.map(v => -v));
    }
    return this;
  }
  geometry() {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new T.Float32BufferAttribute(this.n, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(this.c, 3));
    return g;
  }
  mesh(mat, cast = true, receive = true) { const m = new T.Mesh(this.geometry(), mat); m.castShadow = cast; m.receiveShadow = receive; return m; }
}

/* ---------- 程式產生的貼圖 ---------- */
function canvasTex(w, h, draw, repeatX = 1, repeatY = 1) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  draw(cv.getContext("2d"), w, h);
  const tex = new T.CanvasTexture(cv);
  tex.encoding = T.sRGBEncoding; tex.wrapS = tex.wrapT = T.RepeatWrapping; tex.repeat.set(repeatX, repeatY); tex.anisotropy = 8;
  return tex;
}
const noise = (g, w, h, amount, seed = 7) => {
  const r = rng(seed), img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const v = (r() - .5) * amount; d[i] += v; d[i + 1] += v; d[i + 2] += v; }
  g.putImageData(img, 0, 0);
};
// 可以無縫重複的柔和雜訊（幾層不同尺度相加），回傳 0～1
function tileNoise(n, seed, octaves) {
  const r = rng(seed), layers = octaves.map(([cells, amp]) => ({ cells, amp, v: Array.from({ length: cells * cells }, () => r()) }));
  const total = octaves.reduce((s, o) => s + o[1], 0), s3 = t => t * t * (3 - 2 * t);
  return (x, y) => {
    let sum = 0;
    for (const { cells, amp, v } of layers) {
      const fx = x / n * cells, fy = y / n * cells, ix = Math.floor(fx) % cells, iy = Math.floor(fy) % cells, jx = (ix + 1) % cells, jy = (iy + 1) % cells, tx = s3(fx - Math.floor(fx)), ty = s3(fy - Math.floor(fy));
      sum += amp * lerp(lerp(v[iy * cells + ix], v[iy * cells + jx], tx), lerp(v[jy * cells + ix], v[jy * cells + jx], tx), ty);
    }
    return sum / total;
  };
}
// 依台積商標的樣子手繪的招牌：帶方格晶粒的晶圓，上面壓著紅色的小寫字標（不是官方圖檔）
function drawLogo(g, w, h) {
  const cx = w / 2, cy = h / 2, R = h * .47; g.clearRect(0, 0, w, h);
  g.save(); g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fillStyle = "#30363d"; g.fill(); g.clip();
  const n = 8, s = R * 2 / n, gap = s * .12;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = cx - R + i * s, y = cy - R + j * s, k = (i + j) / (2 * n - 2), v = Math.round(lerp(255, 196, k)); g.fillStyle = `rgb(${v},${v + 2},${v + 5})`; g.beginPath(); g.rect(x + gap / 2, y + gap / 2, s - gap, s - gap); g.fill(); }
  g.restore(); g.lineWidth = R * .035; g.strokeStyle = "#ffffff"; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
  g.textAlign = "center"; g.textBaseline = "alphabetic"; g.lineJoin = "round"; g.font = `900 ${h * .5}px "Rockwell Extra Bold", Rockwell, "Roboto Slab", Georgia, "Times New Roman", serif`;
  const fit = Math.min(1, w * .95 / g.measureText("tsmc").width); g.save(); g.translate(cx, cy + h * .15); g.scale(fit, 1); g.lineWidth = h * .075; g.strokeStyle = "#ffffff"; g.strokeText("tsmc", 0, 0); g.fillStyle = "#d8131b"; g.fillText("tsmc", 0, 0); g.lineWidth = h * .008; g.strokeStyle = "#d8131b"; g.strokeText("tsmc", 0, 0); g.restore();
}
// 貼圖的 UV 一律以公尺計；repeat 設成「每公尺重複幾次」
const TEX = {};
function makeTextures() {
  TEX.clad = canvasTex(512, 256, (g, w, h) => {            // 金屬帷幕板：一張 12 m × 6 m，內含 4 × 3 片
    g.fillStyle = "#e4e8ec"; g.fillRect(0, 0, w, h);
    const r = rng(4), pw = w / 4, ph = h / 3;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const v = 224 + r() * 14 | 0; g.fillStyle = `rgb(${v},${v + 3},${v + 7})`; g.fillRect(i * pw, j * ph, pw, ph);
      g.fillStyle = "rgba(255,255,255,.5)"; g.fillRect(i * pw + 2, j * ph + 2, pw - 4, 1.5);
      g.fillStyle = "rgba(96,108,124,.55)"; g.fillRect(i * pw, (j + 1) * ph - 2, pw, 2); g.fillRect((i + 1) * pw - 1.5, j * ph, 1.5, ph);
    }
  }, 1 / 12, 1 / 6);
  // 外觀參考台積新聞中心的廠房照片：灰白錯落的直條板（十四廠）、深色基座（熊本廠）、深灰石材塊（十八廠）
  TEX.tiles = canvasTex(1024, 576, (g, w, h) => {          // 一張 48 m × 27 m，直條寬 1.5 m，長短與灰階錯落
    g.fillStyle = "#f3f5f6"; g.fillRect(0, 0, w, h); const r = rng(140), cw = w / 32, u = h / 27, tones = ["#f7f9fa", "#f7f9fa", "#f7f9fa", "#e3e7ea", "#cfd5d9", "#b3bbc1", "#969fa7"];
    for (let i = 0; i < 32; i++) { let y = -r() * 5; while (y < 27) { const l = 2.5 + r() * 6; g.fillStyle = tones[Math.floor(r() * tones.length)]; g.fillRect(i * cw, y * u, cw, l * u); g.fillStyle = "rgba(90,100,112,.35)"; g.fillRect(i * cw, (y + l) * u - 1, cw, 1.5); y += l; } g.fillStyle = "rgba(90,100,112,.4)"; g.fillRect(i * cw, 0, 1.5, h); }
  }, 1 / 48, 1 / 27);
  TEX.base = canvasTex(256, 128, (g, w, h) => {            // 深色基座板：6 m × 3 m
    const r = rng(6); for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { const v = 62 + r() * 12 | 0; g.fillStyle = `rgb(${v},${v + 4},${v + 9})`; g.fillRect(i * 64, j * 64, 64, 64); g.fillStyle = "rgba(255,255,255,.10)"; g.fillRect(i * 64, j * 64, 64, 1.5); g.fillStyle = "rgba(0,0,0,.5)"; g.fillRect(i * 64, j * 64, 1.5, 64); }
  }, 1 / 6, 1 / 3);
  TEX.stone = canvasTex(512, 512, (g, w, h) => {           // 深灰石材：12 m × 12 m，大小不一的分割
    const r = rng(18); let y = 0; while (y < h) { const rh = [64, 85, 106][Math.floor(r() * 3)]; let x = -r() * 80; while (x < w) { const rw = 90 + r() * 130, v = 60 + r() * 14 | 0; g.fillStyle = `rgb(${v},${v + 5},${v + 12})`; g.fillRect(x, y, rw, rh); g.fillStyle = "rgba(20,22,26,.55)"; g.fillRect(x, y, 2, rh); x += rw; } g.fillStyle = "rgba(20,22,26,.55)"; g.fillRect(0, y, w, 2); y += rh; }
    noise(g, w, h, 12, 19);
  }, 1 / 12, 1 / 12);
  TEX.fins = canvasTex(64, 256, (g, w, h) => {             // 水平格柵：銀白鋁條與深色間隙，一張高 4 m
    g.fillStyle = "#4c5661"; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 32) { const gr = g.createLinearGradient(0, y, 0, y + 20); gr.addColorStop(0, "#f4f7f9"); gr.addColorStop(1, "#b4bec7"); g.fillStyle = gr; g.fillRect(0, y, w, 20); }
  }, 1 / 4, 1 / 4);
  TEX.office = canvasTex(256, 256, (g, w, h) => {          // 辦公棟：白色橫帶配藍綠玻璃，一層 4.2 m，共兩層
    const r = rng(81); for (let j = 0; j < 2; j++) { for (let i = 0; i < 8; i++) { const k = r() * 22, gr = g.createLinearGradient(0, j * 128, 0, j * 128 + 128); gr.addColorStop(0, `rgb(${104 + k},${152 + k},${172 + k})`); gr.addColorStop(1, `rgb(${52 + k},${88 + k},${108 + k})`); g.fillStyle = gr; g.fillRect(i * 32, j * 128, 32, 128); g.fillStyle = "rgba(225,235,240,.8)"; g.fillRect(i * 32, j * 128, 1.5, 128); } g.fillStyle = "#f6f8f9"; g.fillRect(0, j * 128, w, 40); g.fillStyle = "rgba(40,50,60,.45)"; g.fillRect(0, j * 128 + 40, w, 5); }
  }, 1 / 12, 1 / 8.4);
  TEX.logo = canvasTex(1024, 720, drawLogo); TEX.logo.repeat.set(1, 1); TEX.logo.wrapS = TEX.logo.wrapT = T.ClampToEdgeWrapping;
  TEX.louver = canvasTex(64, 128, (g, w, h) => {           // 進氣百葉
    g.fillStyle = "#66717e"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) { g.fillStyle = "#333b45"; g.fillRect(0, y + 9, w, 7); g.fillStyle = "#9aa5b3"; g.fillRect(0, y, w, 3); }
    g.fillStyle = "#4b5561"; g.fillRect(0, 0, 3, h);
  }, 1 / 3, 1 / 2);
  TEX.glass = canvasTex(256, 256, (g, w, h) => {           // 玻璃帷幕：3 m × 4 m 一格，每格反射的天空略有不同
    const r = rng(8);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const k = r(), gr = g.createLinearGradient(0, j * 64, 0, j * 64 + 64);
      gr.addColorStop(0, `rgb(${92 + k * 34 | 0},${128 + k * 34 | 0},${158 + k * 30 | 0})`); gr.addColorStop(1, `rgb(${46 + k * 20 | 0},${68 + k * 22 | 0},${90 + k * 22 | 0})`);
      g.fillStyle = gr; g.fillRect(i * 64, j * 64, 64, 64);
    }
    g.fillStyle = "#c8d0d8"; for (let i = 0; i < 4; i++) { g.fillRect(i * 64, 0, 3, h); g.fillRect(0, i * 64, w, 6); }
  }, 1 / 12, 1 / 16);
  TEX.win = canvasTex(256, 256, (g, w, h) => {             // 公共建築的開窗：4 m × 3.6 m 一格
    g.fillStyle = "#ece8e0"; g.fillRect(0, 0, w, h);
    const r = rng(15);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const k = r() * 26 | 0; g.fillStyle = `rgb(${84 + k},${104 + k},${122 + k})`; g.fillRect(i * 64 + 9, j * 64 + 16, 46, 32);
      g.fillStyle = "rgba(255,255,255,.22)"; g.fillRect(i * 64 + 9, j * 64 + 16, 46, 8);
      g.fillStyle = "#d8d3c9"; g.fillRect(i * 64 + 31, j * 64 + 16, 2, 32); g.fillRect(i * 64, j * 64 + 60, 64, 3);
    }
  }, 1 / 16, 1 / 14.4);
  TEX.roof = canvasTex(256, 256, (g, w, h) => {            // 屋面防水膜，帶接縫
    g.fillStyle = "#b7bdc2"; g.fillRect(0, 0, w, h);
    const f = tileNoise(w, 12, [[3, 1], [9, .5]]), img = g.getImageData(0, 0, w, h), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (f(x, y) - .5) * 22, i = (y * w + x) * 4; d[i] += v; d[i + 1] += v; d[i + 2] += v; }
    g.putImageData(img, 0, 0);
    g.fillStyle = "rgba(110,120,132,.32)"; for (let i = 0; i < 4; i++) g.fillRect(i * 64, 0, 1.5, h);
  }, 1 / 24, 1 / 24);
  TEX.concrete = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#b9bdc1"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(90,96,104,.4)"; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
    noise(g, w, h, 12, 5);
  }, 1 / 12, 1 / 12);
  TEX.raised = canvasTex(128, 128, (g, w, h) => {          // 高架地板：格板帶開孔
    g.fillStyle = "#e9ecf0"; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(130,140,155,.5)";
    for (let y = 12; y < h; y += 13) for (let x = 12; x < w; x += 13) { g.beginPath(); g.arc(x, y, 2.2, 0, 7); g.fill(); }
    g.strokeStyle = "rgba(120,130,145,.8)"; g.lineWidth = 3; g.strokeRect(1.5, 1.5, w - 3, h - 3);
  }, 1 / 1.2, 1 / 1.2);
  TEX.ceil = canvasTex(64, 64, (g, w, h) => {              // 天花板格柵（沒有 FFU 的盲板）
    g.fillStyle = "#4b5563"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#7d899a"; g.lineWidth = 4; g.strokeRect(2, 2, w - 4, h - 4);
  }, 1 / 1.2, 1 / 1.2);
  TEX.ffu = canvasTex(128, 128, (g, w, h) => {             // FFU 頂面：風扇進風口
    g.fillStyle = "#eef3f8"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#a9b6c5"; g.lineWidth = 5; g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = "#33455c"; g.beginPath(); g.arc(64, 64, 40, 0, 7); g.fill();
    g.strokeStyle = "#8fb6dd"; g.lineWidth = 3; for (const q of [34, 25, 16]) { g.beginPath(); g.arc(64, 64, q, 0, 7); g.stroke(); }
    g.fillStyle = "#dfe9f3"; g.beginPath(); g.arc(64, 64, 8, 0, 7); g.fill();
  });
  TEX.ground = canvasTex(512, 512, (g, w, h) => {          // 地面：低對比的草地與土色
    const f = tileNoise(w, 31, [[3, 1], [8, .6], [24, .3], [90, .18]]), img = g.createImageData(w, h), d = img.data, a = [158, 171, 128], b = [124, 146, 98];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = clamp((f(x, y) - .3) * 2.4, 0, 1), i = (y * w + x) * 4; for (let k = 0; k < 3; k++) d[i + k] = lerp(a[k], b[k], t); d[i + 3] = 255; }
    g.putImageData(img, 0, 0);
  }, 1 / 1100, 1 / 1100);
  TEX.curtain = canvasTex(4, 128, (g, w, h) => {           // 光幕：底部亮、往上淡出
    const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, "rgba(255,255,255,.75)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  TEX.stage = canvasTex(1024, 1024, (g, w, h) => {         // 展示台的地面：中央微亮，往外融入背景
    const gr = g.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w / 2); gr.addColorStop(0, "#5d6a80"); gr.addColorStop(.5, "#465268"); gr.addColorStop(1, "#333d50");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  for (const k of ["curtain", "stage"]) TEX[k].wrapS = TEX[k].wrapT = T.ClampToEdgeWrapping;
}

/* ---------- 半屏山：沿四個峰連成的稜線，往兩側以高斯曲線降到平地，再加上細部起伏 ---------- */
let RIDGE = [];
const hillNoise = tileNoise(1600, 51, [[7, 1], [19, .55], [47, .3]]);
function setRidge(peaks) {
  const byName = n => peaks.find(p => p[0].indexOf(n) >= 0);
  const pts = [byName("南半屏山"), byName("南峰"), byName("最高處"), byName("北峰")].filter(Boolean).map(p => [p[1], p[2], p[3]]);
  if (pts.length < 2) { RIDGE = []; return; }
  const a = pts[0], b = pts[pts.length - 1];
  const dirA = [a[0] - pts[1][0], a[1] - pts[1][1]], la = Math.hypot(dirA[0], dirA[1]);
  const dirB = [b[0] - pts[pts.length - 2][0], b[1] - pts[pts.length - 2][1]], lb = Math.hypot(dirB[0], dirB[1]);
  RIDGE = [[a[0] + dirA[0] / la * 330, a[1] + dirA[1] / la * 330, 8], ...pts, [b[0] + dirB[0] / lb * 300, b[1] + dirB[1] / lb * 300, 10]];
}
function hillHeight(x, y) {      // x 向東、y 向北
  let best = 0;
  for (let i = 0; i < RIDGE.length - 1; i++) {
    const a = RIDGE[i], b = RIDGE[i + 1], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t));
    const h = lerp(a[2], b[2], t) * Math.exp(-Math.pow(d / 185, 2) * 1.1);
    if (h > best) best = h;
  }
  if (best < 1.5) return 0;
  const n = hillNoise(((x % 1600) + 1600) % 1600, ((y % 1600) + 1600) % 1600) - .5;
  return Math.max(0, best + n * 46 * Math.min(1, best / 70) * (1 - .45 * best / 181));
}

/* ---------- 多邊形工具 ---------- */
const ringOf = flat => { const r = []; for (let i = 0; i < flat.length; i += 2) r.push([flat[i] / 10, flat[i + 1] / 10]); return r; };
const lineOf = (flat, from = 0) => { const r = []; for (let i = from; i < flat.length; i += 2) r.push([flat[i] / 10, flat[i + 1] / 10]); return r; };
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const ringArea = ring => { let s = 0; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const triangulate = ring => T.ShapeUtils.triangulateShape(ring.map(p => new T.Vector2(p[0], p[1])), []);
const bounds = ring => { const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]); return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; };
// 平面多邊形（貼在地面上方 y 處）
const UP = [0, 1, 0];
function flatPolys(m, rings, y, color) {
  for (const ring of rings) {
    if (ring.length < 3) continue;
    for (const [a, b, c] of triangulate(ring)) m.tri([ring[a][0], y, -ring[a][1]], [ring[b][0], y, -ring[b][1]], [ring[c][0], y, -ring[c][1]], color, UP);
  }
}
// 折線加寬成帶狀：轉折處用斜接，彎道才會平順；y 可以是固定高度，也可以是依位置計算高度的函式（高架的引道用）
function ribbon(m, line, width, y, color) {
  const pts = line.filter((p, i) => !i || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > .05), n = pts.length, hw = width / 2;
  if (n < 2) return;
  const dir = []; for (let i = 0; i < n - 1; i++) { const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dy); dir.push([dx / l, dy / l]); }
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const a = dir[Math.max(0, i - 1)], b = dir[Math.min(n - 2, i)]; let tx = a[0] + b[0], ty = a[1] + b[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const k = hw / Math.max(.45, tx * b[0] + ty * b[1]), ext = i === 0 ? -hw * .6 : i === n - 1 ? hw * .6 : 0;      // 兩端各多伸一點，蓋住路口的缺口
    const x = pts[i][0] + tx * ext, yy = pts[i][1] + ty * ext;
    const h = typeof y === "function" ? y(pts[i]) : y; L.push([x - ty * k, h, -(yy + tx * k)]); R.push([x + ty * k, h, -(yy - tx * k)]);
  }
  for (let i = 0; i < n - 1; i++) m.quad(R[i], R[i + 1], L[i + 1], L[i], color, UP);
}
// 每隔 step 公尺補一個點，並回傳沿線的位置與方向
function along(line, step, from = 0) {
  const out = []; let acc = from;
  for (let i = 0; i < line.length - 1; i++) { const a = line[i], b = line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .01) continue; for (; acc <= l; acc += step) out.push([lerp(a[0], b[0], acc / l), lerp(a[1], b[1], acc / l), Math.atan2(b[1] - a[1], b[0] - a[0])]); acc -= l; }
  return out;
}
function dashes(m, line, width, on, off, y, color) {
  let acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < .1) continue;
    for (let d = -acc; d < l; d += on + off) { const s = Math.max(0, d), e = Math.min(l, d + on); if (e > s + .5) ribbon(m, [[lerp(a[0], b[0], s / l), lerp(a[1], b[1], s / l)], [lerp(a[0], b[0], e / l), lerp(a[1], b[1], e / l)]], width, y, color); }
    acc = (acc + l) % (on + off);
  }
}
// 把多邊形往上拉成量體：牆面帶 UV（公尺），可以貼開窗或玻璃帷幕的貼圖；屋頂另外放進 roofs
function wallGeometry(items) {
  const p = [], n = [], u = [], c = [];
  for (const { ring, h, tone } of items) {
    const ccw = ringArea(ring) > 0; let run = 0;
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i], b = ring[(i + 1) % ring.length]; if (!ccw) [a, b] = [b, a];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nn = [dy / l, 0, dx / l];
      const v = [[a[0], 0, -a[1], run, 0], [b[0], 0, -b[1], run + l, 0], [b[0], h, -b[1], run + l, h], [a[0], h, -a[1], run, h]];
      for (const k of [0, 1, 2, 0, 2, 3]) { p.push(v[k][0], v[k][1], v[k][2]); n.push(...nn); u.push(v[k][3], v[k][4]); c.push(...tone); }
      run += l;
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(n, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(u, 2)); g.setAttribute("color", new T.Float32BufferAttribute(c, 3)); return g;
}
const scaleUV = (geo, w, h, oy = 0) => { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h + oy); return geo; };

/* ============================================================
 * 場景狀態
 * ============================================================ */
let renderer, scene, camera, host, labelLayer, veilEl, tipEl, compassEl, osm = null, sun, hemi, rim, dome, post = null;
let envGroup, campusGroup = null, fabGroup = null, cubGroup = null, stageGroup, zoneGroup = null;
let envOutdoor = null, envStage = null, fogOutdoor, fogStage, bgOutdoor, bgStage;
let M = {};                    // 共用材質
const S = {                    // 互動狀態
  target: new T.Vector3(), radius: 2600, az: 0, pol: 55 * DEG,
  explode: 0, cut: 0, cutPos: 0.5, mode: "site", autoRotate: false, selected: null, eq: null,
  tween: null, dirty: true, shadowDirty: true, time: 0, instant: false, quality: 3
};
let SITE = null;               // 由圖資算出的基地資訊
let levels = [];               // { id, kind, group, inner, baseY, index, hit, equip, floorY }
let labels = [];               // { el, pos:Vector3, kind, ... }
let clipPlane = null;
let plumes = [], campusPlumes = [], air = null, shellP1 = null, pickShells = [], nearGroup = null;
let onSelect = () => {}, onView = () => {};
let lastInfo = null, geoKey = "", campusKey = "";

/* ---------- 材質 ---------- */
function makeMaterials() {
  const std = o => new T.MeshStandardMaterial(o);
  M.vc = std({ vertexColors: true, roughness: .9, metalness: 0, side: T.DoubleSide });
  M.vcMetal = std({ vertexColors: true, roughness: .42, metalness: .28, side: T.DoubleSide });
  M.ground = std({ map: TEX.ground, roughness: 1, metalness: 0 });
  M.clad = std({ map: TEX.clad, roughness: .38, metalness: .25, side: T.DoubleSide });
  M.louver = std({ map: TEX.louver, roughness: .55, metalness: .4, side: T.DoubleSide });
  M.tiles = std({ map: TEX.tiles, roughness: .5, metalness: .08, side: T.DoubleSide });
  M.base = std({ map: TEX.base, roughness: .55, metalness: .25, side: T.DoubleSide });
  M.stone = std({ map: TEX.stone, roughness: .8, metalness: .03, side: T.DoubleSide });
  M.fins = std({ map: TEX.fins, roughness: .35, metalness: .45, side: T.DoubleSide });
  M.office = std({ map: TEX.office, roughness: .2, metalness: .35, side: T.DoubleSide });
  M.logo = std({ map: TEX.logo, emissive: new T.Color(1, 1, 1), emissiveMap: TEX.logo, emissiveIntensity: .22, roughness: .5, transparent: true, alphaTest: .35, side: T.DoubleSide });
  M.glassWall = std({ map: TEX.glass, roughness: .12, metalness: .65, side: T.DoubleSide });
  M.win = std({ map: TEX.win, vertexColors: true, roughness: .75, metalness: 0, side: T.DoubleSide });
  M.roof = std({ map: TEX.roof, roughness: .88, metalness: 0, side: T.DoubleSide });
  M.concrete = std({ map: TEX.concrete, roughness: .85, metalness: 0 });
  M.raised = std({ map: TEX.raised, roughness: .4, metalness: .05 });
  M.ceil = std({ map: TEX.ceil, roughness: .7, metalness: .2 });
  M.glass = std({ color: col(0xbfe0ff), roughness: .08, metalness: 0, transparent: true, opacity: .16, side: T.DoubleSide, depthWrite: false });
  M.yellow = std({ color: col(0xffcf33), emissive: col(0xffb800), emissiveIntensity: .12, roughness: .6, transparent: true, opacity: .42, depthWrite: false });
  M.reserve = std({ color: col(0x8fa3bd), roughness: .8, transparent: true, opacity: .25, depthWrite: false });
  M.ffu = std({ map: TEX.ffu, emissive: col(0x7fc4ff), emissiveIntensity: .1, roughness: .45, metalness: .15 });
  M.coil = std({ color: col(0x3f93ea), roughness: .35, metalness: .55 });
  M.gear = std({ color: col(0x8d99a8), roughness: .5, metalness: .4 });
  M.truss = std({ color: col(0x7d8a9c), roughness: .5, metalness: .5 });
  M.water = std({ color: col(0x5f9fc4), roughness: .12, metalness: .15, side: T.DoubleSide });
  M.hit = new T.MeshBasicMaterial({ visible: false });
  const gold = col(0xffb000).multiplyScalar(1.25);
  M.zoneFill = new T.MeshBasicMaterial({ color: gold, transparent: true, opacity: .3, depthWrite: false, side: T.DoubleSide });
  M.zoneEdge = new T.MeshBasicMaterial({ color: gold });
  M.zoneCurtain = new T.MeshBasicMaterial({ color: gold, map: TEX.curtain, transparent: true, opacity: .55, depthWrite: false, side: T.DoubleSide });
  M.zoneLine = new T.MeshBasicMaterial({ color: col(0x6f9fd8), transparent: true, opacity: .55, depthWrite: false });
}
// FAB 本體的材質需要支援剖面（裁切平面），所以另外複製一份
const CLIPPED = new Map();
function clipMat(mat) {
  if (!CLIPPED.has(mat)) { const m = mat.clone(); m.clippingPlanes = [clipPlane]; m.clipShadows = true; if (!m.transparent) m.side = T.DoubleSide; CLIPPED.set(mat, m); }
  return CLIPPED.get(mat);
}
// 選取設備時的兩種變化：被選到的發亮、其他的壓暗
const VARIANT = new Map();
function variant(mat, kind) {
  const key = mat.uuid + kind;
  if (!VARIANT.has(key)) {
    const m = mat.clone(); m.clippingPlanes = mat.clippingPlanes;
    if (kind === "hi") { m.emissive = col(0xff9d00); m.emissiveIntensity = .75; } else { m.color = m.color.clone().multiplyScalar(.5); m.emissiveIntensity = 0; m.envMapIntensity = .5; }
    VARIANT.set(key, m);
  }
  return VARIANT.get(key);
}

/* ---------- 設備原型：原點在底面中心，Y 向上；正面朝 +Z ---------- */
const C = {};
function makeColors() {
  Object.assign(C, {
    white: rgb(0xf3f5f8), body: rgb(0xe2e7ed), dark: rgb(0x3a4350), mid: rgb(0x8f9aab), steel: rgb(0xb7c0cb), black: rgb(0x1b212a),
    blue: rgb(0x2f7fe6), air: rgb(0x4a98ee), chw: rgb(0x16b39c), cw: rgb(0xf08a3c), green: rgb(0x3fd07a), frp: rgb(0xdde4db),
    red: rgb(0xd2141c), char: rgb(0x474d55), galv: rgb(0x74818f), solar: rgb(0x1d3a66), yellow: rgb(0xf2c744), pump: rgb(0x4f6488), screen: rgb(0x5cc0ff), pale: rgb(0xd3dae2)
  });
}
const P = {};
function makePrototypes() {
  // 共用零件：信號燈、晶圓盒載入埠、操作面板、腳座
  const beacon = (m, x, y, z) => { m.cyl(x, y + .3, z, .05, .6, C.mid, "y", 6); m.cyl(x, y + .72, z, .1, .12, C.green, "y", 8); m.cyl(x, y + .86, z, .1, .12, C.yellow, "y", 8); };
  const ports = (m, n, w, z) => { for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * w / n; m.box(x, 1.5, z + .02, .62, 1, .05, C.black); m.box(x, .9, z + .28, .6, .14, .5, C.mid); m.bev(x, 1.15, z + .28, .46, .36, .42, i % 2 ? C.blue : C.pale, .05); } };
  const panel = (m, x, y, z) => { m.box(x, y, z + .03, .5, .4, .06, C.black); m.box(x, y, z + .065, .4, .28, .01, C.screen); };
  const base = (m, w, d) => m.box(0, .14, 0, w, .28, d, C.dark);
  const seams = (m, w, h, z, n) => { for (let i = 1; i < n; i++) m.box(-w / 2 + w / n * i, .3 + h / 2, z, .05, h * .94, .03, C.mid); };
  const make = fn => { const m = new Mesher(); fn(m); return m.geometry(); };

  P.euv = make(m => {       // EUV：主機、光源模組、上方的真空與冷卻管線
    base(m, 12.2, 4.3); m.bev(-1.4, 2.2, 0, 8.8, 3.84, 4, C.white, .25); m.bev(4.55, 1.75, 0, 2.8, 2.94, 3.5, C.body, .2);
    m.box(-1.4, 2.5, 2.01, 7.4, 1.5, .05, C.black); for (let i = 0; i < 5; i++) m.box(-4.3 + i * 1.45, 2.5, 2.05, .05, 1.5, .04, C.steel);
    m.box(-1.4, 3.6, 0, 8.86, .16, 4.06, C.blue); m.box(-1.4, 1.35, 2.02, 8.8, .1, .05, C.blue);
    m.bev(-3.3, 4.5, -.5, 3.6, .8, 2.2, C.steel, .12); m.bev(.6, 4.4, .3, 2.4, .6, 2.6, C.pale, .1);
    for (const z of [-1.5, -1, 1.2]) m.cyl(1, 4.35, z, .16, 7, C.mid, "x", 8);
    m.cyl(4.55, 3.7, 0, .55, .9, C.steel, "y", 12); m.box(4.55, 1.8, 1.77, 1.8, 1.6, .04, C.dark); panel(m, -5, 1.9, 2.02); ports(m, 2, 2.2, 2); beacon(m, -5.4, 4.1, 1.6);
  });
  P.duv = make(m => {       // DUV：主機加上側邊的雷射櫃
    base(m, 8, 3.2); m.bev(-.9, 1.7, 0, 5.8, 2.84, 3, C.white, .18); m.bev(3, 1.2, 0, 1.8, 1.84, 2.6, C.pale, .12);
    m.box(-.9, 1.9, 1.51, 4.4, 1.1, .05, C.black); m.box(-.9, 2.75, 0, 5.86, .14, 3.06, C.yellow); m.bev(-1.6, 3.35, -.3, 2.6, .5, 1.6, C.steel, .08); m.cyl(1.4, 3.3, -.4, .2, 3.4, C.mid, "x", 8);
    ports(m, 2, 1.8, 1.5); panel(m, -3.2, 1.8, 1.5); beacon(m, -3.5, 3.1, 1.2);
  });
  P.track = make(m => {     // 塗佈顯影：一排模組，上下疊放
    base(m, 6, 2.6); m.bev(0, 1.45, 0, 5.8, 2.34, 2.4, C.body, .12); seams(m, 5.8, 2.2, 1.21, 6);
    for (let i = 0; i < 6; i++) for (const y of [1, 1.9]) m.box(-2.42 + i * .967, y, 1.215, .7, .6, .04, i === 0 ? C.black : C.dark);
    m.box(0, 2.45, 0, 5.86, .12, 2.46, C.yellow); for (let i = 0; i < 3; i++) m.cyl(-1.8 + i * 1.8, 3, -.5, .2, .8, C.steel, "y", 10); ports(m, 3, 2.6, 1.2); beacon(m, 2.6, 2.62, 1);
  });
  const cluster = (m, chambers, accent) => {     // 叢集式機台：前方傳送模組，後方傳送腔周圍接反應腔
    m.box(0, .1, 0, 4.6, .2, 3.3, C.dark); m.bev(0, 1.35, 1.15, 3.6, 2.3, .95, C.white, .1); m.box(0, 2.3, 1.15, 3.66, .12, 1.01, accent);
    m.cyl(0, 1, -.35, .95, 1.2, C.steel, "y", 6); m.cyl(0, 1.66, -.35, .8, .14, C.dark, "y", 6);
    chambers.forEach(([x, z, s]) => { m.bev(x, 1.05, z, s, 1.5, s, C.body, .1); m.cyl(x, 2.05, z, s * .34, .5, C.steel, "y", 12); m.cyl(x, 2.35, z, s * .22, .16, accent, "y", 10); });
    m.bev(1.95, 1.3, -1.2, .6, 2.2, .8, C.pale, .06); panel(m, 1.3, 1.75, 1.62); ports(m, 3, 2.5, 1.62); beacon(m, -1.6, 2.5, 1.3);
  };
  P.etch = make(m => cluster(m, [[-1.5, -.35, 1.1], [1.1, -.55, 1.05], [-.65, -1.15, .95], [.45, -1.2, .95]], C.blue));
  P.film = make(m => { cluster(m, [[-1.6, -.2, 1.25], [1.45, -.2, 1.25], [0, -1.15, 1.2]], C.chw); m.cyl(0, 2.7, -1.15, .12, .7, C.mid, "y", 8); m.cyl(-1.6, 2.8, -.2, .1, .7, C.mid, "y", 8); });
  P.epi = make(m => { cluster(m, [[-1.55, -.3, 1.2], [1.3, -.45, 1.15], [-.1, -1.2, 1.1]], C.cw); for (const [x, z] of [[-1.55, -.3], [1.3, -.45]]) m.cyl(x, 2.8, z, .14, .8, C.mid, "y", 8); });      // 磊晶：奈米片製程成長矽與矽鍺疊層
  P.diff = make(m => {      // 擴散爐管：高櫃，上方有加熱與排氣
    base(m, 3, 5.5); m.bev(0, 1.9, 0, 2.9, 3.24, 5.3, C.white, .14); m.bev(0, 3.85, -1.2, 2.3, .7, 2.6, C.steel, .1);
    m.cyl(-.6, 4.4, -1.4, .2, .6, C.mid, "y", 8); m.cyl(.6, 4.4, -1.4, .2, .6, C.mid, "y", 8);
    for (const z of [-1.7, 0, 1.7]) { m.box(1.46, 1.9, z, .04, 2.6, 1.4, C.pale); m.box(1.49, 2.2, z + .5, .04, .5, .08, C.dark); m.box(-1.46, 1.9, z, .04, 2.6, 1.4, C.pale); }
    m.box(0, 3.3, 0, 2.96, .12, 5.36, C.cw); m.box(0, 1.9, 2.66, 2, 2, .04, C.black); ports(m, 2, 1.8, 2.66); beacon(m, 1.2, 3.55, 2.2);
  });
  P.imp = make(m => {       // 離子植入：離子源、束線、靶室
    base(m, 7, 4); m.bev(-2.3, 1.45, -.2, 2.2, 2.34, 3.2, C.pale, .14); m.bev(2, 1.5, 0, 2.8, 2.44, 3.8, C.white, .14); m.bev(-.2, 1.2, -.6, 2.2, 1.4, 1.6, C.steel, .16);
    m.cyl(-.2, 2.1, -.6, .45, .7, C.mid, "y", 14); m.box(2, 2.45, 0, 2.86, .12, 3.86, C.blue); m.box(2, 1.6, 1.91, 1.8, 1, .04, C.black); ports(m, 2, 1.8, 1.91); panel(m, -2.3, 1.7, 1.4); beacon(m, 3.1, 2.7, 1.6);
  });
  P.cmp = make(m => {       // 化學機械研磨：大面窗，可以看到內部的研磨盤
    base(m, 5, 3.6); m.bev(0, 1.35, 0, 4.9, 2.14, 3.5, C.body, .14); m.box(-.5, 1.65, 1.76, 3.2, 1.1, .04, C.black); m.box(-2.46, 1.65, 0, .04, 1.1, 2.4, C.black);
    for (const x of [-1.5, 0, 1.2]) { m.cyl(x, 2.5, -.5, .42, .2, C.steel, "y", 14); m.cyl(x, 2.72, -.5, .16, .3, C.dark, "y", 8); } m.box(0, 2.28, 0, 4.96, .1, 3.56, C.chw); ports(m, 2, 1.8, 1.76); beacon(m, 2.1, 2.44, 1.3);
  });
  P.wet = make(m => {       // 濕式清洗：長型機台，上方一排排氣管
    base(m, 8, 3); m.bev(0, 1.4, 0, 7.9, 2.24, 2.9, C.white, .12); for (let i = 0; i < 8; i++) { m.box(-3.4 + i * .97, 1.65, 1.46, .74, .9, .04, C.black); m.cyl(-3.4 + i * .97, 2.75, -.6, .14, .5, C.steel, "y", 8); }
    m.cyl(0, 3.1, -.6, .24, 7.4, C.steel, "x", 10); m.box(0, 2.3, 0, 7.96, .12, 2.96, C.air); ports(m, 3, 2.6, 1.46); beacon(m, 3.6, 2.54, 1.1);
  });
  P.met = make(m => {       // 量測：較小的機身，前方有操作台
    base(m, 3, 2.6); m.bev(-.2, 1.25, -.2, 2.5, 1.94, 2.1, C.white, .12); m.box(-.2, 1.5, .86, 1.7, .8, .04, C.black); m.box(-.2, 2.08, -.2, 2.56, .1, 2.16, C.mid); m.bev(1.2, .7, .7, .6, .9, .8, C.pale, .05); panel(m, 1.2, 1.45, .7); ports(m, 1, .8, .86); beacon(m, -1.2, 2.2, -.9);
  });
  P.ffu = new T.BoxGeometry(1.14, .3, 1.14).translate(0, .15, 0);
  P.pump = make(m => { m.bev(0, .52, 0, .6, 1, .95, C.pump, .06); m.box(0, .06, 0, .66, .12, 1, C.dark); m.cyl(0, 1.12, -.1, .15, .3, C.steel, "y", 10); m.box(0, .75, .485, .36, .2, .02, C.screen); m.box(0, .35, .485, .4, .3, .02, C.black); });
  P.abate = make(m => {
    m.box(0, .06, 0, 1.35, .12, 1.35, C.dark); m.bev(0, 1.2, 0, 1.25, 2.2, 1.25, C.white, .08); m.box(0, 1.5, .635, .8, .9, .03, C.black); m.box(0, .65, .635, .9, .4, .03, C.pale);
    m.cyl(.3, 3, -.3, .14, 1.5, C.steel, "y", 10); m.cyl(-.3, 2.6, .2, .1, .7, C.mid, "y", 8); m.box(0, 2.16, 0, 1.29, .1, 1.29, C.yellow);
  });
  P.hx = make(m => {        // 板式熱交換器
    m.box(-1.5, 1.15, 0, .16, 2.3, 1.1, C.blue); m.box(1.5, 1.15, 0, .16, 2.3, 1.1, C.blue);
    for (let i = -8; i <= 8; i++) m.box(i * .155, 1.15, 0, .1, 2, .9, i % 2 ? C.steel : C.chw);
    for (const [y, z] of [[2.1, .42], [2.1, -.42], [.25, .42], [.25, -.42]]) m.cyl(0, y, z, .04, 3.2, C.dark, "x", 6);
    for (const [y, z] of [[1.8, .28], [1.8, -.28], [.5, .28], [.5, -.28]]) { m.cyl(-1.8, y, z, .14, .5, C.steel, "x", 10); m.cyl(-2.02, y, z, .2, .06, C.mid, "x", 10); }
    m.box(0, .05, 0, 3.6, .1, 1.3, C.dark);
  });
  P.mau = make(m => {       // 外氣空調箱：長軸沿 Z，進氣端在 +Z
    const L = 14, W = 4.4, H = 4.4;
    m.box(0, .25, 0, W + .3, .5, L + .3, C.dark); m.bev(0, .5 + H / 2, 0, W, H, L, C.white, .18);
    for (const z of [-4.6, -2.2, .2, 2.6, 5]) m.box(0, .5 + H / 2, z, W + .05, H - .1, .1, C.mid);                              // 各段的接縫：過濾、冷卻、除濕、再熱、風機
    for (const s of [-1, 1]) for (const z of [-5.7, -3.4, -1, 1.4, 3.8]) { m.box(s * (W / 2 + .03), 2.5, z, .05, 2.9, 1.5, C.pale); m.box(s * (W / 2 + .06), 2.5, z + .6, .05, .4, .08, C.dark); }
    for (let i = 0; i < 9; i++) m.box(0, 1 + i * .46, L / 2 + .06, W * .9, .24, .12, C.dark); m.bev(0, .5 + H + .2, L / 2 + .5, W + .2, .16, 1.4, C.steel, .04);   // 進氣百葉與雨遮
    m.box(0, .5 + H + .04, 0, W - .5, .1, L - .6, C.air);
    for (const z of [-.2, .6]) { m.cyl(-W / 2 - .35, 1.8, z, .2, 3, C.chw, "y", 10); m.cyl(-W / 2 - .2, 3.1, z, .2, .5, C.chw, "x", 10); }          // 冰水接管
    m.cyl(0, .5 + H + .5, -L / 2 + 2, 1.1, .8, C.steel, "y", 14); m.box(0, .5, -L / 2 - .6, 2.6, 2.2, 1.4, C.steel);
  });
  P.scrub = make(m => {     // 排氣洗滌塔與煙囪
    m.box(0, .15, 0, 4.2, .3, 4.2, C.mid); m.cyl(0, 3.9, 0, 1.75, 7.2, C.frp, "y", 20); m.cyl(0, 8.1, 0, 1.75, 1.2, C.frp, "y", 20, .7);
    for (const y of [1.2, 3.2, 5.2, 7.2]) m.cyl(0, y, 0, 1.82, .14, C.steel, "y", 20);
    m.cyl(1.9, 9.1, 0, .6, 3.2, C.steel, "x", 12); m.cyl(3.4, 8.4, 0, .75, 16.4, C.steel, "y", 14); m.cyl(3.4, 16.4, 0, .85, .5, C.dark, "y", 14); m.cyl(3.4, 10.5, 0, .82, .2, C.mid, "y", 14);
    m.bev(-2.4, .9, .4, 1.2, 1.3, 1.2, C.blue, .08); m.cyl(-2, 2.6, -.9, .12, 4.6, C.mid, "y", 8); m.box(0, 5.4, 1.9, 1.3, .1, .8, C.mid);
  });
  P.chiller = make(m => {   // 離心式冰水主機：兩個臥式桶槽、壓縮機與馬達、控制盤
    m.box(-1, .2, 0, .5, .4, 5.4, C.dark); m.box(1, .2, 0, .5, .4, 5.4, C.dark);
    m.cyl(-.78, 1.2, 0, .84, 5.4, C.white, "z", 20); m.cyl(.82, 1.1, 0, .72, 5.4, C.white, "z", 20);
    for (const z of [-2.75, 2.75]) { m.cyl(-.78, 1.2, z, .92, .18, C.mid, "z", 20); m.cyl(.82, 1.1, z, .8, .18, C.mid, "z", 20); m.cyl(-.78, 1.2, z * 1.07, .8, .24, C.chw, "z", 20); m.cyl(.82, 1.1, z * 1.07, .68, .24, C.cw, "z", 20); }
    m.cyl(-.1, 2.6, -.7, .66, 1.2, C.steel, "z", 18); m.cyl(-.1, 2.6, .05, .46, .5, C.dark, "z", 14); m.cyl(-.1, 2.6, 1.15, .54, 1.7, C.blue, "z", 18);
    m.cyl(.45, 1.95, -.7, .26, 1.2, C.mid, "y", 10); m.cyl(-.7, 2.1, -1.4, .24, .9, C.mid, "y", 10); m.bev(1.55, 1.7, 1.7, .4, 1.7, 1.2, C.pale, .05); m.box(1.76, 2, 1.7, .03, .5, .7, C.screen);
  });
  P.bpump = make(m => {     // 臥式泵浦
    m.box(0, .12, 0, .9, .24, 2.3, C.dark); m.cyl(0, .64, .5, .36, 1.1, C.white, "z", 14); m.cyl(0, .64, 1.1, .3, .16, C.mid, "z", 14); m.cyl(0, .64, -.18, .16, .4, C.dark, "z", 8);
    m.cyl(0, .64, -.6, .48, .46, C.white, "z", 14); m.cyl(0, 1.25, -.6, .17, .9, C.steel, "y", 10); m.cyl(0, .64, -1.05, .17, .5, C.steel, "z", 10); m.cyl(0, 1.7, -.6, .24, .08, C.mid, "y", 10);
  });
  P.tower = make(m => {     // 冷卻水塔單格：9 × 9 m，頂部風扇筒與葉片
    const W = 9, H = 7;
    for (const x of [-4, 0, 4]) for (const z of [-4, 0, 4]) m.box(x, 1, z, .4, 2, .4, C.mid);
    m.box(0, 2.3, 0, W, .6, W, C.dark); m.bev(0, 2.6 + H / 2, 0, W - .2, H, W - .2, C.white, .2);
    for (const s of [-1, 1]) { for (let i = 0; i < 8; i++) m.box(0, 3.1 + i * .62, s * (W / 2 - .04), W - 1, .3, .16, C.steel); for (const x of [-2.9, 0, 2.9]) m.box(x, 5.3, s * (W / 2 + .02), .14, 5.2, .1, C.mid); }
    m.box(0, 2.6 + H - .7, 0, W - .1, .26, W - .1, C.cw); m.cyl(0, 2.6 + H + 1, 0, 3.4, 2, C.pale, "y", 24, 3.1); m.cyl(0, 2.6 + H + 2.02, 0, 3.0, .06, C.black, "y", 24);
    for (let i = 0; i < 3; i++) { const a = i * Math.PI / 3; m.box(0, 2.6 + H + 2.1, 0, .01, .01, .01, C.mid); const c = Math.cos(a), s = Math.sin(a), q = (u, v) => [u * c - v * s, 2.6 + H + 2.14, u * s + v * c]; m.quad(q(-2.8, .34), q(2.8, .34), q(2.8, -.34), q(-2.8, -.34), C.steel, UP); }
    m.cyl(0, 2.6 + H + 2.2, 0, .5, .26, C.dark, "y", 10); m.cyl(W / 2 - .7, 4.8, W / 2 + .3, .28, 5.2, C.cw, "y", 10);
  });
  P.column = new T.BoxGeometry(.9, 1, .9).translate(0, .5, 0);
  P.cube = new T.BoxGeometry(1, 1, 1).translate(0, .5, 0);
  P.person = make(m => { m.cyl(0, .8, 0, .22, 1.3, C.white, "y", 8, .16); m.cyl(0, 1.62, 0, .13, .26, C.white, "y", 8); });
  P.oht = make(m => { m.bev(0, 0, 0, .9, .5, .6, C.white, .06); m.box(0, .35, 0, .5, .3, .3, C.dark); m.box(0, -.4, 0, .42, .36, .42, C.blue); });
  P.car = make(m => { m.bev(0, .7, 0, 4.4, .8, 1.8, C.white, .2); m.bev(-.2, 1.3, 0, 2.3, .6, 1.55, C.black, .18); });
  const makeTree = fine => {   // 樹：細樹幹加兩團樹冠，下暗上亮，看起來有厚度；周邊的樹數量多，用面數少的版本
    const m = new Mesher(), trunk = rgb(0x7a6650); if (fine) m.cyl(0, 1.3, 0, .26, 2.6, trunk, "y", 5); else for (let i = 0; i < 3; i++) { const a = i * 2.094, b = a + 2.094; m.quad([Math.cos(a) * .3, 0, Math.sin(a) * .3], [Math.cos(a) * .3, 3, Math.sin(a) * .3], [Math.cos(b) * .3, 3, Math.sin(b) * .3], [Math.cos(b) * .3, 0, Math.sin(b) * .3], trunk); }
    const blob = (cx, cy, cz, r, sy, det) => { const g = new T.IcosahedronGeometry(1, det), p = g.attributes.position, q = [], k = rng(Math.round(r * 100)); const jit = new Map();
      for (let i = 0; i < p.count; i++) { const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(2)).join(); if (!jit.has(key)) jit.set(key, .86 + k() * .26); const s = jit.get(key) * r; q.push([cx + p.getX(i) * s, cy + p.getY(i) * s * sy, cz + p.getZ(i) * s]); }
      for (let i = 0; i < q.length; i += 3) for (const v of [q[i], q[i + 1], q[i + 2]]) { const b = .52 + .48 * clamp((v[1] - cy) / (r * sy) * .5 + .5, 0, 1), nx = (v[0] - cx) / r, ny = (v[1] - cy) / (r * sy), nz = (v[2] - cz) / r, l = Math.hypot(nx, ny, nz) || 1; m.p.push(...v); m.n.push(nx / l, ny / l, nz / l); m.c.push(b, b, b); } };
    blob(0, 5, 0, fine ? 2.7 : 3, .95, fine ? 1 : 0); blob(.9, 6.6, .5, fine ? 1.7 : 2, .9, 0);
    return m.geometry();
  };
  P.tanker = make(m => {    // 槽車：全長約 12 m、全高 3.8 m，用來對照管橋的淨高
    m.bev(4.7, 1.95, 0, 2.3, 2.5, 2.4, C.white, .25); m.box(5.87, 2.35, 0, .06, .95, 2.1, C.black); m.box(5.9, 1.05, 0, .1, .35, 2.2, C.mid); m.box(-.3, .95, 0, 11.4, .28, 1.1, C.dark);
    m.cyl(-1.3, 2.28, 0, 1.17, 8.6, C.steel, "x", 22); m.cyl(-5.75, 2.28, 0, .75, .3, C.steel, "x", 22, 1.17); m.cyl(3.15, 2.28, 0, 1.17, .3, C.steel, "x", 22, .75);
    for (const x of [-4.4, -1.3, 1.8]) m.cyl(x, 2.28, 0, 1.2, .12, C.mid, "x", 22); m.box(-1.3, 3.5, 0, 7.4, .08, .8, C.mid); for (const x of [-3.6, -1.3, 1]) m.cyl(x, 3.64, 0, .3, .32, C.mid, "y", 12); m.box(-1.3, 2.28, 0, 8.4, .3, 2.37, C.air);
    for (const x of [-4.9, -3.6, 1.9, 4.6]) for (const z of [-1, 1]) m.cyl(x, .52, z, .52, .34, C.black, "z", 16);
  });
  P.truck = make(m => {     // 貨車：車頭朝 +X
    m.bev(4, 1.75, 0, 1.9, 2.3, 2.3, C.white, .25); m.box(4.97, 2.1, 0, .06, .85, 2, C.black); m.bev(-.9, 2.35, 0, 7.6, 2.8, 2.5, C.pale, .08); m.box(-.2, .85, 0, 9.4, .25, 1.1, C.dark); for (const x of [-3.4, -2.2, 3.8]) for (const z of [-1, 1]) m.cyl(x, .5, z, .5, .32, C.black, "z", 14);
  });
  P.tree = makeTree(true); P.treeLite = makeTree(false);
  P.pier = new T.BoxGeometry(2.2, 1, 2.2).translate(0, .5, 0);
}

// 依一串矩陣建立實例化網格
function instanced(geom, mat, mats, opts = {}) {
  const im = new T.InstancedMesh(geom, mat, Math.max(1, mats.length));
  im.count = mats.length;
  mats.forEach((mx, i) => im.setMatrixAt(i, mx));
  // 一律給顏色：同一個材質若有的實例有顏色、有的沒有，three.js 會共用同一支著色程式，沒給顏色的會變成黑色
  const white = new T.Color(1, 1, 1); for (let i = 0; i < im.instanceMatrix.count; i++) im.setColorAt(i, (opts.colors && opts.colors[i]) || white);
  im.castShadow = opts.cast !== false; im.receiveShadow = opts.receive !== false;
  im.instanceMatrix.needsUpdate = true; im.frustumCulled = false;
  return im;
}
const mat4 = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), ry), new T.Vector3(sx, sy, sz));
const GREENS = [0x7fae5c, 0x6da14f, 0x8fb86a, 0x5c9046, 0x78a85a];

/* ============================================================
 * 周邊環境（只建立一次）：道路、軌道、水系、綠地、半屏山與公共建設
 * ============================================================ */
function buildEnvironment() {
  envGroup = new T.Group(); scene.add(envGroup);
  const r = rng(20261212), still = m => { m.receiveShadow = true; m.matrixAutoUpdate = false; envGroup.add(m); return m; };

  const ground = new T.Mesh(scaleUV(new T.PlaneGeometry(18000, 18000), 18000, 18000), M.ground);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -.3; ground.updateMatrix(); still(ground);

  // 土地使用：只用淡淡的色塊區分，不是主角
  const land = new Mesher(), L = osm.land, rings = k => (L[k] || []).map(ringOf);
  const tint = [["res", -.16, 0xb4b79c], ["ind", -.14, 0xb3b7ad], ["mil", -.13, 0x9fac84], ["con", -.12, 0xbfae8b], ["farm", -.11, 0xa5b269], ["green", -.1, 0x86ad62], ["wood", -.09, 0x6f9a52], ["sport", -.07, 0x93b472], ["pitch", -.04, 0x73ab5c]];
  for (const [k, y, c] of tint) flatPolys(land, rings(k), y, rgb(c));
  still(land.mesh(M.vc, false));

  const water = new Mesher(), bank = new Mesher();
  flatPolys(water, (osm.water || []).map(ringOf), .02, rgb(0x5f9fc4));
  for (const s of osm.streams || []) { ribbon(bank, lineOf(s, 1), s[0] / 10 + 7, -.02, rgb(0x9db27f)); ribbon(water, lineOf(s, 1), s[0] / 10, .03, rgb(0x5f9fc4)); }
  still(bank.mesh(M.vc, false)); still(water.mesh(M.water, false));

  // 道路：淺色路緣在下、柏油在上；等級越高越寬也疊得越高
  const roads = new Mesher(), spec = { re: [6, .06, 0x8d9293, 8], te: [10, .12, 0x737980, 14], se: [14, .18, 0x636970, 19], pr: [19, .24, 0x585e66, 25], mw: [28, .3, 0x4f555d, 34] };
  const plots = Object.values(osm.fabs).map(ringOf);
  for (const k of ["re", "te", "se", "pr", "mw"]) for (const flat of osm.roads[k] || []) { const ln = lineOf(flat); ribbon(roads, ln, spec[k][3], spec[k][1] - .05, rgb(0xd6d8d3)); }
  for (const k of ["re", "te", "se", "pr", "mw"]) for (const flat of osm.roads[k] || []) {
    const ln = lineOf(flat); ribbon(roads, ln, spec[k][0], spec[k][1], rgb(spec[k][2]));
    if (k === "se" || k === "pr") dashes(roads, ln, .5, 8, 10, spec[k][1] + .04, rgb(0xf2f2ea));
    if (k === "mw") { dashes(roads, ln, .5, 8, 10, spec[k][1] + .04, rgb(0xf2f2ea)); }
  }
  for (const flat of osm.rail || []) { const ln = lineOf(flat); ribbon(roads, ln, 6, .34, rgb(0xb0a795)); ribbon(roads, ln, .5, .42, rgb(0x5a544c)); }
  still(roads.mesh(M.vc, false));

  // 捷運紅線：高架段畫成橋面、護欄與橋墩
  const via = new Mesher(), piers = [], lines = [];
  for (const s of osm.subway || []) {
    const flag = s[0], ln = lineOf(s, 1); if (flag < 0) continue;
    lines.push(ln); const y = flag > 0 ? 9 : .5;
    ribbon(via, ln, 9.6, y, rgb(0xdfe2e4)); ribbon(via, ln, 6.6, y + .1, rgb(0x9aa0a6)); for (const o of [-1.9, 1.9]) ribbon(via, ln.map((p, i) => { const a = ln[Math.max(0, i - 1)], b = ln[Math.min(ln.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - (b[1] - a[1]) / l * o, p[1] + (b[0] - a[0]) / l * o]; }), .5, y + .2, rgb(0x55595e));
    if (flag > 0) {
      ribbon(via, ln, 8, y - 1.6, rgb(0xb4b8bc));
      for (let i = 0; i < ln.length - 1; i++) { const a = ln[i], b = ln[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * 4.8, ny = (b[0] - a[0]) / l * 4.8; for (const s2 of [-1, 1]) via.quad([a[0] + nx * s2, y - 1.6, -(a[1] + ny * s2)], [b[0] + nx * s2, y - 1.6, -(b[1] + ny * s2)], [b[0] + nx * s2, y + .9, -(b[1] + ny * s2)], [a[0] + nx * s2, y + .9, -(a[1] + ny * s2)], rgb(0xe6e8ea)); }
      let acc = 0;
      for (let i = 0; i < ln.length - 1; i++) {
        const a = ln[i], b = ln[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let d = (35 - acc) % 35; d < l; d += 35) piers.push(mat4(a[0] + (b[0] - a[0]) * d / l, 0, -(a[1] + (b[1] - a[1]) * d / l), 0, 1, y - 1.6, 1));
        acc = (acc + l) % 35;
      }
    }
  }
  const viaMesh = still(via.mesh(M.vc, true));
  if (piers.length) envGroup.add(instanced(P.pier, new T.MeshStandardMaterial({ color: col(0xd2d5d8), roughness: .9 }), piers));
  // 高架車站：沿軌道方向的月台與弧形屋頂
  for (const st of osm.stations || []) {
    let best = 1e9, ang = 0; const src = st[3] === "subway" ? lines : (osm.rail || []).map(f => lineOf(f));
    for (const ln of src) for (let i = 0; i < ln.length - 1; i++) { const a = ln[i], b = ln[i + 1], d = Math.hypot((a[0] + b[0]) / 2 - st[1], (a[1] + b[1]) / 2 - st[2]); if (d < best) { best = d; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); } }
    const m = new Mesher(), up = st[3] === "subway" ? 9 : 1, n = 10;
    m.bev(0, up / 2, 0, 96, up, 20, rgb(0xdde1e5), .3); m.box(0, up + 1.2, 10, 96, 1.6, .5, rgb(0xb9c4cf)); m.box(0, up + 1.2, -10, 96, 1.6, .5, rgb(0xb9c4cf));
    for (let i = 0; i < n; i++) { const a0 = Math.PI * i / n, a1 = Math.PI * (i + 1) / n, q = (a, x) => [x, up + 4.5 + Math.sin(a) * 4, Math.cos(a) * 12.5]; m.quad(q(a0, -52), q(a0, 52), q(a1, 52), q(a1, -52), rgb(0xf4f6f8)); }
    for (let x = -44; x <= 44; x += 11) for (const z of [-11.5, 11.5]) m.box(x, up + 2.6, z, .5, 5.2, .5, rgb(0xc3c9cf));
    const mesh = m.mesh(M.vcMetal); mesh.position.set(st[1], 0, -st[2]); mesh.rotation.y = ang; envGroup.add(mesh);
  }

  buildHsr();

  // 公共建設：學校、醫院、機關、消防與警察、運動場館、機廠、變電所
  const items = [], roofs = new Mesher(), tones = [0xffffff, 0xf7f1e6, 0xf1f4f6, 0xf6ebe0].map(rgb), bboxes = [];
  osm.buildings.forEach((b, i) => {
    const ring = ringOf(b.slice(2)); if (ring.length < 3) return;
    const bb = bounds(ring); bboxes.push(bb);
    if (b[1] === 2) {                                          // 國家體育場：馬蹄形看台，外高內低的白色屋頂
      const cx = (bb[0] + bb[1]) / 2, cy = (bb[2] + bb[3]) / 2, ry = (x, y) => 20 + 15 * clamp((Math.hypot(x - cx, y - cy) - 85) / 75, 0, 1);
      for (let k = 0; k < ring.length; k++) { const a = ring[k], c = ring[(k + 1) % ring.length]; roofs.quad([a[0], 3, -a[1]], [c[0], 3, -c[1]], [c[0], ry(...c), -c[1]], [a[0], ry(...a), -a[1]], rgb(0xdfe4e8)); }
      for (const [a, c, d] of triangulate(ring)) roofs.tri([ring[a][0], ry(...ring[a]), -ring[a][1]], [ring[c][0], ry(...ring[c]), -ring[c][1]], [ring[d][0], ry(...ring[d]), -ring[d][1]], rgb(0xfafcfd));
      return;
    }
    const h = b[0] / 10; items.push({ ring, h, tone: tones[i % tones.length] });
    for (const [a, c, d] of triangulate(ring)) roofs.tri([ring[a][0], h, -ring[a][1]], [ring[c][0], h, -ring[c][1]], [ring[d][0], h, -ring[d][1]], rgb(b[1] ? 0xcfd6dc : 0xdcd9d1), UP);
  });
  const bm = new T.Mesh(wallGeometry(items), M.win); bm.castShadow = true; still(bm); still(roofs.mesh(M.vc));

  // 道路的空間索引，種樹時用來避開路面
  const cell = 40, hash = new Map(), key = (i, j) => i + "," + j;
  for (const k in osm.roads) for (const flat of osm.roads[k]) {
    const ln = lineOf(flat);
    for (let i = 0; i < ln.length - 1; i++) {
      const a = ln[i], b = ln[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(l / 20));
      for (let s = 0; s <= n; s++) { const kk = key(Math.floor(lerp(a[0], b[0], s / n) / cell), Math.floor(lerp(a[1], b[1], s / n) / cell)); if (!hash.has(kk)) hash.set(kk, []); hash.get(kk).push([a, b, spec[k][0]]); }
    }
  }
  const roadGap = (x, y) => {
    let bd = 1e9; const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const [a, b, w] of hash.get(key(i, j)) || []) {
      const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      bd = Math.min(bd, Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t)) - w / 2);
    }
    return bd;
  };
  const blocked = (x, y) => bboxes.some(b => x > b[0] - 4 && x < b[1] + 4 && y > b[2] - 4 && y < b[3] + 4) || plots.some(q => { const b = bounds(q); return x > b[0] - 70 && x < b[1] + 70 && y > b[2] - 70 && y < b[3] + 70; });

  // 半屏山
  if (RIDGE.length) {
    const b = bounds(RIDGE), bx0 = b[0] - 520, bx1 = b[1] + 520, by0 = b[2] - 520, by1 = b[3] + 520, step = 13;
    const nx = Math.ceil((bx1 - bx0) / step), ny = Math.ceil((by1 - by0) / step);
    const geo = new T.PlaneGeometry(bx1 - bx0, by1 - by0, nx, ny); geo.rotateX(-Math.PI / 2); geo.translate((bx0 + bx1) / 2, 0, -(by0 + by1) / 2);
    const pos = geo.attributes.position, colors = new Float32Array(pos.count * 3), lo = col(0x7ea45c), hi = col(0x4f7c3e), rock = col(0xa89d80), foot = col(0x8f9f74), c = new T.Color();
    for (let i = 0; i < pos.count; i++) pos.setY(i, hillHeight(pos.getX(i), -pos.getZ(i)) || -3);
    geo.computeVertexNormals(); const nrm = geo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i), slope = 1 - nrm.getY(i);
      c.copy(foot).lerp(lo, clamp((h - 2) / 26, 0, 1)).lerp(hi, clamp(h / 130, 0, 1)).lerp(rock, clamp((slope - .2) * 2.2, 0, .6)).multiplyScalar(.93 + hillNoise(i * 7 % 1600, i * 13 % 1600) * .14);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute("color", new T.BufferAttribute(colors, 3));
    { const ix = geo.index.array, keep = []; for (let i = 0; i < ix.length; i += 3) if (pos.getY(ix[i]) > -3 || pos.getY(ix[i + 1]) > -3 || pos.getY(ix[i + 2]) > -3) keep.push(ix[i], ix[i + 1], ix[i + 2]); geo.setIndex(keep); }      // 只留山體，外圍的平面不畫
    const hill = new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 })); hill.castShadow = true; still(hill);
  }

  // 樹：山上、公園、樹林與主要道路兩側
  const trees = [], cols = [], greens = GREENS.map(col);
  const addTree = (x, y, s) => { trees.push(mat4(x, hillHeight(x, y) - .3, -y, r() * 6.28, s, s * (.85 + r() * .4), s)); cols.push(greens[Math.floor(r() * greens.length)]); };
  if (RIDGE.length) for (let i = 0; i < 9000 && trees.length < 3600; i++) {
    const seg = Math.floor(r() * (RIDGE.length - 1)), t = r(), a = RIDGE[seg], b = RIDGE[seg + 1], x = lerp(a[0], b[0], t) + (r() - .5) * 760, y = lerp(a[1], b[1], t) + (r() - .5) * 760;
    if (hillHeight(x, y) > 5 && hillNoise(((x * 2) % 1600 + 1600) % 1600, ((y * 2) % 1600 + 1600) % 1600) > .4) addTree(x, y, .95 + r() * 1);
  }
  for (const k of ["green", "wood"]) for (const flat of L[k] || []) {
    const ring = ringOf(flat), n = Math.min(70, Math.floor(Math.abs(ringArea(ring)) / 800)), b = bounds(ring); let made = 0;
    for (let i = 0; i < n * 3 && made < n && trees.length < 5000; i++) { const x = lerp(b[0], b[1], r()), y = lerp(b[2], b[3], r()); if (inRing(x, y, ring) && roadGap(x, y) > 4 && !blocked(x, y)) { addTree(x, y, .9 + r() * .8); made++; } }
  }
  for (const k of ["se", "pr", "te"]) for (const flat of osm.roads[k] || []) {
    const ln = lineOf(flat), off = spec[k][3] / 2 + 3.5;
    for (let i = 0; i < ln.length - 1; i++) {
      const a = ln[i], b = ln[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 10) continue;
      for (let d = 8; d < l; d += k === "te" ? 34 : 26) for (const s of [-1, 1]) { if (trees.length > 6400) break; const x = lerp(a[0], b[0], d / l) - (b[1] - a[1]) / l * off * s, y = lerp(a[1], b[1], d / l) + (b[0] - a[0]) / l * off * s; if (Math.hypot(x, y) < 1900 && roadGap(x, y) > 2 && !blocked(x, y)) addTree(x, y, .7 + r() * .4); }
    }
  }
  envGroup.add(instanced(P.treeLite, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), trees, { colors: cols }));

  // 主要道路上的車
  const cars = [], carCols = [], paint = [0xffffff, 0xd9dde2, 0x4a5361, 0xb9402f, 0x3f6fa8, 0xe9e4d8].map(col);
  for (const k of ["mw", "pr", "se"]) for (const flat of osm.roads[k] || []) { const ln = lineOf(flat); for (let i = 0; i < ln.length - 1; i++) { const a = ln[i], b = ln[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]); for (let d = r() * 50; d < l; d += 30 + r() * 70) { if (cars.length > 700) break; const s = (r() < .5 ? -1 : 1) * spec[k][0] * .24; cars.push(mat4(lerp(a[0], b[0], d / l) - Math.sin(ang) * s, spec[k][1], -(lerp(a[1], b[1], d / l) + Math.cos(ang) * s), ang, 1.15, 1.15, 1.15)); carCols.push(paint[Math.floor(r() * paint.length)]); } } }
  envGroup.add(instanced(P.car, M.vcMetal, cars, { colors: carCols }));
}

/* ---------- 高鐵：地面段與高架段，高架上停一列車 ---------- */
let HSR = [];
function buildHsr() {
  HSR = (osm.hsr || []).map(s => ({ up: s[0] === 1, line: lineOf(s, 1) })); if (!HSR.length) return;
  const ends = HSR.filter(s => !s.up).flatMap(s => [s.line[0], s.line[s.line.length - 1]]), TOP = 12;
  // 高架段與地面段相接的那一端做成引道，其他地方維持固定高度
  const joints = HSR.filter(s => s.up).flatMap(s => [s.line[0], s.line[s.line.length - 1]]).filter(p => ends.some(e => Math.hypot(e[0] - p[0], e[1] - p[1]) < 4));
  const height = p => joints.reduce((h, j) => Math.min(h, .5 + (TOP - .5) * clamp(Math.hypot(p[0] - j[0], p[1] - j[1]) / 320, 0, 1)), TOP);
  const m = new Mesher(), piers = [], poles = [], white = rgb(0xeef0f1), bed = rgb(0xb9bdc0), dark = rgb(0x6a7077), steel = rgb(0x4d5258);
  for (const s of HSR) {
    const pts = along(s.line, 24).map(p => [p[0], p[1]]); pts.push(s.line[s.line.length - 1]);
    const y = s.up ? height : () => .5;
    ribbon(m, pts, 7.4, y, s.up ? white : bed); ribbon(m, pts, 3.4, p => y(p) + .08, dark); for (const o of [-.75, .75]) ribbon(m, pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - (b[1] - a[1]) / l * o, p[1] + (b[0] - a[0]) / l * o]; }), .3, p => y(p) + .2, steel);
    if (s.up) {
      ribbon(m, pts, 5.4, p => y(p) - 2, rgb(0xc3c7ca));
      for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * 3.7, ny = (b[0] - a[0]) / l * 3.7; for (const k of [-1, 1]) m.quad([a[0] + nx * k, y(a) - 1.5, -(a[1] + ny * k)], [b[0] + nx * k, y(b) - 1.5, -(b[1] + ny * k)], [b[0] + nx * k, y(b) + 1.1, -(b[1] + ny * k)], [a[0] + nx * k, y(a) + 1.1, -(a[1] + ny * k)], white); }
      for (const p of along(s.line, 35, 10)) if (height(p) > 3.4) piers.push(mat4(p[0], 0, -p[1], p[2], 1.25, height(p) - 1.6, 1.25));
    }
    for (const p of along(s.line, 50, 20)) poles.push(mat4(p[0] - Math.sin(p[2]) * 3.2, y(p), -(p[1] + Math.cos(p[2]) * 3.2), p[2], .28, 7, .28));      // 電車線桿
  }
  envGroup.add(m.mesh(M.vc)); if (piers.length) envGroup.add(instanced(P.pier, new T.MeshStandardMaterial({ color: col(0xd8dbdd), roughness: .9 }), piers));
  envGroup.add(instanced(P.cube, new T.MeshStandardMaterial({ color: col(0x8f969d), roughness: .6, metalness: .4 }), poles, { cast: false }));
  // 列車：白色車身、橘色帶、深色車窗，前後是流線車頭
  const car = new Mesher(); car.bev(0, 2.1, 0, 24.4, 3.1, 3.3, C.white, .5); car.box(0, 2.65, 0, 21, .75, 3.36, C.black); car.box(0, 1.55, 0, 24.45, .28, 3.36, C.cw); car.box(0, .4, 0, 22, .5, 2.6, C.dark);
  const nose = new Mesher(), sec = [[-12.2, .55, 3.65, 1.65], [3, .55, 3.65, 1.65], [8, .6, 2.7, 1.4], [12.2, .7, 1.35, .7]];
  for (let i = 0; i < sec.length - 1; i++) { const [xa, la, ha, wa] = sec[i], [xb, lb, hb, wb] = sec[i + 1], tone = i === 1 ? C.black : C.white; nose.quad([xa, ha, wa * .7], [xb, hb, wb * .7], [xb, hb, -wb * .7], [xa, ha, -wa * .7], tone); for (const k of [-1, 1]) { nose.quad([xa, la, k * wa], [xb, lb, k * wb], [xb, hb, k * wb * .7], [xa, ha, k * wa * .7], C.white); nose.quad([xa, 1.4, k * (wa + .03)], [xb, Math.min(1.1, hb), k * (wb + .03)], [xb, Math.min(1.3, hb), k * (wb + .03)], [xa, 1.7, k * (wa + .03)], C.cw); } } nose.quad([12.2, .7, .7], [12.2, .7, -.7], [12.2, 1.35, -.49], [12.2, 1.35, .49], C.white);
  const near = nearestOn(HSR.filter(s => s.up).map(s => s.line), [1150, -900]); if (!near) return;
  const spots = along(near.line, 25, 12); let at = spots.reduce((b, p, i) => (Math.hypot(p[0] - near.p[0], p[1] - near.p[1]) < Math.hypot(spots[b][0] - near.p[0], spots[b][1] - near.p[1]) ? i : b), 0); at = clamp(at, 6, spots.length - 7);
  const body = [], tips = []; for (let i = -6; i < 6; i++) { const p = spots[at + i]; if (!p) continue; const mx = mat4(p[0], height(p) + .15, -p[1], p[2] + (i === -6 ? Math.PI : 0)); (i === -6 || i === 5 ? tips : body).push(mx); }
  envGroup.add(instanced(car.geometry(), M.vcMetal, body)); envGroup.add(instanced(nose.geometry(), M.vcMetal, tips));
}
// 一組折線上離指定位置最近的點
function nearestOn(lines, q) {
  let best = null, bd = 1e9;
  for (const line of lines) for (let i = 0; i < line.length - 1; i++) { const a = line[i], b = line[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), p = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < bd) { bd = d; best = { p, line }; } }
  return best;
}

/* ---------- 重要地形與建設的標記：位置都取自圖資，路線類標在最靠近園區、又不互相擋住的那一段 ---------- */
const ICON = {
  hill: "M1 13 6 4l3 5 2-3 4 7Z", rail: "M4 2h8a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2l1.5 2H11l-1.200-1.500H6.200L5 14H3.500L5 12a2 2 0 0 1-2-2V3a1 1 0 0 1 1-1Zm.5 2v3h7V4Zm1 5a1 1 0 1 0 .01 0Zm5 0a1 1 0 1 0 .01 0Z",
  road: "M5.500 2h1.700L7 5h2L8.800 2h1.700L13 14H9.400L9.200 10H6.800L6.600 14H3Zm1.400 4.500L6.800 8.500h2.400L9.100 6.500Z", water: "M8 1.500c2.500 3.500 4 5.500 4 8a4 4 0 0 1-8 0c0-2.500 1.500-4.500 4-8Z", arena: "M8 3c4 0 7 2 7 5s-3 5-7 5-7-2-7-5 3-5 7-5Zm0 2.500C5.500 5.500 4 6.500 4 8s1.500 2.500 4 2.500S12 9.500 12 8 10.500 5.500 8 5.500Z"
};
function buildMarks() {
  const add = (name, sub, p, y, icon) => {
    const el = addLabel("", new T.Vector3(p[0], y, -p[1]), "mark"), svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.setAttribute("viewBox", "0 0 16 16"); path.setAttribute("d", ICON[icon]); path.setAttribute("fill-rule", "evenodd"); svg.append(path); el.append(svg, document.createTextNode(name)); if (sub) el.append(Object.assign(document.createElement("small"), { textContent: sub })); el.classList.add("m-" + icon);
  };
  if (RIDGE.length) { const t = RIDGE.reduce((a, b) => (b[2] > a[2] ? b : a)); add("半屏山", Math.round(t[2]) + " m", t, hillHeight(t[0], t[1]) + 14, "hill"); }
  const onLine = (name, sub, lines, q, y, icon) => { const n = nearestOn(lines.filter(l => l.length > 1), q); if (n) add(name, sub, n.p, y, icon); };
  onLine("台灣高鐵", "", HSR.filter(s => s.up).map(s => s.line), [1060, -930], 22, "rail");
  onLine("國道 1 號", "中山高速公路", (osm.roads.mw || []).map(f => lineOf(f)), [1300, -330], 8, "road");
  onLine("捷運紅線", "", (osm.subway || []).filter(s => s[0] > 0).map(s => lineOf(s, 1)), [-1150, 420], 18, "rail");
  onLine("台鐵縱貫線", "", (osm.rail || []).map(f => lineOf(f)), [760, 640], 8, "rail");
  onLine("後勁溪", "", (osm.streams || []).filter(s => s[0] >= 200).map(s => lineOf(s, 1)), [620, 900], 5, "water");
  const st = (osm.buildings || []).find(b => b[1] === 2); if (st) { const b = bounds(ringOf(st.slice(2))); add("高雄國家體育場", "", [(b[0] + b[1]) / 2, b[3] - 30], 40, "arena"); }
}

/* ---------- 基地：五期的位置與方位 ---------- */
// 每一期都換算成「廠房局部座標」：X 沿長邊、Z 沿短邊；side 是廠務棟在廠房的哪一側
function analyseSite() {
  const fabs = {};
  for (const name of Object.keys(osm.fabs).sort()) {
    const ring = ringOf(osm.fabs[name]), cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const e0 = [ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]], e1 = [ring[2][0] - ring[1][0], ring[2][1] - ring[1][1]];
    const f = fabs[name] = { name, ring, cx, cy, plotLen: Math.hypot(...e0), plotWid: Math.hypot(...e1), ang: Math.atan2(e0[1], e0[0]) };
    f.toLocal = p => { const dx = p[0] - cx, dy = p[1] - cy, c = Math.cos(f.ang), s = Math.sin(f.ang); return [dx * c + dy * s, dx * s - dy * c]; };
    f.toWorld = (lx, lz) => { const c = Math.cos(f.ang), s = Math.sin(f.ang); return [cx + lx * c + lz * s, cy + lx * s - lz * c]; };
    if (osm.cups && osm.cups[name]) {
      const b = bounds(ringOf(osm.cups[name]).map(f.toLocal)), w = b[1] - b[0], d = b[3] - b[2];
      f.cup = { x0: b[0], x1: b[1], z0: b[2], z1: b[3], side: w > d ? "z" : "x", len: Math.max(w, d), wid: Math.min(w, d) };
    }
  }
  const all = Object.values(fabs);
  SITE = { fabs, order: all.map(f => f.name), cx: all.reduce((s, f) => s + f.cx, 0) / all.length, cy: all.reduce((s, f) => s + f.cy, 0) / all.length, p1: fabs.P1 || all[0] };
}
// 廠房縮小時仍貼著廠務棟那一側，中間的管架距離才不會變
function fabOffset(f, dims) {
  const c = f.cup; if (!c) return [0, 0];
  return c.side === "z" ? [0, Math.max(0, (f.plotWid - dims.wid) / 2) * Math.sign(c.z0 + c.z1)] : [Math.max(0, (f.plotLen - dims.len) / 2) * Math.sign(c.x0 + c.x1), 0];
}
// 廠務棟兩層樓：1 樓泵與配電、2 樓冰水主機，冷卻水塔在屋頂；每層 14 m，總高 28 m（示意）
const CUB_FLOOR = 14;
// 廠務棟需要多長：以圖資的實際尺寸為底，冷卻水塔或冰水主機放不下時往空地那一側加長
function cubPlan(f, info) {
  const c = f.cup || { x0: -110, x1: -3, z0: 131, z1: 194, side: "z", len: 107, wid: 63 }, plot = c.side === "z" ? f.plotLen : f.plotWid;
  const side = info.towerSide, rows = clamp(Math.floor((c.wid - 3) / (side + 2.5)), 1, 6), cols = Math.ceil(info.towers / rows);      // 列與列之間留進風空間
  const len = clamp(Math.max(c.len, cols * (side + .8) + 4, Math.ceil((info.lowN + info.medN) / 2) * 5 + 6), c.len, plot);
  const lo = c.side === "z" ? c.x0 : c.z0, hi = c.side === "z" ? c.x1 : c.z1, grow = len - (hi - lo), a = lo + hi < 0 ? [lo, hi + grow] : [lo - grow, hi], mid = (a[0] + a[1]) / 2;
  return { len, wid: c.wid, rows, cell: side, side: c.side, x: c.side === "z" ? mid : (c.x0 + c.x1) / 2, z: c.side === "z" ? (c.z0 + c.z1) / 2 : mid, ry: c.side === "z" ? 0 : Math.PI / 2, H: CUB_FLOOR * 2 };
}
function towerMats(cp, n, standby, y) {
  // 模型以 9 m 見方為基準，依單格大小放大；排不下時再縮
  const want = cp.cell + .8, rows = Math.min(cp.rows, Math.max(1, Math.ceil(n * want / (cp.len - 4)))), cols = Math.ceil(n / rows), pitch = Math.min(want, (cp.len - 4) / cols), s = Math.min(cp.cell, pitch - .4) / 9, pz = Math.min(cp.cell + 5, (cp.wid - 3) / rows), out = [], colors = [];
  for (let i = 0; i < n; i++) { const row = i % rows, k = Math.floor(i / rows); out.push([-(cols - 1) * pitch / 2 + k * pitch, y, (row - (rows - 1) / 2) * pz, s]); colors.push(i >= n - standby ? new T.Color(.5, .53, .57) : new T.Color(1, 1, 1)); }
  return { list: out, colors };
}
function scrubMats(n, len, y) {
  const rows = Math.max(n > 24 ? 2 : 1, Math.ceil(n * 8.4 / (len - 40))), per = Math.ceil(n / rows), pitch = Math.min(11, (len - 40) / per), gap = Math.min(16, 150 / rows), out = [];
  for (let i = 0; i < n; i++) { const row = i % rows, k = Math.floor(i / rows); out.push([-(per - 1) * pitch / 2 + k * pitch, y, (row - (rows - 1) / 2) * gap, row % 2 ? Math.PI : 0]); }
  return out;
}

/* ---------- 廠房外觀 ----------
 * 深色基座、外挑的灰白直條板、進氣百葉、白色大挑簷；大門那一面的轉角是深灰石材塊，掛 logo 與紅色直條，旁邊是玻璃門廳。
 * 大門開在北側（−Z）：離既有道路近、辦公棟在同一側、東北風時在冷卻水塔的上風處；南側（+Z）留給廠務、化學槽車與貨物裝卸。
 * 回傳群組，原點在底面中心；m 是材質的轉換函式（P1 需要可以剖切的版本） */
// 各棟大門的位置：sz 是哪一面（−1 北、1 南），sx 是靠哪一端的轉角。P1、P2 避開中間的辦公棟；P3 正對辦公棟，中間只留中庭；P5 北側緊鄰 P4，只能開在南側
const DOORS = { P1: { sx: -1, sz: -1 }, P2: { sx: 1, sz: -1 }, P3: { sx: 1, sz: -1, court: true }, P4: { sx: -1, sz: -1 }, P5: { sx: 1, sz: 1 } };
function doorOf(f, cp, dims) { const d = DOORS[f.name] || DOORS.P1; return { ...d, lobby: dims.len > 150 && (d.sz < 0 || cp.side !== "z" || dims.len / 2 - 94 > cp.x + cp.len / 2) }; }
// 把一組以「+X、+Z 轉角」為準畫好的零件鏡射到指定的轉角；只鏡射一軸時三角形方向要反過來
function mirrored(mesher, sx, sz, mat) {
  const g = mesher.geometry(), p = g.attributes.position.array, q = g.attributes.normal.array;
  for (let i = 0; i < p.length; i += 3) { p[i] *= sx; p[i + 2] *= sz; q[i] *= sx; q[i + 2] *= sz; }
  if (sx * sz < 0) for (const a of [p, q]) for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const v = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = v; }
  const m = new T.Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m;
}
const BASE_H = 7;
// 一面牆：寬 w、從 y0 到 y1，中心在 (x, z)，朝向 ry
function wallPlane(w, y0, y1, mat, x, z, ry) { const q = new T.Mesh(scaleUV(new T.PlaneGeometry(w, y1 - y0), w, y1 - y0, y0), mat); q.position.set(x, (y0 + y1) / 2, z); q.rotation.y = ry; q.castShadow = q.receiveShadow = true; return q; }
function boxWalls(g, cx, cz, sx, sz, y0, y1, mat) { g.add(wallPlane(sx, y0, y1, mat, cx, cz + sz / 2, 0), wallPlane(sx, y0, y1, mat, cx, cz - sz / 2, Math.PI), wallPlane(sz, y0, y1, mat, cx + sx / 2, cz, Math.PI / 2), wallPlane(sz, y0, y1, mat, cx - sx / 2, cz, -Math.PI / 2)); }
function logoSign(g, w, x, y, z, ry, mat) { const q = new T.Mesh(new T.PlaneGeometry(w, w * 720 / 1024), mat); q.position.set(x, y, z); q.rotation.y = ry; g.add(q); }
function exterior(len, wid, H, m, withRoof, half, door) {
  const g = new T.Group(), trim = new Mesher(), front = new Mesher(), { sx, sz, lobby } = door, out = 1, hi = H - 6.4, X = len / 2, Z = wid / 2;
  const ring = (y, h, o, c) => { for (const s of [-1, 1]) { trim.box(0, y, s * (Z + o / 2), len + o * 2, h, o, c); trim.box(s * (X + o / 2), y, 0, o, h, wid, c); } };
  boxWalls(g, 0, 0, len, wid, 0, BASE_H, m(M.base)); boxWalls(g, 0, 0, len + out * 2, wid + out * 2, BASE_H, hi, m(M.tiles)); boxWalls(g, 0, 0, len, wid, hi, H - 2.2, m(M.louver));
  ring(BASE_H - .15, .5, out + .1, C.white); ring(hi + .1, .4, out + .1, C.white);
  ring(H - .5, 3.2, 2.4, C.white); ring(H - 2.2, .3, 2.1, C.char);                                          // 大挑簷與下緣陰影縫
  for (let i = 1; i < Math.round(len / 24); i++) trim.box(-X + len / Math.round(len / 24) * i, (BASE_H + hi) / 2, -sz * (Z + out + .02), .45, hi - BASE_H, .12, C.char);       // 背面的直向伸縮縫
  const docks = Math.max(3, Math.floor(len / 30));                                                          // 背面的卸貨碼頭
  const dz = -sz, dx = i => (sz < 0 ? X - 24 - i * 9 : -X + 24 + i * 9);                                  // 南側的碼頭排在廠務棟旁的空地
  for (let i = 0; i < docks; i++) { const x = dx(i); trim.box(x, 2.6, dz * (Z + .2), 5.4, 4.6, .4, C.steel); for (let k = 0; k < 4; k++) trim.box(x, 1 + k * 1.1, dz * (Z + .45), 5.2, .1, .1, C.mid); } trim.box((dx(0) + dx(docks - 1)) / 2, 5.9, dz * (Z + 2.8), docks * 9 + 2, .4, 5.4, C.white);
  for (const k of [-1, 1]) for (let i = 0; i < 5; i++) trim.box(k * (X + .1), 3, -Z + wid * (.14 + i * .17), .25, 4, 7, C.dark);                                      // 側面基座的設備門

  // 轉角石材塊：比屋頂高一截，入口那一面的右上角掛 logo
  const bw = Math.min(36, len * .3), bd = 24, bx = X + 3.2 - bw / 2, bz = Z + 4.5 - bd / 2, bh = H + 6.5, stone = m(M.stone), logo = m(M.logo);
  boxWalls(g, sx * bx, sz * bz, bw, bd, 0, bh, stone); front.box(bx, bh + .2, bz, bw + .6, .5, bd + .6, C.char);
  const zf = bz + bd / 2, xf = bx + bw / 2; logoSign(g, 10, sx * bx + sz * bw * .24, bh - 6.5, sz * (zf + .3), sz > 0 ? 0 : Math.PI, logo);      // 比照十八廠：一面牆的右上角放一個小招牌
  for (const o of [0, 1.5]) front.box(bx - bw / 2 + 2 + o, bh / 2 + 2, zf + .12, .75, bh - 8, .3, C.red);                                                                   // 紅色雙直條
  for (const [a, b] of [[.62, .16], [.62, .28], [.78, .2], [.78, .36], [.7, .44]]) front.box(bx - bw / 2 + bw * a, bh * b, zf + .08, 1.5, 2.6, .16, C.screen);                    // 零星的小窗
  for (const [a, b] of [[.3, .2], [.3, .34], [.66, .27], [.66, .42]]) front.box(xf + .08, bh * b, bz - bd / 2 + bd * a, .16, 2.6, 1.5, C.screen);

  if (lobby) {                                                                                              // 玻璃門廳：紅色門框、白色長雨庇與斜柱
    const lw = Math.min(58, len * .42), lx = bx - bw / 2 - lw / 2, ld = 13, lh = 10.5;
    boxWalls(g, sx * lx, sz * (Z + ld / 2), lw, ld, .4, lh, m(M.glassWall)); front.box(lx, lh + .2, Z + ld / 2, lw, .5, ld, C.white);
    const n = 14, x0 = lx - lw / 2 - 5, x1 = lx + lw / 2 + 1, edge = t => Z + ld + 6 + Math.sin(t * Math.PI) * 5.5;                                                              // 雨庇外緣是弧線
    for (let i = 0; i < n; i++) { const a = i / n, b = (i + 1) / n, xa = lerp(x0, x1, a), xb = lerp(x0, x1, b), y = lh + 1.3; front.quad([xa, y, edge(a)], [xb, y, edge(b)], [xb, y, Z], [xa, y, Z], C.white, UP); front.quad([xa, y - .6, Z], [xb, y - .6, Z], [xb, y - .6, edge(b)], [xa, y - .6, edge(a)], C.pale, [0, -1, 0]); front.quad([xa, y - .6, edge(a)], [xb, y - .6, edge(b)], [xb, y, edge(b)], [xa, y, edge(a)], C.white); }
    for (let i = 0; i < 7; i++) { const t = (i + .5) / 7, x = lerp(x0, x1, t), z = edge(t) - 1.4, top = lh + .7; for (const k of [-1, 1]) { front.quad([x - .5, 0, z + k * .35 + 1], [x + .5, 0, z + k * .35 + 1], [x + 2.3, top, z + k * .35 - .6], [x + 1.3, top, z + k * .35 - .6], C.white); } front.quad([x - .5, 0, z + 1.35], [x - .5, 0, z + .65], [x + 1.3, top, z - .95], [x + 1.3, top, z - .25], C.white); front.quad([x + .5, 0, z + .65], [x + .5, 0, z + 1.35], [x + 2.3, top, z - .25], [x + 2.3, top, z - .95], C.white); }
    const px = lx + lw * .16, pz = Z + ld + 1.2; for (const k of [-1, 1]) front.box(px + k * 6.5, 3, pz, 1, 6, 2.6, C.red); front.box(px, 6.4, pz, 14, 1, 2.6, C.red); front.box(px, 2.8, Z + ld + .1, 12, 5.6, .2, C.black);
  }
  g.add(mirrored(front, sx, sz, m(M.vcMetal)));
  if (withRoof) {
    const q = new T.Mesh(scaleUV(new T.PlaneGeometry(len, wid), len, wid), m(M.roof)); q.rotation.x = -Math.PI / 2; q.position.y = H; q.receiveShadow = true; g.add(q);
    roofDeck(trim, len, wid, H, half, sz);
  }
  g.add(trim.mesh(m(M.vcMetal)));
  return g;
}
// half 是洗滌塔佔用的半寬，主風管要讓到外側
function roofDeck(m, len, wid, y, half = 0, face = 1) {      // face：太陽能板鋪在大門那一側
  for (const s of [-1, 1]) {
    const z = s * Math.max(wid * .31, half + 5); m.bev(0, y + 1.4, z, len * .72, 1.8, 3.4, C.steel, .3); for (let x = -len * .34; x <= len * .34; x += 8) m.box(x, y + .3, z, .3, .6, 3.8, C.mid);
    if (s === face) {                                                        // 這一側的空屋面鋪太陽能板（示意，不計入發電）
      for (let pz = Math.max(half, 4) + 8; pz < Math.abs(z) - 5; pz += 4.6) for (let k = 0; k < 4; k++) { const L = len * .165, px = -len * .33 + k * len * .2; const z1 = pz * s; m.quad([px - L / 2, y + .5, z1 + 1.7], [px + L / 2, y + .5, z1 + 1.7], [px + L / 2, y + 1.5, z1 - 1.7], [px - L / 2, y + 1.5, z1 - 1.7], C.solar); for (let q = 1; q < 12; q++) m.quad([px - L / 2 + L / 12 * q - .06, y + .53, z1 + 1.7], [px - L / 2 + L / 12 * q + .06, y + .53, z1 + 1.7], [px - L / 2 + L / 12 * q + .06, y + 1.53, z1 - 1.7], [px - L / 2 + L / 12 * q - .06, y + 1.53, z1 - 1.7], C.steel); }
      continue;
    }
    const inner = Math.max(half, 4), run = Math.abs(z) - inner; if (run > 4) for (let x = -len * .3; x <= len * .3; x += len * .2) m.bev(x, y + 1.1, s * (inner + run / 2), 1.6, 1.4, run, C.pale, .2);
    m.box(0, y + .18, s * wid * .4, len * .86, .12, 1.6, C.mid); for (let i = 0; i < 7; i++) m.bev(-len * .36 + i * len * .12, y + 1.2, s * wid * .44, 5, 2.4, 3.4, i % 3 ? C.white : C.pale, .2);
  }
  m.box(0, y + .18, 0, len * .9, .12, 1.8, C.mid);
}
const scrubHalf = list => Math.max(0, ...list.map(p => Math.abs(p[2]))) + 5;
// 廠務棟：深色基座、白色邊框，框內是水平鋁格柵（兼作進排風），屋頂有一圈格柵屏風收邊
function cubExterior(cp, m, withRoof) {
  const g = new T.Group(), trim = new Mesher(), { len, wid, H } = cp, X = len / 2, Z = wid / 2, o = 1;
  boxWalls(g, 0, 0, len, wid, 0, 5, m(M.base)); boxWalls(g, 0, 0, len + .6, wid + .6, 5, H, m(M.fins));
  const ring = (y, h, d, c) => { for (const s of [-1, 1]) { trim.box(0, y, s * (Z + d / 2), len + d * 2, h, d, c); trim.box(s * (X + d / 2), y, 0, d, h, wid, c); } };
  ring(5.2, 1.4, o + .3, C.white); ring(H * .55, .9, o, C.white); ring(H + .3, 1.8, o + .3, C.white);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) trim.bev(sx * (X - .6), (H + 6) / 2 + 2, sz * (Z - .6), 4, H - 2.6, 4, C.white, .5);            // 四角的白色邊框
  const bays = Math.max(2, Math.round(len / 27)); for (let i = 1; i < bays; i++) for (const s of [-1, 1]) trim.box(-X + len / bays * i, (H + 5) / 2, s * (Z + .5), 1.3, H - 5, 1, C.white);
  const bz = Math.max(2, Math.round(wid / 27)); for (let i = 1; i < bz; i++) for (const s of [-1, 1]) trim.box(s * (X + .5), (H + 5) / 2, -Z + wid / bz * i, 1, H - 5, 1.3, C.white);
  for (let i = 0; i < 4; i++) trim.box(-X + 14 + i * 8, 2.3, Z + .2, 5.4, 4.2, .4, C.steel);
  trim.box(X - 8, H * .5 + 2.4, Z + 1.15, .7, H - 6, .4, C.red); trim.box(X - 6.6, H * .5 + 2.4, Z + 1.15, .7, H - 6, .4, C.red);
  boxWalls(g, 0, 0, len - 1, wid - 1, H + 1, H + 4.6, m(M.fins)); g.add(trim.mesh(m(M.vcMetal)));
  if (withRoof) { const q = new T.Mesh(scaleUV(new T.BoxGeometry(len, .6, wid), len, wid), m(M.roof)); q.position.y = H; q.castShadow = q.receiveShadow = true; g.add(q); }
  return g;
}
// 管橋底面高度與防撞桿的淨高。大型車全高上限 4 m，槽車要能輕鬆通過，所以防撞桿底下留 5.5 m（從鋪面量起，鋪面在 y = .46）
const BRIDGE_Y = 8, BAR_CLEAR = 5.5;
// 廠房與廠務棟之間的管橋：冰水、冷卻水等管線走在封閉的廊道裡，架在 Clean SubFab 的高度，底下可以通車
function pipeBridge(cp, dims, off, mat) {
  const onZ = cp.side === "z", s = Math.sign(onZ ? cp.z : cp.x), from = onZ ? off[1] + s * dims.wid / 2 : off[0] + s * dims.len / 2, to = (onZ ? cp.z : cp.x) - s * cp.wid / 2;
  const mid = (from + to) / 2, L = Math.abs(to - from) + 1, lim = (onZ ? dims.len : dims.wid) / 2 - 16, c0 = onZ ? cp.x : cp.z, at = clamp(c0 - Math.sign(c0 || -1) * (cp.len / 2 - 10), -lim, lim), W = 14, y0 = BRIDGE_Y, h = HEIGHT.usub + HEIGHT.csub - BRIDGE_Y - .2, m = new Mesher();
  m.box(0, y0 - .35, 0, W + .5, .7, L, C.mid); m.box(0, y0 + h / 2, 0, W, h, L, C.white); m.box(0, y0 + h + .2, 0, W + .7, .4, L, C.steel);                       // 底梁、廊身、屋面
  for (const k of [-1, 1]) {
    m.box(k * (W / 2 + .04), y0 + h * .64, 0, .08, h * .32, L - 1.6, C.dark); m.box(k * (W / 2 + .06), y0 + 1.1, 0, .1, .45, L, C.air);                                          // 帶狀窗與識別色帶
    const n = Math.max(3, Math.round(L / 3)); for (let i = 0; i <= n; i++) m.box(k * (W / 2 + .14), y0 + h / 2, -L / 2 + .3 + (L - .6) / n * i, .22, h, .22, C.pale);      // 立柱線條
  }
  const rows = Math.max(2, Math.round(L / 12)); for (let i = 0; i < rows; i++) { const z = -L / 2 + L * (i + .5) / rows; for (const k of [-1, 1]) { const x = k * (W / 2 - 1.4), hc = y0 - 1.5; for (const e of [-1, 1]) m.box(x + e * .42, hc / 2, z, .1, hc, .8, C.galv); m.box(x, hc / 2, z, .74, hc, .1, C.galv); m.box(x, .12, z, 1.3, .24, 1.3, C.mid); }      // H 型鋼柱與柱腳板
    for (const e of [-1, 1]) m.box(0, y0 - 1.1 + e * .36, z, W - 1, .08, .7, C.galv); m.box(0, y0 - 1.1, z, W - 1, .66, .1, C.galv); }      // H 型鋼橫梁
  // 防撞桿：鋼管橫桿沿整個跨距，用吊桿掛在橋底兩側外緣，比橋底結構更低、更靠外，過高的車輛會先碰到它
  const barY = .46 + BAR_CLEAR + .23, nh = Math.max(4, Math.round(L / 3));
  for (const k of [-1, 1]) {
    const x = k * (W / 2 + .75); m.cyl(x, barY, 0, .17, L - .6, C.galv, "z", 14);
    for (let i = 0; i < nh; i++) { const z = -L / 2 + .9 + (L - 1.8) / (nh - 1) * i; m.box(x, (barY + y0 - .35) / 2, z, .16, y0 - .35 - barY, .16, C.galv); m.box(k * (W / 2 + .4), y0 - .35, z, .9, .16, .16, C.galv); m.cyl(x, barY, z, .23, .14, C.mid, "z", 12); }      // 吊桿、出挑托架、管夾
  }
  const g = m.geometry(); if (!onZ) g.rotateY(Math.PI / 2); g.translate(onZ ? at : mid, 0, onZ ? mid : at);
  const mesh = new T.Mesh(g, mat); mesh.castShadow = mesh.receiveShadow = true; return mesh;
}
/* 化學槽車動線：和人員大門分開。廠務棟遠離大門的那一端設專用門、車道與卸料區（防溢堤、鋼構雨棚、卸料櫃、緊急沖淋）；
 * 靠大門的那一端用圍籬加綠籬封住，槽車開不到大門前。座標是廠務棟局部座標：X 沿長邊，廠房在 −Z 側。
 * 都是示意，實際配置要依消防與化學品管理規定設計。 */
function chemSide(f, cp, dims, off) {
  const onZ = cp.side === "z", e = onZ ? -1 : 1, X = cp.len / 2, Z = cp.wid / 2, z1 = f.yard[3], m = new Mesher(), flat = (a, b, p, q, y, col2) => m.quad([Math.min(a, b), y, q], [Math.max(a, b), y, q], [Math.max(a, b), y, p], [Math.min(a, b), y, p], col2, UP);
  const gap = onZ ? Math.abs(cp.z) - Z - (off[1] + dims.wid / 2) : Math.abs(cp.x) - Z - (off[0] + dims.len / 2), outer = (onZ ? z1 : f.yard[1]) - ((onZ ? cp.z : cp.x) + Z);
  const at = d => e * (X + d), asphalt = rgb(0x6d7278), white = rgb(0xf4f5f2);
  // 車道：專用門開在基地外側（背對廠房），進來後繞行卸料區，再由同一個門離開；不開向隔壁廠，才不會碰到別棟的大門
  const gx = at(19), gz = Z + outer; flat(at(2), at(28), -Z - 6, Z + 6, .5, asphalt); flat(gx - 9, gx + 9, Z + 4, gz + 1, .5, asphalt);
  for (let k = 0; k < 4; k++) flat(gx - .2, gx + .2, gz - 3 - k * 3.8, gz - 1 - k * 3.8, .53, white);
  // 卸料區：防溢堤圍起來的混凝土坪，上面是鋼構雨棚
  const bx = at(12), bw = 15, bl = 34; flat(bx - bw / 2, bx + bw / 2, -bl / 2, bl / 2, .54, rgb(0xb4b8ba)); for (const k of [-1, 1]) { m.box(bx + k * bw / 2, .68, 0, .4, .36, bl, C.yellow); m.box(bx, .56, k * bl / 2, bw, .1, 1.4, C.yellow); }
  for (const k of [-1, 1]) for (let i = 0; i < 4; i++) { const z = -bl / 2 + 3 + i * (bl - 6) / 3, x = bx + k * (bw / 2 - .9); for (const g of [-1, 1]) m.box(x + g * .2, 3.9, z, .08, 6.9, .42, C.galv); m.box(x, 3.9, z, .36, 6.9, .08, C.galv); }
  for (let i = 0; i < 4; i++) m.box(bx, 7.2, -bl / 2 + 3 + i * (bl - 6) / 3, bw, .5, .25, C.galv); m.bev(bx, 7.75, 0, bw + 2, .5, bl, C.white, .15);
  for (let i = 0; i < 4; i++) { const z = -10.5 + i * 7; m.bev(at(3.2), 1.6, z, 1.1, 2.2, 2.6, i % 2 ? C.steel : C.white, .08); m.cyl(at(1.6), 3.6, z, .14, 3.4, i % 2 ? C.yellow : C.chw, "x", 10); }      // 卸料櫃與接進廠務棟的管線
  m.box(at(4.4), 1.9, 14.5, .18, 2.8, .18, C.green); m.box(at(5), 3.2, 14.5, 1.2, .12, .12, C.green); m.box(at(5.4), 3.05, 14.5, .5, .2, .5, C.green);                                       // 緊急沖淋
  for (let i = 0; i < 6; i++) m.cyl(at(21), 1, -12.5 + i * 5, .13, 1.1, C.yellow, "y", 10);
  // 專用門：警衛亭、柵欄與門柱
  const by = gz - 6, bxs = gx + e * 12.5; m.bev(bxs, 2, by, 3.4, 3.1, 4, C.white, .15); m.box(bxs, 2.3, by, 3.46, 1.1, 4.06, C.black); m.box(bxs, 3.75, by, 4.4, .25, 5, C.char); for (const k of [-1, 1]) { m.box(gx + k * 9.6, 1.2, by, .5, 1.5, .5, C.char); m.box(gx + k * 4.8, 1.75, by, 9.4, .18, .18, C.yellow); }
  // 圍籬與綠籬：封住管橋那條通道，以及廠務棟外側的環廠道路
  const hedge = rgb(0x5f8f45), runs = doorOf(f, cp, dims).sz > 0 ? [[-e * (X - 1), -e, -Z - gap + .5, -Z - .6], [-e * (X - 1), -e, Z + .6, Z + outer - 5]] : [];      // 大門和廠務同一側時才需要圍籬（只有 P5）
  for (const [fx, dir, p, q] of runs) {
    const L = q - p, n = Math.max(2, Math.round(L / 3)); for (let i = 0; i <= n; i++) m.box(fx, 1.7, p + L / n * i, .16, 2.5, .16, C.char); for (const y of [.75, 2.8]) m.box(fx, y, (p + q) / 2, .1, .1, L, C.char); for (let z = p + .3; z < q; z += .42) m.box(fx, 1.75, z, .05, 2.1, .05, C.char);
    m.bev(fx + dir * 1.6, 1.15, (p + q) / 2, 1.5, 1.4, L, hedge, .25);
  }
  return { mesh: m.mesh(M.vcMetal), trucks: [[bx, 2, -Math.PI / 2], [at(23.5), Z + 2, Math.PI / 2]], gate: [gx, gz] };
}

/* ============================================================
 * 園區：依期數蓋出 P1～Pn 的外觀，還沒納入的期別只畫預留地
 * ============================================================ */
function disposeGroup(g) {
  if (!g) return;
  const keep = new Set(Object.values(P));
  g.traverse(o => { if (o.geometry && !keep.has(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
  if (g.parent) g.parent.remove(g);
}
function buildCampus(info) {
  disposeGroup(campusGroup); labels = labels.filter(l => { if (l.kind === "fab") { l.el.remove(); return false; } return true; });
  campusGroup = new T.Group(); nearGroup = new T.Group(); campusGroup.add(nearGroup); scene.add(campusGroup); pickShells = [];
  const pads = new Mesher(), dims = info.plan, H = totalHeight(dims.storeys), r = rng(9);
  campusPlumes = [];
  const trees = [], treeCols = [], greens = GREENS.map(col), cars = [], carCols = [], paint = [0xffffff, 0xcfd5dc, 0x414a57, 0x3f6fa8, 0xb4483a].map(col), scrubs = [], towers = [], towerCols = [], racks = [];
  const tankers = [], trucks = [];
  const quadOn = (f, x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => f.toWorld(x, z));
  const worldMat = (f, x, y, z, ry = 0, s = 1) => { const w = f.toWorld(x, z); return mat4(w[0], y, -w[1], f.ang + ry, s, s, s); };
  // 顯示範圍是單一期時只有 P1：其他期的廠房、鋪面、廠務棟、辦公棟與標籤都不建
  const single = info.scope !== "campus", plots = SITE.order.map(n => SITE.fabs[n]).filter(f => !single || f === SITE.p1);
  const inPlot = (p, pad) => plots.some(f => { const q = f.toLocal(p), c = f.cup; return (Math.abs(q[0]) < f.plotLen / 2 + pad && Math.abs(q[1]) < f.plotWid / 2 + pad) || (c && q[0] > c.x0 - pad && q[0] < c.x1 + pad && q[1] > c.z0 - pad && q[1] < c.z1 + pad); });
  const offices = single ? [] : (osm.offices || []).map(ringOf), inOffice = p => offices.some(o => { const b = bounds(o); return p[0] > b[0] - 5 && p[0] < b[1] + 5 && p[1] > b[2] - 5 && p[1] < b[3] + 5; });
  const tree = (p, s) => { trees.push(mat4(p[0], .3, -p[1], r() * 6.28, s, s * (.85 + r() * .4), s)); treeCols.push(greens[Math.floor(r() * greens.length)]); };

  // 基地鋪面：草坡、環廠道路、硬鋪面，一層一層往上疊
  const hl = 117 + 46, hw = 112 + 46;
  for (const f of plots) { const c = f.cup, x0 = Math.min(-hl, c ? c.x0 - 22 : 0), x1 = Math.max(hl, c ? c.x1 + 22 : 0), z0 = Math.min(-hw, c ? c.z0 - 22 : 0), z1 = Math.max(hw, c ? c.z1 + 22 : 0); f.yard = [x0, x1, z0, z1]; flatPolys(pads, [quadOn(f, x0, x1, z0, z1)], .34, rgb(0x8db56a)); }
  for (const f of plots) { const [x0, x1, z0, z1] = f.yard; flatPolys(pads, [quadOn(f, x0 + 9, x1 - 9, z0 + 9, z1 - 9)], .4, rgb(0x7b8188)); }
  for (const f of plots) { const [x0, x1, z0, z1] = f.yard; flatPolys(pads, [quadOn(f, x0 + 18, x1 - 18, z0 + 18, z1 - 18)], .46, rgb(0xc3c7c9)); }

  SITE.built = []; SITE.doors = []; SITE.gates = [];          // doors：人員大門；gates：槽車專用門
  plots.forEach((f, i) => {
    const built = i < info.phases, off = fabOffset(f, dims);
    const centre = f.toWorld(off[0], off[1]);
    addLabel(built ? f.name : `${f.name} 預留地`, new T.Vector3(centre[0], built ? H + 34 : 18, -centre[1]), "fab").classList.toggle("f3-ghost", !built);
    if (!built) {                                                     // 預留地：整平的地面加上虛線框
      const a = f.plotLen / 2, b = f.plotWid / 2; flatPolys(pads, [quadOn(f, -a, a, -b, b)], .52, rgb(0xd8ccb0));
      const box = quadOn(f, -a + 4, a - 4, -b + 4, b - 4); dashes(pads, [...box, box[0]], 1.6, 9, 7, .58, rgb(0xffffff)); return;
    }
    SITE.built.push({ name: f.name, f, len: dims.len, wid: dims.wid, off });
    const cp = cubPlan(f, info), door = doorOf(f, cp, dims);
    if (f !== SITE.p1) {
      const g = exterior(dims.len, dims.wid, H, x => x, true, scrubHalf(scrubMats(info.scrubbers, dims.len, H)), door); g.position.set(centre[0], 0, -centre[1]); g.rotation.y = f.ang; campusGroup.add(g); pickShells.push(g);
      const cg = cubExterior(cp, x => x, true), cc = f.toWorld(cp.x, cp.z); cg.position.set(cc[0], 0, -cc[1]); cg.rotation.y = f.ang + cp.ry; campusGroup.add(cg); pickShells.push(cg);
      for (const [x, y, z, ry] of scrubMats(info.scrubbers, dims.len, H)) scrubs.push(worldMat(f, off[0] + x, y, off[1] + z, ry));
      const tw = towerMats(cp, info.towers, info.towerStandby, cp.H + .3), q = new T.Matrix4().compose(new T.Vector3(cc[0], 0, -cc[1]), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), f.ang + cp.ry), new T.Vector3(1, 1, 1));
      tw.list.forEach(([x, y, z, s], k) => { towers.push(q.clone().multiply(mat4(x, y, z, 0, s, s, s))); towerCols.push(tw.colors[k]); if (k % 3 === 0 && k < info.towers - info.towerStandby) campusPlumes.push(new T.Vector3(x, 12.5 * s, z).applyMatrix4(q)); });
      const rk = pipeBridge(cp, dims, off, M.vcMetal); rk.position.set(f.cx, 0, -f.cy); rk.rotation.y = f.ang; campusGroup.add(rk);
    }
    const cw = f.toWorld(cp.x, cp.z), frame = new T.Matrix4().compose(new T.Vector3(cw[0], 0, -cw[1]), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), f.ang + cp.ry), new T.Vector3(1, 1, 1));
    const chem = chemSide(f, cp, dims, off); chem.mesh.applyMatrix4(frame); nearGroup.add(chem.mesh); for (const [x, z, ry] of chem.trucks) tankers.push(frame.clone().multiply(mat4(x, .5, z, ry)));
    const dl = (u, v) => [off[0] + door.sx * (dims.len / 2 - 62 + u), off[1] + door.sz * (dims.wid / 2 + v)], dw = (u, v) => f.toWorld(...dl(u, v));      // 大門座標：u 沿牆面、v 往外
    if (door.lobby) { const p = dw(0, 20); SITE.doors.push([p[0], -p[1]]); }
    const gate = new T.Vector3(chem.gate[0], 0, chem.gate[1]).applyMatrix4(frame), clearGate = p => Math.hypot(p[0] - gate.x, -p[1] - gate.z) > 15; SITE.gates.push([gate.x, gate.z]);
    const plaza = door.lobby && !door.court;
    if (plaza) {                                                      // 入口廣場：草坪圓島、車道、步道鋪面與行道樹（不放旗桿與旗幟）
      const oval = (rx, rz, cz) => Array.from({ length: 40 }, (_, k) => dw(Math.cos(k / 40 * 6.2832) * rx, cz + Math.sin(k / 40 * 6.2832) * rz)), rect = (a, b, c, d) => [dw(a, c), dw(b, c), dw(b, d), dw(a, d)];
      flatPolys(pads, [rect(-42, 64, 10, 82)], .48, rgb(0xa9c48d)); flatPolys(pads, [rect(-38, 60, 10, 78)], .5, rgb(0xd9dad6)); flatPolys(pads, [oval(34, 21, 48)], .54, rgb(0x6d7278)); flatPolys(pads, [oval(25.5, 12.5, 48)], .58, rgb(0x86b05f)); flatPolys(pads, [oval(9, 5, 48)], .62, rgb(0x7fb4cf));
      for (const x of [40, 49, 58]) flatPolys(pads, [rect(x - 3.4, x + 3.4, 18, 74)], .56, rgb(0x86b05f));
      for (let k = 0; k < 14; k++) { const a = k / 14 * 6.2832; if (Math.abs(Math.sin(a)) < .93) tree(dw(Math.cos(a) * 19, 48 + Math.sin(a) * 9), .62 + r() * .15); }
      for (const x of [40, 49, 58]) for (let k = 0; k < 6; k++) tree(dw(x, 22 + k * 9.6), .6 + r() * .15);
      for (let k = 0; k < 4; k++) { const [x, z] = dl(-22 + k * 13, 29.5 + Math.abs(k - 1.5) * 1.6); cars.push(worldMat(f, x, .58, z, 0)); carCols.push(paint[k % paint.length]); }
      if (door.sz < 0) {                                              // 接到最近的既有道路
        const from = dw(0, 66), to = nearestOn(["te", "se", "pr"].flatMap(k => (osm.roads[k] || []).map(q => lineOf(q))), dw(0, 90)); if (to) { ribbon(pads, [from, to.p], 14, .42, rgb(0xd6d8d3)); ribbon(pads, [from, to.p], 10, .56, rgb(0x6d7278)); dashes(pads, [from, to.p], .35, 5, 6, .6, rgb(0xf2f2ea)); }
      }
    }
    if (door.court && door.lobby) for (let k = 0; k < 9; k++) tree(dw(-30 + k * 10, 30), .6 + r() * .2);
    const nearPlaza = p => { if (!plaza) return false; const q = f.toLocal(p), u = door.sx * (q[0] - off[0]) - (dims.len / 2 - 62), v = door.sz * (q[1] - off[1]) - dims.wid / 2; return u > -44 && u < 66 && v > 8 && v < 84; };
    // 裝卸碼頭前的貨車
    for (const i of [1, 2, 4]) { const x = door.sz < 0 ? dims.len / 2 - 24 - i * 9 : -dims.len / 2 + 24 + i * 9; trucks.push(worldMat(f, off[0] + x, .46, off[1] - door.sz * (dims.wid / 2 + 8), door.sz * Math.PI / 2)); }
    // 沿基地邊緣種樹
    const [x0, x1, z0, z1] = f.yard;
    for (const [ax, az, bx, bz] of [[x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]]) { const l = Math.hypot(bx - ax, bz - az); for (let d = 5; d < l; d += 13) { const p = f.toWorld(lerp(ax, bx, d / l) + Math.sign(-(ax + bx)) * 4.5 * (ax === bx ? 1 : 0), lerp(az, bz, d / l) + Math.sign(-(az + bz)) * 4.5 * (az === bz ? 1 : 0)); if (!inPlot(p, 26) && !inOffice(p) && clearGate(p) && !nearPlaza(p)) tree(p, .95 + r() * .4); } }
  });

  if (trucks.length) nearGroup.add(instanced(P.truck, M.vcMetal, trucks));
  // 物流道路：從既有道路繞過廠區外側，接到各棟的槽車門與裝卸區，不經過大門
  {
    const lane = pts => { ribbon(pads, pts, 13, .28, rgb(0xd6d8d3)); ribbon(pads, pts, 9, .32, rgb(0x70777e)); dashes(pads, pts, .35, 5, 6, .37, rgb(0xf2f2ea)); }, main = ["te", "se", "pr"].flatMap(k => (osm.roads[k] || []).map(q => lineOf(q)));
    const groups = [SITE.built.filter(b => b.f.cup && cubPlan(b.f, info).side === "z"), SITE.built.filter(b => b.f.cup && cubPlan(b.f, info).side === "x")];
    for (const [gi, grp] of groups.entries()) { if (!grp.length) continue;
      const base = grp[0].f, pts = []; let zr = 0;
      grp.forEach((b, i) => {
        const g = SITE.gates[SITE.built.indexOf(b)], q = base.toLocal([g[0], -g[1]]);
        if (gi === 0) { const left = base.toLocal(b.f.toWorld(b.f.yard[0], 0))[0] - 9; if (!i) { zr = q[1] + 8; pts.push([left, -160], [left, zr]); } else if (Math.abs(q[1] + 8 - zr) > 5) { pts.push([left, zr]); zr = q[1] + 8; pts.push([left, zr]); } pts.push([q[0], zr]); }
        else { if (!i) pts.push([q[0] + 8, -175]); pts.push([q[0] + 8, q[1]]); }
      });
      const wp = pts.map(p => base.toWorld(...p)), start = nearestOn(main, wp[0]); lane(start ? [start.p, ...wp] : wp);
    }
  }
  // 槽車：一台停在卸料區，一台正從專用門進來
  if (tankers.length) nearGroup.add(instanced(P.tanker, M.vcMetal, tankers));

  // 辦公棟：第一棟跟著 P1，第二棟在 P3 之後才出現
  offices.forEach((ring, i) => {
    if (i > 0 && info.phases < 3) return;
    const h = i ? 34 : 42, top = new Mesher(); for (const [a, b, c] of triangulate(ring)) top.tri([ring[a][0], h, -ring[a][1]], [ring[b][0], h, -ring[b][1]], [ring[c][0], h, -ring[c][1]], rgb(0xdde1e5), UP);
    const w = new T.Mesh(wallGeometry([{ ring, h, tone: [1, 1, 1] }]), M.office); w.castShadow = w.receiveShadow = true; campusGroup.add(w);
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const inner = ring.map(p => [lerp(p[0], cx, .3), lerp(p[1], cy, .3)]), wg = new T.Mesh(wallGeometry([{ ring: inner, h: h + 3.5, tone: [1, 1, 1] }]), M.louver); wg.castShadow = true; campusGroup.add(wg); for (const [a, b, c] of triangulate(inner)) top.tri([inner[a][0], h + 3.5, -inner[a][1]], [inner[b][0], h + 3.5, -inner[b][1]], [inner[c][0], h + 3.5, -inner[c][1]], rgb(0xc9d0d6), UP);
    campusGroup.add(top.mesh(M.vc));
    if (!i) {                                                          // 第一棟辦公棟的端部：深灰石材塊掛 logo
      const p1 = SITE.p1, lo = bounds(ring.map(p1.toLocal)), sg = new T.Group(), sx = 26, sz = lo[3] - lo[2] + 5, x = lo[1] - sx / 2 + 2, z = (lo[2] + lo[3]) / 2, t = new Mesher(); boxWalls(sg, x, z, sx, sz, 0, h + 7, M.stone); t.box(x, h + 7.2, z, sx + .6, .5, sz + .6, C.char);
      logoSign(sg, 9, x, h + 1, z - sz / 2 - .3, Math.PI, M.logo); sg.add(t.mesh(M.vcMetal)); sg.position.set(p1.cx, 0, -p1.cy); sg.rotation.y = p1.ang; campusGroup.add(sg);
    }
    const b = bounds(ring); for (let k = 0; k < 90; k++) { const p = [lerp(b[0] - 60, b[1] + 60, r()), lerp(b[2] - 60, b[3] + 60, r())]; if (!inPlot(p, 40) && !inOffice(p)) tree(p, .8 + r() * .5); }
  });
  // 廠區停車：在大門那一側、廣場旁邊
  for (const { f } of SITE.built) { const d = DOORS[f.name] || DOORS.P1; if (d.sz > 0 || d.court) continue; for (let k = 0; k < 24; k++) { const x = d.sx * (-14 - k * 3.1), z = -f.plotWid / 2 - 22; if (r() < .75 && !inOffice(f.toWorld(x, z))) { cars.push(worldMat(f, x, .46, z, Math.PI / 2)); carCols.push(paint[Math.floor(r() * paint.length)]); } } }

  campusGroup.add(pads.mesh(M.vc, false));
  if (scrubs.length) campusGroup.add(instanced(P.scrub, M.vcMetal, scrubs));
  if (towers.length) campusGroup.add(instanced(P.tower, M.vcMetal, towers, { colors: towerCols }));
  nearGroup.add(instanced(P.tree, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), trees, { colors: treeCols })); nearGroup.add(instanced(P.car, M.vcMetal, cars, { colors: carCols }));
}

/* ---------- 空氣：流動的氣流線，以及被風吹斜的水氣 ----------
 * 這些畫在另一個場景裡，疊在已經算好的畫面上。鏡頭不動時底下的場景不必重畫，只更新空氣，
 * 所以內顯也能順暢播放。遮擋關係由著色器讀取場景的深度圖自行判斷。
 * 方位與相對快慢來自本專案的空品站逐時資料；畫面上的流速放大過，實際風速只有每秒 1～2 公尺。 */
const WINDS = { ne: { dir: [-.7071, .7071], speed: .1, tint: 0xf4fbff }, w: { dir: [1, 0], speed: .16, tint: 0xfff6df } };       // dir 是吹往的方向（世界座標 X、Z）
function buildAir() {
  const N = 260, SEG = 22, g = new T.InstancedBufferGeometry(), ta = [], idx = [], seed = new Float32Array(N * 4), r = rng(404);
  for (let i = 0; i <= SEG; i++) { ta.push(i / SEG, -1, 0, i / SEG, 1, 0); if (i < SEG) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  for (let i = 0; i < N; i++) seed.set([(i + r()) / N * 2 - 1, r(), r(), .75 + r() * .5], i * 4);      // 橫向位置均勻分布，其餘隨機
  g.setAttribute("position", new T.Float32BufferAttribute(ta, 3)); g.setIndex(idx); g.setAttribute("seed", new T.InstancedBufferAttribute(seed, 4)); g.instanceCount = N;
  const common = { uTime: { value: 0 }, uDir: { value: new T.Vector2(-.7071, .7071) }, tDepth: { value: null }, uRes: { value: new T.Vector2(1, 1) }, uClip: { value: new T.Vector2(1, 1e4) }, uHasDepth: { value: 0 }, uOn: { value: 1 } };
  const depth = "uniform sampler2D tDepth; uniform vec2 uRes, uClip; uniform float uHasDepth; varying float vZ; float gapTo(){ if (uHasDepth < .5) return 1e4; float d = texture2D(tDepth, gl_FragCoord.xy / uRes).x; return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)) - vZ; }";
  const wu = { ...common, uC: { value: new T.Vector3() }, uSpan: { value: 900 }, uPhase: { value: 0 }, uFab: { value: Array.from({ length: 5 }, () => new T.Vector4(0, 0, 0, 1)) }, uTint: { value: new T.Color(1, 1, 1) } };
  const wind = new T.Mesh(g, new T.ShaderMaterial({ uniforms: wu, transparent: true, depthTest: false, depthWrite: false, side: T.DoubleSide, toneMapped: false,
    vertexShader: `attribute vec4 seed; uniform float uTime, uSpan, uPhase; uniform vec2 uDir; uniform vec3 uC; uniform vec4 uFab[5]; varying float vA; varying float vS; varying float vZ;
      vec3 path(float a){            // 沿風向走 a 公尺處的位置：左右、上下都有緩慢起伏，遇到廠房時抬升越過屋頂
        float k = 6.2832 / uSpan, w = sin(a * k * 1.7 + seed.y * 40. + uTime * .25) * .6 + sin(a * k * 4.1 + seed.z * 60. - uTime * .4) * .22;
        vec2 side = vec2(-uDir.y, uDir.x), p = uC.xz + uDir * a + side * (seed.x * uSpan * 1.05 + w * uSpan * .035);
        float top = clamp(uSpan * .15, 34., 150.), y = 7. + seed.z * seed.z * top + sin(a * k * 2.3 + seed.y * 30.) * top * .05 + 2.;
        for (int i = 0; i < 5; i++) { float q = length(p - uFab[i].xy) / uFab[i].w; y = mix(y, max(y, uFab[i].z + 7. + seed.z * top * .5), smoothstep(1.35, .78, q)); }
        return vec3(p.x, y, p.y);
      }
      void main(){
        float t = position.x, s = fract(seed.y + uPhase * seed.w), head = (s * 2. - 1.) * uSpan * 1.25, len = uSpan * (.16 + .16 * seed.w), a = head - (1. - t) * len;
        vec3 p = path(a), q = path(a + len * .02); vec4 mv = viewMatrix * vec4(p, 1.), mq = viewMatrix * vec4(q, 1.);
        vec2 d = normalize(mq.xy / -mq.z - mv.xy / -mv.z + 1e-6); float z = -mv.z;
        mv.xy += vec2(-d.y, d.x) * position.y * z * (.0007 + .0011 * t); vZ = z; vS = position.y;
        vA = pow(t, 1.4) * (1. - smoothstep(.97, 1., t)) * smoothstep(0., .16, s) * (1. - smoothstep(.84, 1., s)) * (.45 + .55 * seed.w) * smoothstep(3800., 1800., z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: depth + " varying float vA; varying float vS; uniform vec3 uTint; uniform float uOn; void main(){ float a = vA * uOn * (1. - .55 * vS * vS) * smoothstep(-1., 2., gapTo()); if (a < .01) discard; gl_FragColor = vec4(uTint, a); }" }));
  wind.frustumCulled = false;
  const pu = { ...common, uScale: { value: 1000 } };
  const steam = new T.Points(new T.BufferGeometry(), new T.ShaderMaterial({ uniforms: pu, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `attribute vec3 kind; uniform float uTime, uScale; uniform vec2 uDir; varying float vA; varying float vZ;
      void main(){                   // kind：相位、大小倍率、亂數。剛出口時往上衝，越往後越被風帶走
        float t = fract(uTime * .11 + kind.x), big = kind.y; vec3 p = position; float run = pow(t, 1.35) * 95. * big;
        p.y += (1. - exp(-2.6 * t)) * 34. * big + t * 8.; p.xz += uDir * run + vec2(-uDir.y, uDir.x) * sin(t * 5. + kind.z * 30.) * 5. * t * big;
        vec4 mv = viewMatrix * vec4(p, 1.); vZ = -mv.z; vA = smoothstep(0., .08, t) * pow(1. - t, 1.5) * (big > .6 ? .34 : .24);
        gl_PointSize = min(600., (6. + t * 40.) * big * uScale / vZ); gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: depth + " varying float vA; void main(){ float r = length(gl_PointCoord - .5) * 2.; float a = vA * pow(max(0., 1. - r), 1.3) * 1.5 * clamp(gapTo() / 10. + .4, 0., 1.); if (a < .004) discard; gl_FragColor = vec4(vec3(.98), a); }" }));
  steam.frustumCulled = false;
  const s = new T.Scene(); s.add(steam, wind); air = { scene: s, wind, steam, common, wu, pu };
}
// 水氣的出口：P1 的冷卻水塔與煙囪，加上其他期的冷卻水塔
function fillSteam() {
  const pos = [], kind = [], r = rng(31); fabGroup.updateMatrixWorld(true); cubGroup.updateMatrixWorld(true);
  const put = (v, big, n) => { for (let i = 0; i < n; i++) { pos.push(v.x, v.y, v.z); kind.push((i + r()) / n, big, r()); } };
  for (const p of plumes) put(p.parent.localToWorld(p.local.clone()), p.small ? .42 : 1, p.small ? 6 : 10);
  for (const v of campusPlumes) put(v, 1, 9);
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("kind", new T.Float32BufferAttribute(kind, 3)); air.steam.geometry.dispose(); air.steam.geometry = g;
  const H = SITE.fabDims.totalH, b = SITE.built || []; air.wu.uFab.value.forEach((v, i) => { if (b[i]) { const c = b[i].f.toWorld(...b[i].off); v.set(c[0], -c[1], H, Math.hypot(b[i].len, b[i].wid) / 2); } else v.set(1e6, 1e6, 0, 1); });
}
function setWind(name) {
  S.wind = WINDS[name] ? name : null; if (!air) return; const w = WINDS[S.wind || "ne"]; air.common.uDir.value.set(...w.dir); air.wu.uTint.value.set(w.tint); air.wind.visible = Boolean(S.wind); S.dirty = true;
}
const airOn = () => air && S.mode !== "explode" && S.cut < .01;
function drawAir(depthTex, w, h) {
  if (!airOn()) return;
  const c = air.common; c.uTime.value = S.time; c.uHasDepth.value = depthTex ? 1 : 0; c.tDepth.value = depthTex; c.uRes.value.set(w, h); c.uClip.value.set(camera.near, camera.far);
  air.wu.uC.value.copy(S.target); air.wu.uSpan.value = clamp(S.radius * .95, 260, 1700); air.wu.uPhase.value = S.windPhase || 0; air.pu.uScale.value = h / (2 * Math.tan(camera.fov * DEG / 2));
  const auto = renderer.autoClear; renderer.autoClear = false; renderer.render(air.scene, camera); renderer.autoClear = auto;
}

function buildFx() {
  buildAir(); setWind("ne");
  // 展示台
  stageGroup = new T.Group(); stageGroup.visible = false; scene.add(stageGroup);
  const fl = new T.Mesh(new T.CircleGeometry(2200, 72), new T.MeshBasicMaterial({ map: TEX.stage })); fl.rotation.x = -Math.PI / 2; fl.position.y = -14; stageGroup.add(fl);
  const gridLines = new T.GridHelper(4000, 80, 0x9fb4d2, 0x9fb4d2); gridLines.material.transparent = true; gridLines.material.opacity = .035; gridLines.material.depthWrite = false; gridLines.position.y = -13.5; stageGroup.add(gridLines);
}

/* ============================================================
 * P1 的細部模型與廠務棟（參數改變時重建）
 * ============================================================ */
// 層高由建築完成面高層換算（window.FabModel.ELEV）；1 樓地面是場景的 y = 0
const EL = window.FabModel.ELEV;
const HEIGHT = { usub: EL.f2 - EL.f1, csub: EL.f3 - EL.f2, clean: EL.ceiling, plenum: EL.f4 - EL.f3 - EL.ceiling, mech: EL.rf - EL.f4, roof: 0 };
const MODULE = HEIGHT.csub + HEIGHT.clean + HEIGHT.plenum;           // 一層潔淨室連同它的下夾層與天花板夾層
const totalHeight = st => HEIGHT.usub + MODULE * st + HEIGHT.mech;
const levelDefs = st => { const a = [["usub", "usub"]]; for (let i = 0; i < st; i++) for (const k of ["csub", "clean", "plenum"]) a.push([i ? k + (i + 1) : k, k, i]); a.push(["mech", "mech"], ["roof", "roof"]); return a; };
const SHAFT = 7;                                                      // 兩側回風道的寬度

function buildFab(info) {
  disposeGroup(fabGroup); disposeGroup(cubGroup); clearZones();
  labels = labels.filter(l => { if (l.kind === "level" || l.kind === "eq") { l.el.remove(); return false; } return true; });
  levels = []; plumes = [];
  const f = SITE.p1, { len, wid, storeys } = info.plan, r = rng(77), off = fabOffset(f, info.plan), H = totalHeight(storeys), centre = f.toWorld(off[0], off[1]);
  fabGroup = new T.Group(); fabGroup.position.set(centre[0], 0, -centre[1]); fabGroup.rotation.y = f.ang; scene.add(fabGroup);
  const metal = clipMat(M.vcMetal), concrete = clipMat(M.concrete);
  const slab = (mat, y, w = len, d = wid, h = .7) => { const m = new T.Mesh(scaleUV(new T.BoxGeometry(w, h, d), w, d), mat); m.position.y = y - h / 2; m.castShadow = true; m.userData.floor = m.userData.slab = true; return m; };
  const plane = (w, d, mat, x, y, z) => { const m = new T.Mesh(scaleUV(new T.PlaneGeometry(w, d), w, d), mat); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.userData.floor = true; return m; };
  const addMesher = (lv, m, cast = false) => { const q = m.mesh(metal, cast, false); lv.inner.add(q); return q; };

  // 放設備：一台一個模型，同時記下擺放的範圍，點選時用來框出位置
  function place(lv, key, geo, list, o = {}) {
    const mat = clipMat(o.mat || M.vcMetal), im = instanced(geo, mat, list, { colors: o.colors, cast: o.cast !== false, receive: false });
    im.userData.eq = key; im.userData.level = lv.id; im.userData.mat = mat; lv.inner.add(im);
    const e = lv.equip[key] || (lv.equip[key] = { meshes: [], zones: {}, count: 0, h: o.h || 3, y: o.y == null ? .9 : o.y });
    e.meshes.push(im); e.count += list.length; const [fw, fd] = o.foot || [3, 3];
    list.forEach((mx, i) => { const x = mx.elements[12], z = mx.elements[14], id = o.zone ? o.zone(i, x, z) : z > 0 ? "b" : "a", q = e.zones[id] || (e.zones[id] = [1e9, -1e9, 1e9, -1e9]); q[0] = Math.min(q[0], x - fw / 2); q[1] = Math.max(q[1], x + fw / 2); q[2] = Math.min(q[2], z - fd / 2); q[3] = Math.max(q[3], z + fd / 2); });
    return im;
  }

  let y = 0;
  levelDefs(storeys).forEach(([id, kind, st], index) => {
    const group = new T.Group(), inner = new T.Group(), h = HEIGHT[kind]; group.position.y = y; group.add(inner); fabGroup.add(group);
    const lv = { id, kind, st: st || 0, group, inner, baseY: y, index, h, equip: {}, len, wid }; levels.push(lv);
    inner.add(slab(kind === "roof" ? clipMat(M.roof) : concrete, 0));
    const hit = new T.Mesh(new T.BoxGeometry(len, Math.max(h, 3), wid), M.hit); hit.position.y = Math.max(h, 3) / 2; hit.userData.level = id; group.add(hit); lv.hit = hit; y += h;
  });
  const at = id => levels.find(l => l.id === id);
  const columns = (lv, h) => { const a = []; for (let x = -len / 2 + 9; x < len / 2; x += 12) for (let z = -wid / 2 + 8; z < wid / 2; z += 12) a.push(mat4(x, 0, z, 0, 1, h - .7, 1)); const im = instanced(P.column, concrete, a, { cast: false, receive: false }); im.userData.deco = true; lv.inner.add(im); };

  // 外殼：剖面時會被切開，展開時整個收起來
  shellP1 = exterior(len, wid, H, clipMat, false, 0, doorOf(f, cubPlan(f, info), info.plan)); fabGroup.add(shellP1);

  // ----- Utility SubFab：柱列、主管路、製程冷卻水熱交換器、配電盤 -----
  {
    const lv = at("usub"), h = HEIGHT.usub; columns(lv, h);
    const m = new Mesher(), runs = [[-.37, .9, C.chw], [-.34, .9, C.chw], [-.2, .7, C.white], [-.17, .5, C.blue], [0, 1.1, C.steel], [.15, .6, C.yellow], [.18, .45, C.white], [.34, .8, C.chw], [.37, .8, C.chw]];
    for (const [z, rad, c] of runs) { m.cyl(0, h - 2 - rad, z * wid, rad, len - 14, c, "x", 14); for (let x = -len / 2 + 20; x < len / 2 - 8; x += 24) m.cyl(x + 5, h - 2 - rad, z * wid, rad + .1, .3, C.mid, "x", 14); }
    for (let x = -len / 2 + 20; x < len / 2; x += 24) { m.box(x, h - 1.05, 0, .35, .3, wid * .82, C.mid); for (const z of [-.39, -.1, .1, .39]) m.box(x, h - 2.2, z * wid, .2, 2.4, .2, C.mid); }
    addMesher(lv, m);
    const n = info.pcwHx, per = 12, hx = [], cols = [];
    for (let i = 0; i < n; i++) { hx.push(mat4(-len / 2 + 22 + (i % per) * 6.5, 0, wid * .06 + Math.floor(i / per) * 5, 0)); cols.push(i >= n - info.pcwHxStandby ? new T.Color(.5, .53, .57) : new T.Color(1, 1, 1)); }
    place(lv, "hx", P.hx, hx, { colors: cols, foot: [5.4, 3], h: 3.4, y: .1, zone: () => "a" });
    const gear = [], gr = Math.max(3, Math.floor((wid - 48) / 6.6)); for (let i = 0; i < gr; i++) gear.push(mat4(len / 2 - 14, 0, -wid / 2 + 24 + i * 6.6, 0, 3.2, 2.6, 5.2));
    place(lv, "gear", P.cube, gear, { mat: M.gear, foot: [4.4, 6.4], h: 3.4, y: .1, zone: () => "a" });
  }

  // ----- 每一層潔淨室：下夾層、潔淨室、天花板夾層 -----
  for (let st = 0; st < storeys; st++) {
    const fl = info.floors[st], sfx = st ? String(st + 1) : "", used = fl.len, x0 = -len / 2, xEnd = x0 + used;
    const lc = at("clean" + sfx), ls = at("csub" + sfx), lp = at("plenum" + sfx), toolPos = {};
    {   // 潔淨室：機台依製程分區，中央走道，兩側回風道
      const h = HEIGHT.clean; lc.inner.add(plane(len - 1, wid - 1, clipMat(M.raised), 0, .8, 0));
      for (const s of [-1, 1]) {
        const g = new T.Mesh(new T.PlaneGeometry(len - 2, h - .8), clipMat(M.glass)); g.position.set(0, .8 + (h - .8) / 2, s * (wid / 2 - SHAFT)); lc.inner.add(g);
      }
      const coils = []; for (const s of [-1, 1]) for (let x = x0 + 8; x < xEnd - 4; x += 8.4) coils.push(mat4(x, 1.2, s * (wid / 2 - SHAFT / 2), 0, 7.6, 3.6, .7));
      place(lc, "dcc", P.cube, coils, { mat: M.coil, foot: [8, 4], h: 5, y: .9 });
      const order = ["euv", "duv", "track", "etch", "epi", "film", "diff", "imp", "cmp", "wet", "met"];
      const size = { euv: [12.6, 5], duv: [8.4, 4], track: [6.4, 3.4], etch: [4.8, 4.2], epi: [4.8, 4.2], film: [4.8, 4.2], diff: [3.4, 6.2], imp: [7.4, 4.6], cmp: [5.4, 4.4], wet: [8.4, 3.8], met: [3.6, 3.4] };
      const zMax = wid / 2 - SHAFT - 5, zMin = 5.5, span0 = used - 16, need = order.map(k => (fl.tools[k] || 0) * (size[k][0] + 3.2) * (size[k][1] + 2.6)), total = need.reduce((a, b) => a + b, 0) || 1;
      // 每一區沿長度方向分到的寬度：依所需面積比例，但至少放得下一台；最後整體縮放到剛好排滿
      const raw = order.map((k, i) => (fl.tools[k] ? Math.max(size[k][0] + 3.2, span0 * need[i] / total) : 0)), fit = span0 / (raw.reduce((a, b) => a + b, 0) || 1);
      let x = x0 + 8, lithoEnd = x; const lines = new Mesher();
      order.forEach((k, oi) => {
        const count = fl.tools[k] || 0; if (!count) return;
        const span = raw[oi] * fit, [tw, td] = size[k], rows = Math.max(1, Math.floor((zMax - zMin) / (td + 2.6))) * 2, nc = Math.ceil(count / rows), px0 = span / nc, pz0 = (zMax - zMin) / (rows / 2), list = [], pos = [];
        for (let i = 0; i < count; i++) {
          const c = Math.floor(i / rows), rr = i % rows, side = rr % 2 ? 1 : -1, zi = Math.floor(rr / 2), px = x + px0 * (c + .5), pz = side * (zMin + pz0 * (zi + .5));
          list.push(mat4(px, .8, pz, side > 0 ? Math.PI : 0, Math.min(1, px0 / (tw + .5)), 1, Math.min(1, pz0 / (td + .5)))); pos.push([px, pz]);   // 正面朝向中央走道；放不下就縮小
        }
        toolPos[k] = pos; place(lc, k, P[k], list, { foot: [tw + 1.2, td + 1.2], h: 5 });
        if (oi) lines.box(x, .84, 0, .35, .04, wid - 2 * SHAFT - 2, C.mid);
        x += span; if (k === "track") lithoEnd = x;
      });
      lc.lithoEnd = lithoEnd; addMesher(lc, lines);
      lc.inner.add(plane(Math.max(1, lithoEnd - x0 - 8), wid - 2 * SHAFT - 1, clipMat(M.yellow), (lithoEnd + x0 + 8) / 2, .87, 0));
      if (len - used > 8) {                                           // 上層還沒用到的空間
        lc.inner.add(plane(len - used - 6, wid - 2 * SHAFT - 4, clipMat(M.reserve), (xEnd + len / 2) / 2, .88, 0)); lc.reserveX = (xEnd + len / 2) / 2;
      }
      const rails = new Mesher(); for (const z of [-2.2, 2.2]) rails.box((x0 + xEnd) / 2, h - .9, z, used - 16, .16, .3, C.mid); for (let q = x0 + 14; q < xEnd - 8; q += 20) for (const s of [-1, 1]) rails.box(q, h - .9, s * (zMax + 2.2) / 2, .14, .14, zMax - 2.2, C.mid); addMesher(lc, rails);
      const oht = [], ppl = []; for (let i = 0; i < 40 * used / len; i++) { oht.push(mat4(x0 + 12 + r() * (used - 24), h - 1.5, r() < .5 ? -2.2 : 2.2)); ppl.push(mat4(x0 + 12 + r() * (used - 24), .8, (r() - .5) * 8, r() * 6)); }
      for (const [g, a] of [[P.oht, oht], [P.person, ppl]]) { const im = instanced(g, metal, a, { cast: false, receive: false }); im.userData.deco = true; lc.inner.add(im); }
    }
    {   // Clean SubFab：真空泵與尾氣處理，放在對應機台的正下方
      const h = HEIGHT.csub; columns(ls, h); const tag = {}, vac = [], ab = [];
      for (const k of ["etch", "epi", "film", "diff", "imp"]) for (const p of toolPos[k] || []) { vac.push([...p, k]); if (k !== "imp") ab.push([...p, k]); }
      const spread = (n, src, fn) => { const out = [], z = []; for (let i = 0; i < n && src.length; i++) { const t = src[i % src.length]; out.push(fn(t, Math.floor(i / src.length))); z.push(t[2] + (t[1] > 0 ? "b" : "a")); } return [out, z]; };
      const [pl, pz] = spread(fl.dryPumps, vac, (t, k) => mat4(t[0] - 1.5 + (k % 3) * 1, 0, t[1] - 1 + Math.floor(k / 3) * 1.5, 0)), [al, az] = spread(fl.abatement, ab, (t, k) => mat4(t[0] + 1.9, 0, t[1] + .2 + k * 1.7, 0));
      place(ls, "pump", P.pump, pl, { foot: [2.4, 3], h: 2.6, y: .1, zone: i => pz[i] }); place(ls, "abate", P.abate, al, { foot: [2.2, 2.4], h: 4, y: .1, zone: i => az[i] });
      const d = new Mesher(); for (let x = x0 + 14; x < xEnd - 8; x += 22) d.bev(x, h - 1.5, 0, 1.4, 1, wid - 30, C.steel, .15); d.bev((x0 + xEnd) / 2, h - 1.5, wid / 2 - 12, used - 20, 1.3, 1.8, C.steel, .15); for (const z of [-30, -27, 26, 29]) d.cyl((x0 + xEnd) / 2, h - 2.6, z, .22, used - 24, C.chw, "x", 8); addMesher(ls, d); void tag;
    }
    {   // 天花板夾層：格柵、FFU、桁架
      const pitch = 1.2, grid = plane(len - 2, wid - 2 * SHAFT, clipMat(M.ceil), 0, .05, 0); lp.inner.add(grid);
      // 依 1.2 m 的格位擺 FFU：黃光區與其餘區域各依覆蓋率挑格位，直到數量等於模型算出的台數
      const fx = x0 + 2, fz = -(wid / 2 - SHAFT) + 1, nx = Math.floor((used - 4) / pitch), nz = Math.floor((wid - 2 * SHAFT - 2) / pitch), litho = [], other = [], cells = [];
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) (fx + i * pitch < lc.lithoEnd ? litho : other).push([i, j]);
      const wantL = Math.min(litho.length, Math.round(fl.ffuLitho)), wantO = Math.min(other.length, Math.max(0, fl.ffu - wantL));
      const pick = (src, want) => { if (!want) return; const q = src.length / want; for (let n = 0; n < want; n++) cells.push(src[Math.min(src.length - 1, Math.floor(n * q + (n * 7 % 5) * .13))]); };
      pick(litho, wantL); pick(other, wantO);
      const im = place(lp, "ffu", P.ffu, cells.map(([i, j]) => mat4(fx + i * pitch + .6, .06, fz + j * pitch + .6)), { mat: M.ffu, cast: false, foot: [1.2, 1.2], h: 3.4, y: .5, zone: () => "a" });
      im.userData.noPick = true; grid.userData.eq = "ffu"; grid.userData.level = lp.id; lp.equip.ffu.proxy = grid;      // 近兩萬台逐一判斷太慢，點選改成判斷整面天花板
      const tr = []; for (let x = -len / 2 + 9; x < len / 2; x += 12) tr.push(mat4(x, HEIGHT.plenum - 1.5, 0, 0, .35, .7, wid - 2)); const ti = instanced(P.cube, clipMat(M.truss), tr, { cast: false, receive: false }); ti.userData.deco = true; lp.inner.add(ti);
    }
  }

  // ----- 機械層：外氣空調箱沿兩側長邊排列，進氣端朝外牆的百葉 -----
  {
    // 一排放不下時往內再排一排；所有機組的進氣端都朝外牆
    const lv = at("mech"), n = info.mau, per = Math.ceil(n / 2), rows = Math.min(4, Math.ceil(per * 5.4 / (len - 24))), cols = Math.ceil(per / rows), pitch = Math.min(18, (len - 24) / cols), a = [], tint = [], sx = Math.min(1, pitch / 5.2), DEEP = 20;
    for (let i = 0; i < n; i++) { const side = i % 2 ? 1 : -1, k = Math.floor(i / 2), c = k % cols, r0 = Math.floor(k / cols); a.push(mat4(-(cols - 1) * pitch / 2 + c * pitch, 0, side * (wid / 2 - 10 - r0 * DEEP), side > 0 ? 0 : Math.PI, sx, 1, 1)); tint.push(i >= n - info.mauStandby ? new T.Color(.5, .53, .57) : new T.Color(1, 1, 1)); }
    place(lv, "mau", P.mau, a, { colors: tint, foot: [Math.min(7, pitch), 18], h: 7, y: .1 });
    const m = new Mesher(), off0 = 19 + (rows - 1) * DEEP, duct = wid / 2 - off0 - 7; for (const s of [-1, 1]) { for (const o of [0, 1.4]) m.cyl(0, 6.4, s * (wid / 2 - off0 - o), .45, len - 24, C.chw, "x", 12); m.bev(0, 2, s * duct, len - 30, 2.6, 3.4, C.steel, .3); for (let k = 0; k < cols; k++) m.bev(-(cols - 1) * pitch / 2 + k * pitch, 1.8, s * (duct + 5), Math.min(2.2, pitch * .5), 1.8, 7, C.steel, .2); }
    const cross = Math.max(3, Math.round(len / 36)); for (let i = 0; i < cross; i++) m.bev(-len / 2 + len / cross * (i + .5), 1.8, 0, 3, 2, duct * 2, C.pale, .3);       // 送往各區的送風主管
    // 42.6～51.1 m 這一層主要給管線走：中央是多排沿長向的管架，上下兩層
    const bays = Math.max(2, Math.round((duct - 8) * 2 / 22)), rack = [[C.chw, .55], [C.chw, .55], [C.white, .45], [C.steel, .7], [C.yellow, .3], [C.air, .4], [C.white, .3]];
    for (let b = 0; b < bays; b++) { const z0 = -(duct - 8) + (duct - 8) * 2 / bays * (b + .5);
      rack.forEach(([c, rad], i) => { m.cyl(0, 5.2 + rad, z0 - 5.4 + i * 1.8, rad, len - 24, c, "x", 10); if (i % 2 === b % 2) m.cyl(0, 7 + rad * .8, z0 - 5.4 + i * 1.8, rad * .8, len - 24, rack[(i + 3) % 7][0], "x", 10); });
      for (let x = -len / 2 + 18; x < len / 2 - 12; x += 12) { m.box(x, 5.05, z0, .3, .3, 13.4, C.mid); m.box(x, 6.85, z0, .3, .25, 13.4, C.mid); for (const k of [-1, 1]) m.box(x, 4, z0 + k * 6.6, .3, 8, .3, C.mid); } }
    addMesher(lv, m, true);
  }

  // ----- 屋頂：排氣洗滌塔與煙囪 -----
  {
    const lv = at("roof"), sl = scrubMats(info.scrubbers, len, 0), a = sl.map(([x, yy, z, ry]) => mat4(x, yy, z, ry)); place(lv, "scrub", P.scrub, a, { colors: a.map((_, i) => i >= a.length - (info.scrubberStandby || 0) ? new T.Color(.5, .53, .57) : new T.Color(1, 1, 1)), foot: [10, 6], h: 14, y: .1, zone: () => "a" });      // 灰色的是備機
    a.filter((_, i) => i % Math.max(6, Math.round(a.length / 9)) === 2).forEach(mx => plumes.push({ local: new T.Vector3(3.4, 17, 0).applyMatrix4(mx), parent: lv.group, small: true }));
    const m = new Mesher(); roofDeck(m, len, wid, 0, scrubHalf(sl), doorOf(f, cubPlan(f, info), info.plan).sz); addMesher(lv, m, true);
  }

  // ----- 廠務棟：機房（冰水主機、泵）與屋頂（冷卻水塔） -----
  const cp = cubPlan(f, info), cc = f.toWorld(cp.x, cp.z), cubLen = cp.len, cubWid = cp.wid, cubH = cp.H;
  cubGroup = new T.Group(); cubGroup.position.set(cc[0], 0, -cc[1]); cubGroup.rotation.y = f.ang + cp.ry; scene.add(cubGroup);
  const mkCub = (id, yy, h, index) => { const group = new T.Group(), inner = new T.Group(); group.position.y = yy; group.add(inner); cubGroup.add(group); const lv = { id, kind: id, st: 0, group, inner, baseY: yy, index, h, equip: {}, len: cubLen, wid: cubWid, cub: true }; const hh = h || 12, hit = new T.Mesh(new T.BoxGeometry(cubLen, hh, cubWid), M.hit); hit.position.y = hh / 2; hit.userData.level = id; group.add(hit); lv.hit = hit; levels.push(lv); return lv; };
  const pumpRoom = mkCub("cubpump", 0, CUB_FLOOR, 0), room = mkCub("cub", CUB_FLOOR, CUB_FLOOR, 1), top = mkCub("cubroof", cubH, 0, 2);
  pumpRoom.shell = cubExterior(cp, clipMat, false); pumpRoom.group.add(pumpRoom.shell);
  {
    for (const l of [pumpRoom, room]) l.inner.add(slab(concrete, 0, cubLen, cubWid, .6));
    const total = info.lowN + info.medN, per = Math.ceil(total / 2), pitch = Math.min(7.6, (cubLen - 6) / per), sx = Math.min(1, pitch / 4.2), low = [], med = [], lowC = [], medC = [], zr = Math.min(11, cubWid * .19), grey = new T.Color(.5, .53, .57), white = new T.Color(1, 1, 1);
    for (let i = 0; i < total; i++) {                               // 2 樓：低溫在一端、中溫接在後面，前後兩排；備援機是灰色
      const mx = mat4(-(per - 1) * pitch / 2 + Math.floor(i / 2) * pitch, 0, (i % 2 ? 1 : -1) * zr, i % 2 ? 0 : Math.PI, sx, 1, 1);
      if (i < info.lowN) { low.push(mx); lowC.push(i >= info.lowN - info.chillerStandby ? grey : white); } else { med.push(mx); medC.push(i >= total - info.chillerStandby ? grey : white); }
    }
    place(room, "chLow", P.chiller, low, { colors: lowC, foot: [4.8, 8], h: 4.4, y: .1, zone: () => "a" }); place(room, "chMed", P.chiller, med, { colors: medC, foot: [4.8, 8], h: 4.4, y: .1, zone: () => "a" });
    // 1 樓：冰水泵與冷卻水泵各佔一半，配電盤沿長邊（示意）
    const half = cubLen / 2 - 8, bank = (n, side) => { const pc = Math.max(1, Math.floor(half / 4.6)), rowsP = Math.ceil(n / pc), pz = Math.min(5, (cubWid - 22) / rowsP), a = []; for (let i = 0; i < n; i++) a.push(mat4(side * (6 + (i % pc + .5) * half / pc), 0, -cubWid / 2 + 8 + (Math.floor(i / pc) + .5) * pz, Math.PI / 2, 1.25, 1.25, 1.25)); return a; };
    place(pumpRoom, "chwp", P.bpump, bank(info.chwPumps, -1), { foot: [4, 3.4], h: 3, y: .1, zone: () => "a" }); place(pumpRoom, "cwp", P.bpump, bank(info.cwPumps, 1), { foot: [4, 3.4], h: 3, y: .1, zone: () => "a" });
    const boards = []; for (let x = -cubLen / 2 + 8; x < cubLen / 2 - 6; x += 5.6) boards.push(mat4(x, 0, cubWid / 2 - 5, 0, 5, 3, 1.8)); place(pumpRoom, "gear", P.cube, boards, { mat: M.gear, foot: [5.6, 3], h: 3.6, y: .1, zone: () => "a" });
    const m1 = new Mesher(), m = new Mesher(), hz = cubWid / 2 - 5, yh = CUB_FLOOR - 3.4;
    for (const [z, c, rad] of [[-hz, C.chw, .8], [-hz + 3, C.chw, .8], [hz, C.cw, .9], [hz - 3.4, C.cw, .9]]) { m.cyl(0, yh, z, rad, cubLen - 12, c, "x", 14); for (let x = -cubLen / 2 + 10; x < cubLen / 2 - 6; x += 14) { m.box(x, yh + 1.1, z, .3, .3, 2.4, C.mid); m.cyl(x, yh / 2 + 1.2, z + Math.sign(-z) * 1.4, .25, yh - 2.6, c, "y", 8); } }
    for (const [x, c] of [[-half / 2 - 6, C.chw], [half / 2 + 6, C.cw]]) for (const z of [-cubWid * .28, 0]) m1.cyl(x, yh, z, .7, half, c, "x", 14);
    for (const q of [m1, m]) for (let x = -cubLen / 2 + 8; x < cubLen / 2 - 2; x += 14) for (const z of [-cubWid / 2 + 1.4, 0, cubWid / 2 - 1.4]) q.box(x, CUB_FLOOR / 2, z, .6, CUB_FLOOR, .6, C.steel);
    addMesher(pumpRoom, m1); addMesher(room, m);
    room.rack = pipeBridge(cp, info.plan, off, metal); const holder = new T.Group(); holder.position.set(f.cx, 0, -f.cy); holder.rotation.y = f.ang; holder.add(room.rack); cubGroup.userData.rack = holder; cubGroup.attach(holder);
    const rf = slab(clipMat(M.roof), .3, cubLen, cubWid, .6); top.inner.add(rf);
    const tw = towerMats(cp, info.towers, info.towerStandby, .3); place(top, "tower", P.tower, tw.list.map(([x, yy, z, s]) => mat4(x, yy, z, 0, s, s, s)), { colors: tw.colors, foot: [cp.cell + 1, cp.cell + 1], h: 15, y: .4, zone: () => "a" });
    tw.list.forEach(([x, , z, s], i) => { if (i % 3 === 0 && i < info.towers - info.towerStandby) plumes.push({ local: new T.Vector3(x, 12.5 * s, z), parent: top.group }); });
    const pm = new Mesher(); for (const s of [-1, 1]) pm.cyl(0, 1, s * (cubWid / 2 - 1.6), .6, cubLen - 8, C.cw, "x", 12); addMesher(top, pm, true);
  }
  SITE.fabDims = { len, wid, storeys, totalH: H, cubLen, cubWid, cubH, bridgeClear: BAR_CLEAR };
  SITE.home = { fab: fabGroup.position.clone(), cub: cubGroup.position.clone(), cubRy: cubGroup.rotation.y };
}

/* ---------- 樓層與設備的標籤 ---------- */
function applyLabels(info) {
  labels = labels.filter(l => { if (l.kind === "level" || l.kind === "eq") { l.el.remove(); return false; } return true; });
  for (const l of levels) {
    const t = (info.labels || {})[l.id]; if (t) {
      const el = addLabel("", null, "level"); el.append(Object.assign(document.createElement("small"), { textContent: t[0] }), Object.assign(document.createElement("b"), { textContent: t[1] }));
      Object.assign(labels[labels.length - 1], { level: l, local: new T.Vector3(-l.len / 2 - 3, Math.max(l.h, 4) / 2, l.wid / 2) });
      el.addEventListener("click", () => select(l.id, null, true));
    }
    let i = 0;
    for (const [key, e] of Object.entries(l.equip)) {
      const q = ((info.equip || {})[l.id] || {})[key]; if (!q) continue;
      const el = addLabel("", null, "eq"); el.append(document.createTextNode(q[0]), Object.assign(document.createElement("b"), { textContent: q[1] })); e.name = q[0]; e.qty = q[1];
      const zs = Object.values(e.zones), x = (Math.min(...zs.map(z => z[0])) + Math.max(...zs.map(z => z[1]))) / 2, z = Object.keys(e.zones).length === 1 ? (zs[0][2] + zs[0][3]) / 2 : (i % 2 ? 1 : -1) * l.wid * (i % 4 < 2 ? .4 : .24);
      Object.assign(labels[labels.length - 1], { level: l, key, local: new T.Vector3(x, e.h + 2, key === "dcc" ? l.wid / 2 - 3 : z) });
      el.addEventListener("click", () => select(l.id, S.eq === key ? null : key, true)); i++;
    }
  }
}

/* ---------- 分層展開、剖面、選取 ---------- */
// 展開時排成往右上走的階梯：每一層比下一層多往右、往後、往上一點，每層的設備都看得到
function stairStep() { const n = levels.filter(l => !l.cub).length - 1, k = Math.pow(5 / Math.max(5, n), .6); return { x: Math.max(130, S_LEN() * .8) * k, y: 54 * k, z: -42 * k, n }; }
// 廠務棟在展示台上的位置：階梯右下方的空位
const cubStage = (s, d) => new T.Vector3(s.x * .5 + 30 + d.cubLen / 2, 0, d.wid / 2 - d.cubWid / 2 - 8).applyAxisAngle(UPV, SITE.p1.ang).add(SITE.home.fab);
const S_LEN = () => (SITE.fabDims ? SITE.fabDims.len : 250);
function levelOffset(l, t) {
  if (l.cub) return new T.Vector3(l.index * (l.len + 34) * t, l.baseY * (1 - t) + l.index * 10 * t, -l.index * 14 * t);
  const s = stairStep(); return new T.Vector3((l.index - s.n / 2) * s.x * t, l.baseY + l.index * s.y * t, l.index * s.z * t);
}
function applyExplode() {
  const t = S.explode;
  for (const l of levels) l.group.position.copy(levelOffset(l, t));
  if (S.mode === "explode" && SITE.home) {                            // 展示台上：廠務棟移到階梯的右下方
    const s = stairStep(), d = SITE.fabDims, p = cubStage(s, d);
    cubGroup.position.lerpVectors(SITE.home.cub, p, t);
  } else if (SITE.home) cubGroup.position.copy(SITE.home.cub);
  applyVisibility();
}
function applyClip() {
  if (!clipPlane || !SITE || !SITE.fabDims) return;
  const f = SITE.p1, wid = SITE.fabDims.wid, t = S.cut;
  // 裁切平面垂直於建築的寬度方向；t = 0 時在建築之外（不裁切），t = 1 時裁到 cutPos 的位置
  const n = new T.Vector3(Math.sin(f.ang), 0, Math.cos(f.ang)).negate();                  // 局部 +Z 的反方向（指向建築內）
  const cutAt = t < .001 ? 1e6 : lerp(wid / 2 + 140, wid / 2 - wid * S.cutPos, t);
  clipPlane.setFromNormalAndCoplanarPoint(n, SITE.home.fab.clone().addScaledVector(n, -cutAt));
  applyVisibility();
}
// 哪些東西現在該畫出來，集中在這裡決定
function applyVisibility() {
  const stage = S.mode === "explode", open = S.explode > .02, inside = stage || S.cut > .01, focus = stage && S.selected;
  envGroup.visible = dome.visible = !stage; if (campusGroup) campusGroup.visible = !stage; stageGroup.visible = stage;
  if (nearGroup) nearGroup.visible = S.cut < .01;
  if (cubGroup) cubGroup.visible = S.cut < .99;                     // 剖面時廠務棟整棟在切面前方，不必畫
  if (shellP1) shellP1.visible = !open && !focus;
  for (const l of levels) {
    const show = !focus || l.id === S.selected;
    l.group.visible = show;
    l.inner.visible = l.kind === "roof" || l.kind === "cubroof" || inside;       // 建築封閉時不畫室內，省下大量三角形
    if (l.shell) l.shell.visible = !open && !focus;
    if (l.rack) l.rack.visible = !stage;
    // 室內地板只在展示台上接收陰影：剖面時屋頂會擋住陽光，整層會太暗；樓板在展示台上不投影，免得互相遮出黑塊
    l.inner.traverse(o => { if (o.userData.floor) o.receiveShadow = stage ? Boolean(focus) : l.kind === "roof" || l.kind === "cubroof"; if (o.userData.slab) o.castShadow = !stage; });
  }
  for (const l of labels) if (l.kind === "eq") l.on = focus && l.level.id === S.selected;
  scene.background = stage ? bgStage : bgOutdoor; scene.fog = stage ? fogStage : fogOutdoor; scene.environment = stage ? envStage : envOutdoor;
  if (sun) { hemi.intensity = stage ? .15 : .34; sun.intensity = stage ? 1.5 : 2.2; sun.color.copy(col(stage ? 0xffffff : 0xffe6c2)); rim.intensity = stage ? .9 : 0; }
  fitShadow(stage ? "stage" : S.cut > .01 || S.mode === "fab" || S.mode === "cut" ? "fab" : "site");
  if (compassEl) compassEl.hidden = stage; labelLayer.classList.toggle("stage", stage);
  clipMat(M.concrete).color.setScalar(stage ? .3 : 1); clipMat(M.raised).color.setScalar(stage ? .3 : 1); clipMat(M.roof).color.setScalar(stage ? .32 : 1); clipMat(M.ceil).color.setScalar(stage ? .75 : 1); for (const q of [M.concrete, M.raised, M.roof]) clipMat(q).envMapIntensity = stage ? .45 : 1;      // 展示台上樓板調暗，設備才突出
  S.dirty = S.shadowDirty = true;
}
// 陰影貼圖的範圍越小越清晰，所以依視角切換
function fitShadow(kind) {
  const f = SITE.p1, half = kind === "site" ? 820 : kind === "fab" ? 330 : 760, c = kind === "site" ? [SITE.cx, -SITE.cy] : [f.cx, -f.cy], sc = sun.shadow.camera;
  sun.target.position.set(c[0], 0, c[1]); sun.target.updateMatrixWorld();
  const d = kind === "stage" ? new T.Vector3(-.35, 1, .35).applyAxisAngle(UPV, f.ang) : S.cut > .01 ? new T.Vector3(1750, 1900, 620) : new T.Vector3(-1850, 1800, -780);      // 戶外是夏季下午的西北西側日照，大門那一面才是亮的；剖面從南側看，維持原本的方向
  sun.position.copy(sun.target.position).add(d.normalize().multiplyScalar(2800));
  if (sc.right !== half) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.near = 600; sc.far = 5000; sc.updateProjectionMatrix(); }
}
const UPV = new T.Vector3(0, 1, 0);

// 選到的設備：模型發亮、其他設備變暗，擺放範圍用地面光塊、亮邊框與光幕標出來
function clearZones() { if (zoneGroup) { zoneGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); }); if (zoneGroup.parent) zoneGroup.parent.remove(zoneGroup); zoneGroup = null; } }
function applySelection() {
  clearZones();
  const lv = levels.find(l => l.id === S.selected), eq = lv && S.eq && lv.equip[S.eq] ? S.eq : null;
  for (const l of levels) for (const [key, e] of Object.entries(l.equip)) for (const m of e.meshes) { m.material = !eq || l !== lv ? m.userData.mat : variant(m.userData.mat, key === eq ? "hi" : "dim"); }
  if (lv && !(S.mode === "explode" && !eq)) {
    zoneGroup = new T.Group(); zoneGroup.userData.zones = 0; lv.group.add(zoneGroup);
    const frame = (x0, x1, z0, z1, y, w, mat) => { for (const [cx, cz, sx, sz] of [[(x0 + x1) / 2, z0, x1 - x0 + w, w], [(x0 + x1) / 2, z1, x1 - x0 + w, w], [x0, (z0 + z1) / 2, w, z1 - z0], [x1, (z0 + z1) / 2, w, z1 - z0]]) { const b = new T.Mesh(new T.BoxGeometry(sx, w * .5, sz), mat); b.position.set(cx, y, cz); zoneGroup.add(b); } };
    if (eq) for (const q of Object.values(lv.equip[eq].zones)) {
      const e = lv.equip[eq], [x0, x1, z0, z1] = [q[0] - .6, q[1] + .6, q[2] - .6, q[3] + .6], h = e.h + 2.5; zoneGroup.userData.zones++;
      const fill = new T.Mesh(new T.PlaneGeometry(x1 - x0, z1 - z0), M.zoneFill); fill.rotation.x = -Math.PI / 2; fill.position.set((x0 + x1) / 2, e.y + .08, (z0 + z1) / 2); zoneGroup.add(fill);
      frame(x0, x1, z0, z1, e.y + .2, .7, M.zoneEdge);
      for (const [w, px, pz, ry] of [[x1 - x0, (x0 + x1) / 2, z1, 0], [x1 - x0, (x0 + x1) / 2, z0, 0], [z1 - z0, x1, (z0 + z1) / 2, Math.PI / 2], [z1 - z0, x0, (z0 + z1) / 2, Math.PI / 2]]) { const c = new T.Mesh(new T.PlaneGeometry(w, h), M.zoneCurtain); c.position.set(px, e.y + h / 2, pz); c.rotation.y = ry; c.renderOrder = 4; zoneGroup.add(c); }
    } else frame(-lv.len / 2 - 1, lv.len / 2 + 1, -lv.wid / 2 - 1, lv.wid / 2 + 1, .3, .9, M.zoneEdge);      // 剖面時只框出樓層
  }
  for (const l of labels) if (l.kind === "eq") { l.el.classList.toggle("on", l.level === lv && l.key === eq); l.el.classList.toggle("off", Boolean(eq) && l.key !== eq); }
  applyVisibility();
}

/* ---------- 標籤（HTML，疊在畫面上） ---------- */
function addLabel(text, pos, kind) {
  const el = document.createElement(kind === "eq" || kind === "level" ? "button" : "div"); if (el.type) el.type = "button"; el.className = "f3-label f3-" + kind; el.textContent = text; labelLayer.append(el);
  labels.push({ el, pos, kind }); return el;
}
const _v = new T.Vector3();
function updateLabels() {
  const w = host.clientWidth, h = host.clientHeight, stage = S.mode === "explode", showLevels = (stage && S.explode > .5 && !S.selected) || S.cut > .5;
  const upper = l => l.level.id === "cubroof" || l.level.id === "cubpump";        // 廠務棟三層並排，頭尾兩層的標籤放上方，才不會互相推擠
  const tall = l => l.el.offsetHeight || 24;                                     // 字級跟著視窗縮放，避讓距離用實際高度算
  labelLayer.classList.toggle("cut", S.cut > .5 && !stage);
  for (const l of labels) {
    let show = true;
    if (l.kind === "level") {
      show = showLevels && !(l.level.cub && S.cut > .5);                       // 剖面時廠務棟被切掉，標籤一起收起來
      if (show) { if (stage) { if (upper(l)) _v.set(0, 12, -l.level.wid / 2); else _v.set(0, 0, l.level.wid / 2 + 4); } else _v.copy(l.local); if (S.cut > .5) _v.z = lerp(l.local.z, SITE.fabDims.wid / 2 - SITE.fabDims.wid * S.cutPos + 1, S.cut); l.level.group.localToWorld(_v); }
    } else if (l.kind === "eq") { show = l.on; if (show) { _v.copy(l.local); l.level.group.localToWorld(_v); } }
    else { _v.copy(l.pos); show = !stage && S.cut < .5; if (l.kind === "mark") show = show && Math.hypot(_v.x - camera.position.x, _v.z - camera.position.z) < (S.radius < 700 ? 1500 : 4200); if (l.kind === "fab") show = show && S.radius > 560; }
    if (show) { _v.project(camera); show = _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1; }
    if (show) { l.el.style.display = ""; l.sx = (_v.x + 1) / 2 * w; l.sy = (1 - _v.y) / 2 * h - (stage && l.kind === "level" && upper(l) ? tall(l) + 8 : 0); } else l.el.style.display = "none";
    l.shown = show;
  }
  const side = host.parentElement.querySelector(".hs-side"), lim = S.panel && side && side.offsetLeft > w * .5 ? side.offsetLeft - 10 : 1e9;      // 地標快被右邊的數字卡蓋住時往左移
  for (const l of labels) if (l.kind === "mark" && l.shown) { const over = l.sx + (l.bw || (l.bw = l.el.offsetWidth || 100)) / 2 - lim; if (over > 0 && over < 170) l.sx -= over; }
  if (!stage && S.cut < .5) {  // 地標與廠房、風向標籤太近時往上錯開，廠房標籤的位置優先
    const done = labels.filter(l => l.shown && l.kind === "fab"); for (const l of done) l.bw = l.el.offsetWidth || 60;
    for (const l of labels.filter(q => q.kind === "mark" && q.shown).sort((a, b) => b.sy - a.sy)) { const bw = l.bw || (l.bw = l.el.offsetWidth || 100); for (let k = 0; k < 8; k++) { const c = done.find(d => Math.abs(d.sx - l.sx) < (d.bw + bw) / 2 + 4 && Math.abs(d.sy - l.sy) < (tall(d) + tall(l)) / 2 + 4); if (!c) break; l.sy = c.sy - (tall(c) + tall(l)) / 2 - 5; } done.push(l); }
  }
  if (stage) {                 // 展開：樓層多的時候標籤往下錯開
    const done = []; for (const l of labels.filter(q => q.kind === "level" && q.shown).sort((a, b) => a.sy - b.sy)) { const bw = l.bw || (l.bw = l.el.offsetWidth || 150); for (let k = 0; k < 9; k++) { const c = done.find(d => Math.abs(d.sx - l.sx) < (d.bw + bw) / 2 + 6 && Math.abs(d.sy - l.sy) < tall(d) + 3); if (!c) break; l.sy = c.sy + tall(c) + 4; } done.push(l); }
  }
  if (S.cut > .5 && !stage) {  // 剖面：每個標籤的高度就是那一層的中央，右端以引線接到樓層；只有實際間距放不下一行字時才微調
    const ls = labels.filter(q => q.kind === "level" && q.shown), z = SITE.fabDims.wid / 2 - SITE.fabDims.wid * S.cutPos, at = (l, y) => { _v.set(-l.level.len / 2, y, z); l.level.group.localToWorld(_v); _v.project(camera); return [(_v.x + 1) / 2 * w, (1 - _v.y) / 2 * h]; };
    for (const l of ls) { const lh = l.level.kind === "roof" ? 9 : l.level.h, [ex, my] = at(l, lh / 2); l.edge = ex; l.sy = l.trueY = my; l.botY = at(l, 0)[1]; l.topY = at(l, lh)[1]; }
    const col = Math.min(...ls.map(l => l.edge)) - 16; let last = 1e9;
    for (const l of ls.sort((a, b) => b.sy - a.sy)) { const bw = l.el.offsetWidth || 180; l.sx = Math.max(col, bw + 6); l.sy = Math.min(l.sy, last - tall(l) - 1); last = l.sy; l.el.style.setProperty("--lead", Math.max(6, l.edge - l.sx).toFixed(0) + "px"); }
  } else for (const l of labels) l.trueY = null;
  // 設備標籤彼此太近時往上錯開
  const eqs = labels.filter(l => l.kind === "eq" && l.shown).sort((a, b) => b.sy - a.sy), done = [];
  for (const l of eqs) { const bw = l.bw || (l.bw = l.el.offsetWidth || 110); for (let k = 0; k < 12; k++) { const c = done.find(d => Math.abs(d.sx - l.sx) < (d.bw + bw) / 2 + 4 && Math.abs(d.sy - l.sy) < tall(d) + 2); if (!c) break; l.sy = c.sy - tall(c) - 2.5; } done.push(l); }
  for (const l of labels) if (l.shown) l.el.style.transform = `translate(${l.sx.toFixed(1)}px, ${l.sy.toFixed(1)}px)`;
  if (compassEl && !compassEl.hidden) compassEl.style.setProperty("--a", (S.az / DEG).toFixed(1) + "deg");
}

/* ---------- 鏡頭 ---------- */
function placeCamera(c = camera, t = S.target, rad = S.radius, az = S.az, pol = S.pol) {
  const sp = Math.sin(pol);
  c.position.set(t.x + rad * sp * Math.sin(az), t.y + rad * Math.cos(pol), t.z + rad * sp * Math.cos(az)); c.lookAt(t);
  if (c === camera) { const near = clamp(rad * .03, 1, 40); if (Math.abs(near - c.near) > near * .05) { c.near = near; c.updateProjectionMatrix(); } c.updateMatrixWorld(); }
}
// 算出能把一組點剛好放進畫面的鏡頭位置；m 是上右下左要留白的比例（避開按鈕與資訊卡）
function fitView(points, az, pol, m) {
  const c = new T.PerspectiveCamera(camera.fov, camera.aspect, 1, 20000), t = points.reduce((s, p) => s.add(p), new T.Vector3()).multiplyScalar(1 / points.length); let rad = 1200;
  const right = new T.Vector3(Math.cos(az), 0, -Math.sin(az)), up = new T.Vector3(-Math.cos(pol) * Math.sin(az), Math.sin(pol), -Math.cos(pol) * Math.cos(az)), tan = Math.tan(camera.fov * DEG / 2);
  for (let k = 0; k < 48; k++) {                 // 每步只走一半：近處的點透視放大得快，一次走滿會來回震盪、停在偏遠的位置
    placeCamera(c, t, rad, az, pol); c.updateMatrixWorld(); let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of points) { _v.copy(p).project(c); x0 = Math.min(x0, _v.x); x1 = Math.max(x1, _v.x); y0 = Math.min(y0, _v.y); y1 = Math.max(y1, _v.y); }
    const ax0 = -1 + 2 * m[3], ax1 = 1 - 2 * m[1], ay0 = -1 + 2 * m[2], ay1 = 1 - 2 * m[0], s = Math.sqrt(Math.max((x1 - x0) / (ax1 - ax0), (y1 - y0) / (ay1 - ay0)));
    t.addScaledVector(right, ((x0 + x1) / 2 / s - (ax0 + ax1) / 2) * .5 * rad * s * tan * camera.aspect).addScaledVector(up, ((y0 + y1) / 2 / s - (ay0 + ay1) / 2) * .5 * rad * s * tan); rad *= s;
  }
  return { target: t, radius: rad, az, pol };
}
function levelCorners(l, t, headroom) {
  const o = levelOffset(l, t), out = [], g = l.cub ? cubGroup : fabGroup;
  let base = g.position; if (l.cub && t > .5) { const s = stairStep(), d = SITE.fabDims; base = cubStage(s, d); }
  for (const x of [-1, 1]) for (const z of [-1, 1]) for (const yy of [0, headroom]) out.push(new T.Vector3(x * l.len / 2, yy, z * l.wid / 2).add(o).applyAxisAngle(UPV, g.rotation.y).add(base));
  return out;
}
function flyTo(o, ms = 1400) {
  S.autoRotate = false;
  const from = { t: S.target.clone(), r: S.radius, az: S.az, pol: S.pol, ex: S.explode, cut: S.cut };
  let daz = (o.az ?? S.az) - S.az; daz = Math.atan2(Math.sin(daz), Math.cos(daz));
  const to = { t: o.target ? o.target.clone() : S.target.clone(), r: o.radius ?? S.radius, az: S.az + daz, pol: o.pol ?? S.pol, ex: o.explode ?? S.explode, cut: o.cut ?? S.cut };
  if (S.instant) {            // 不做動畫：直接套用目標狀態
    S.tween = null; S.target.copy(to.t); S.radius = to.r; S.az = to.az; S.pol = to.pol;
    if (S.explode !== to.ex) { S.explode = to.ex; applyExplode(); }
    if (S.cut !== to.cut) { S.cut = to.cut; applyClip(); }
    return;
  }
  S.tween = { from, to, start: performance.now(), ms };
}
function views() {
  const f = SITE.p1, d = SITE.fabDims || { len: 250, wid: 224, totalH: 34 }, az = f.ang;                // 鏡頭站在建築局部 +Z 那一側時的方位角
  const local = (x, y, z) => new T.Vector3(x, y, z).applyAxisAngle(UPV, f.ang).add(SITE.home ? SITE.home.fab : new T.Vector3(f.cx, 0, -f.cy));
  // 園區全景：使用者指定的開場構圖，從西北西往東南東看，五棟廠房、半屏山、高鐵與國道都在畫面裡。
  // 以 2.07 的寬高比為準；視窗比較窄時往後退，左右才不會被切掉
  const siteV = { target: new T.Vector3(-76, 0, 236), radius: 2569 * Math.max(1, 2.068 / camera.aspect), az: -107.9 * DEG, pol: 65.9 * DEG };
  const stairs = levels.flatMap(l => levelCorners(l, 1, 8)), exAz = az + 8 * DEG, exPol = 51 * DEG;
  return {
    site: { ...siteV, explode: 0, cut: 0 },
    // 單廠外觀：從西北側看，大門與廣場在前景，廠務棟和冷卻水塔從後方露出來；數字卡打開時右邊留白給它，收起時把廠房放大置中
    fab: { ...fitView([...levels.filter(l => l.id === "usub" || l.cub).flatMap(l => levelCorners(l, 0, l.cub ? 14 : d.totalH)), local(-d.len / 2 + 100, 0, -d.wid / 2 - 70), local(-d.len / 2, 0, -d.wid / 2 - 70)], az + 219 * DEG, 66 * DEG, S.panel ? [.1, .3, .08, .03] : [.1, .05, .08, .05]), explode: 0, cut: 0 },
    cut: { target: local(-d.len / 2 + 41 * d.totalH / 31.9, d.totalH * .66, 0), radius: 122 * d.totalH / 31.9, az: az - 9 * DEG, pol: 79 * DEG, explode: 0, cut: 1 },
    explode: { ...(stairs.length ? fitView(stairs, exAz, exPol, [.04, .03, .17, .15]) : siteV), explode: 1, cut: 0 }
  };
}
// 戶外與展示台之間用短暫的遮幕過場，換場景時才不會跳動
function withVeil(fn) {
  if (S.instant || !veilEl) { fn(); return; }
  veilEl.classList.add("on"); clearTimeout(S.veilT);
  S.veilT = setTimeout(() => { fn(); requestAnimationFrame(() => requestAnimationFrame(() => veilEl.classList.remove("on"))); }, 260);
}
function setView(name, ms) {
  const swap = (name === "explode") !== (S.mode === "explode"), go = () => {
    const leaving = S.mode === "explode" && name !== "explode", v0 = views()[name]; if (!v0) return;
    S.mode = name; S.selected = null; S.eq = null;
    if (swap && !S.instant) {        // 換場景後先站到目標角度附近，再開始移動
      S.tween = null; S.az = v0.az - (name === "explode" ? 14 : 8) * DEG; S.pol = v0.pol; S.radius = v0.radius * (name === "explode" ? .55 : 1.12); S.target.copy(name === "explode" ? SITE.home.fab.clone().setY(40) : v0.target);
      S.explode = 0; S.cut = leaving ? 0 : S.cut;
    }
    applyExplode(); applyClip(); applySelection(); flyTo(views()[name], ms || (name === "explode" ? 1700 : 1400));
  };
  if (!["site", "fab", "cut", "explode"].includes(name)) return;
  onView(name); if (S.selected || S.eq) onSelect(null, null);
  if (swap) withVeil(go); else go();
}
function focusLevel(id) {
  const l = levels.find(q => q.id === id); if (!l) return;
  flyTo(fitView(levelCorners(l, 1, 8), SITE.p1.ang + 17 * DEG, 46 * DEG, [.07, .31, .13, .16]), 1000);
}

// 往上或往下一層；還沒選樓層時從最上或最下開始
function stepLevel(d) { const i = levels.findIndex(l => l.id === S.selected), j = i < 0 ? (d > 0 ? 0 : levels.length - 1) : clamp(i + d, 0, levels.length - 1); if (levels[j]) select(levels[j].id, null, true); }

/* ---------- 滑鼠、觸控、鍵盤 ---------- */
function bindControls(dom) {
  let drag = null, moved = 0; const touches = new Map();
  const touch = () => { S.lastInput = performance.now(); S.dirty = true; };
  const stopAuto = () => { S.autoRotate = false; if (S.tween) { const b = S.tween.to; S.explode = b.ex; S.cut = b.cut; S.tween = null; applyExplode(); applyClip(); } touch(); };
  const rotate = (dx, dy) => { S.az -= dx * .0045; S.pol = clamp(S.pol - dy * .0045, 6 * DEG, 88 * DEG); touch(); };
  const pan = (dx, dy) => { const k = S.radius * .0012; S.target.addScaledVector(_v.set(Math.cos(S.az), 0, -Math.sin(S.az)), -dx * k).addScaledVector(_v.set(Math.sin(S.az), 0, Math.cos(S.az)), -dy * k); touch(); };
  const zoom = f => { S.radius = clamp(S.radius * f, 28, 5200); touch(); };
  dom.addEventListener("contextmenu", e => e.preventDefault());
  dom.addEventListener("pointerdown", e => {
    try { dom.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件沒有可捕捉的指標，略過 */ }
    stopAuto(); moved = 0; setHover(null);
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey, dist: 0 };
    if (touches.size === 2) { const [a, b] = [...touches.values()]; drag.dist = Math.hypot(a[0] - b[0], a[1] - b[1]); drag.mx = (a[0] + b[0]) / 2; drag.my = (a[1] + b[1]) / 2; }
  });
  dom.addEventListener("pointermove", e => {
    if (!drag) { if (e.pointerType !== "touch") S.hover = [e.clientX, e.clientY]; return; }
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2) {
      const [a, b] = [...touches.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (drag.dist) zoom(drag.dist / dist); pan(mx - drag.mx, my - drag.my); drag.dist = dist; drag.mx = mx; drag.my = my; moved += 10; return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    if (drag.pan) pan(dx, dy); else rotate(dx, dy);
  });
  const up = e => { touches.delete(e.pointerId); if (drag && moved < 5 && touches.size === 0 && e.type === "pointerup" && e.button === 0) pickAt(e.clientX, e.clientY); if (touches.size === 0) drag = null; };
  dom.addEventListener("pointerup", up); dom.addEventListener("pointercancel", up); dom.addEventListener("pointerleave", () => { S.hover = null; setHover(null); });
  dom.addEventListener("wheel", e => { e.preventDefault(); stopAuto(); zoom(Math.exp(e.deltaY * .0011)); }, { passive: false });
  dom.tabIndex = 0;
  dom.addEventListener("keydown", e => {
    const k = e.key; let used = true;
    if (k === "ArrowLeft") rotate(40, 0); else if (k === "ArrowRight") rotate(-40, 0); else if (k === "ArrowUp") rotate(0, 30); else if (k === "ArrowDown") rotate(0, -30);
    else if (k === "+" || k === "=") zoom(.85); else if (k === "-" || k === "_") zoom(1.18); else if ((k === "PageUp" || k === "PageDown") && S.mode === "explode") stepLevel(k === "PageUp" ? 1 : -1); else if (k === "Escape" && S.selected) select(S.eq ? S.selected : null, null, true); else used = false;
    if (used) { if (k !== "Escape" && !k.startsWith("Page")) stopAuto(); e.preventDefault(); }
  });
}
const ray = new T.Raycaster();
// 游標底下是什麼：設備優先，其次樓層，再來是建築
function probe(cx, cy) {
  const rect = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new T.Vector2((cx - rect.left) / rect.width * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1), camera);
  if (S.mode === "explode" || S.cut > .5) {
    const on = levels.filter(l => l.group.visible && !(l.cub && S.cut > .5)), objs = [];
    for (const l of on) for (const e of Object.values(l.equip)) { if (e.proxy) objs.push(e.proxy); else objs.push(...e.meshes); }
    const eq = ray.intersectObjects(objs, false).find(h => S.cut < .5 || clipPlane.distanceToPoint(h.point) > 0), lv = ray.intersectObjects(on.map(l => l.hit), false)[0];
    if (eq) return { level: eq.object.userData.level, eq: eq.object.userData.eq };
    return lv ? { level: lv.object.userData.level, eq: null } : null;
  }
  if (ray.intersectObjects(levels.map(l => l.hit), false).length) return { site: "P1" };
  return pickShells.length && ray.intersectObjects(pickShells, true).length ? { site: "other" } : null;
}
function pickAt(cx, cy) {
  const h = probe(cx, cy);
  if (S.mode === "site") { if (h) setView("fab"); return; }                      // 全景點廠房：靠近看
  if (S.mode === "fab") { if (h && h.site === "P1") setView("explode"); return; }  // 外觀再點一次：展開
  if (!h) { if (S.eq) select(S.selected, null, true); else if (S.selected) select(null, null, true); return; }
  if (h.eq) select(h.level, h.level === S.selected && h.eq === S.eq ? null : h.eq, true);
  else select(h.level, null, true);
}
function setHover(h) {
  const key = h ? (h.level || h.site) + "/" + (h.eq || "") : ""; if (key === S.hoverKey) return; S.hoverKey = key;
  renderer.domElement.style.cursor = h ? "pointer" : ""; const l = h && h.level && levels.find(q => q.id === h.level), e = l && h.eq && l.equip[h.eq];
  tipEl.hidden = !(e && e.name); if (e && e.name) { tipEl.replaceChildren(document.createTextNode(e.name), Object.assign(document.createElement("b"), { textContent: e.qty })); }
}
function select(id, eq, notify) {
  if (id && !levels.some(l => l.id === id)) return;
  const was = S.selected; S.selected = id || null; S.eq = id ? eq || null : null; applySelection();
  if (S.mode === "explode") { if (id && id !== was) focusLevel(id); else if (!id && was) flyTo(views().explode, 900); }
  if (notify) onSelect(S.selected, S.eq);
}

/* ============================================================
 * 後製：環境光遮蔽（角落與設備底部變暗，立體感主要來自這裡）、色調與暗角
 * ============================================================ */
function makePost() {
  if (!renderer.capabilities.isWebGL2) return null;
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2)), qs = new T.Scene(), qc = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false; qs.add(quad);
  const vs = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }";
  const common = "uniform sampler2D tDepth; uniform vec2 clip; uniform vec2 tanFov; varying vec2 vUv; float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return clip.x * clip.y / (clip.y - d * (clip.y - clip.x)); } vec3 vpos(vec2 uv){ float z = viewZ(uv); return vec3((uv * 2. - 1.) * tanFov * z, -z); }";
  const u = { tDepth: { value: null }, clip: { value: new T.Vector2(1, 1e4) }, tanFov: { value: new T.Vector2() }, texel: { value: new T.Vector2() }, radius: { value: 4 }, far: { value: 1e4 } };
  const ao = new T.ShaderMaterial({ uniforms: u, vertexShader: vs, depthTest: false, depthWrite: false, toneMapped: false, fragmentShader: common + `
    uniform vec2 texel; uniform float radius; uniform float far;
    void main(){
      vec3 p = vpos(vUv); float z = -p.z;
      if (z > far) { gl_FragColor = vec4(1., z, 0., 1.); return; }
      vec3 r = vpos(vUv + vec2(texel.x, 0.)) - p, l = p - vpos(vUv - vec2(texel.x, 0.)), t = vpos(vUv + vec2(0., texel.y)) - p, b = p - vpos(vUv - vec2(0., texel.y));
      vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(t.z) < abs(b.z) ? t : b));
      vec2 q = mod(floor(gl_FragCoord.xy), 4.); float rot = (q.x * 4. + q.y) * .3927 + q.y * 1.7, s = 0.;
      vec2 ss = min(vec2(radius / (z * tanFov.x), radius / (z * tanFov.y)) * .5, vec2(.09, .16));
      for (int i = 0; i < 12; i++) {
        float f = (float(i) + .5) / 12., a = float(i) * 2.39996 + rot; vec3 v = vpos(vUv + vec2(cos(a), sin(a)) * ss * sqrt(f)) - p;
        float vv = dot(v, v), k = max(0., 1. - vv / (radius * radius)); s += k * k * max(0., dot(v, n) - .0025 * z) / (sqrt(vv) + .02 * radius);
      }
      gl_FragColor = vec4(clamp(1. - s / 12. * 2.1, 0., 1.), z, 0., 1.);
    }` });
  const uf = { tColor: { value: null }, tAO: { value: null }, tDepth: u.tDepth, clip: u.clip, tanFov: u.tanFov, aoTexel: { value: new T.Vector2() }, amount: { value: .9 }, vignette: { value: .22 }, expo: { value: .5 } };
  const fin = new T.ShaderMaterial({ uniforms: uf, vertexShader: vs, toneMapped: false, depthTest: false, depthWrite: false, fragmentShader: common + `
    uniform sampler2D tColor, tAO; uniform vec2 aoTexel; uniform float amount, vignette, expo;
    // Khronos PBR Neutral 色調對應：一般亮度保持原色，只壓縮過亮的部分，白色設備才不會變灰
    vec3 neutral(vec3 c){ float x = min(c.r, min(c.g, c.b)), o = x < .08 ? x - 6.25 * x * x : .04; c -= o; float p = max(c.r, max(c.g, c.b)), s = .76; if (p < s) return c; float d = 1. - s, q = 1. - d * d / (p + d - s); c *= q / p; return mix(c, vec3(q), 1. - 1. / (.15 * (p - q) + 1.)); }
    void main(){
      vec3 c = texture2D(tColor, vUv).rgb; float z = viewZ(vUv), s = 0., w = 0.;
      if (amount > 0.) { for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) { vec4 a = texture2D(tAO, vUv + (vec2(float(x), float(y)) + .5) * aoTexel); float k = max(.001, 1. - abs(a.y - z) / (.02 * z + .3)); s += a.x * k; w += k; } float o = s / w; c *= mix(vec3(1.), mix(vec3(.13, .14, .17), vec3(1.), o), amount); }
      vec2 d = vUv - .5; c *= 1. - vignette * smoothstep(.16, .62, dot(d, d) * 1.5);
      float g = dot(c, vec3(.2126, .7152, .0722)); c = max(vec3(0.), mix(vec3(g), c, 1.06));
      gl_FragColor = vec4(neutral(c * expo), 1.);
      gl_FragColor = LinearTosRGB(gl_FragColor);
    }` });
  const copy = new T.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: vs, depthTest: false, depthWrite: false, toneMapped: false, fragmentShader: "uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }" });
  // 兩張畫布：靜止時用 4 倍抗鋸齒；移動中用沒有抗鋸齒的版本，內顯上快約三分之一
  let targets = null, aoRT = null, flat = null;      // flat：合成完的畫面（已轉成螢幕色彩）
  const makeTarget = (w, h, samples) => { const t = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, samples }); t.depthTexture = new T.DepthTexture(w, h, T.UnsignedIntType); return t; };
  return {
    size(w, h) {
      if (targets) { for (const t of targets) { t.depthTexture.dispose(); t.dispose(); } aoRT.dispose(); flat.dispose(); } S.lastMain = null; flat = new T.WebGLRenderTarget(w, h, { depthBuffer: false });
      targets = [makeTarget(w, h, 4), makeTarget(w, h, 0)];
      const aw = Math.max(1, w >> 1), ah = Math.max(1, h >> 1); aoRT = new T.WebGLRenderTarget(aw, ah, { type: T.HalfFloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false });
      u.texel.value.set(1 / w, 1 / h); uf.aoTexel.value.set(1 / aw, 1 / ah);
    },
    // reuse：鏡頭與場景都沒變，沿用上一張合成好的畫面，只更新空氣
    render(fast, reuse) {
      if (reuse && S.lastMain) { copy.uniforms.t.value = flat.texture; quad.material = copy; renderer.setRenderTarget(null); renderer.render(qs, qc); drawAir(S.lastMain.depthTexture, flat.width, flat.height); return; }
      const main = S.lastMain = targets[fast ? 1 : 0]; renderer.setRenderTarget(main); renderer.render(scene, camera); S.stats = { tris: renderer.info.render.triangles, calls: renderer.info.render.calls };
      const useAO = S.quality > 1; u.tDepth.value = main.depthTexture; u.clip.value.set(camera.near, camera.far); const t = Math.tan(camera.fov * DEG / 2); u.tanFov.value.set(t * camera.aspect, t); u.radius.value = clamp(S.radius * .016, 1.1, 18); u.far.value = Math.min(camera.far * .9, S.radius * 4);
      const auto = renderer.shadowMap.autoUpdate; renderer.shadowMap.needsUpdate = false;
      if (useAO) { quad.material = ao; renderer.setRenderTarget(aoRT); renderer.render(qs, qc); }
      uf.tColor.value = main.texture; uf.tAO.value = aoRT.texture; uf.amount.value = useAO ? .92 : 0; uf.vignette.value = S.mode === "explode" ? .16 : .16; uf.expo.value = S.mode === "explode" ? 1.12 : .86; quad.material = fin; renderer.setRenderTarget(flat); renderer.render(qs, qc); copy.uniforms.t.value = flat.texture; quad.material = copy; renderer.setRenderTarget(null); renderer.render(qs, qc); renderer.shadowMap.autoUpdate = auto; drawAir(main.depthTexture, flat.width, flat.height);
    }
  };
}
function draw(fast, reuse) {
  if (S.shadowDirty) { renderer.shadowMap.needsUpdate = true; S.shadowDirty = false; }          // 場景不動時沿用上一張陰影
  if (post) post.render(fast, reuse); else { renderer.render(scene, camera); drawAir(null, 1, 1); S.stats = { tris: renderer.info.render.triangles, calls: renderer.info.render.calls }; }
}
// 反射用的環境貼圖：戶外是天空與地面，展示台是幾片柔光箱
function makeEnvMaps() {
  const pm = new T.PMREMGenerator(renderer), build = fn => { const s = new T.Scene(); fn(s); const t = pm.fromScene(s, .03, .1, 100).texture; s.traverse(o => { if (o.geometry) o.geometry.dispose(); }); return t; };
  const domeOf = (a, b, c) => { const g = new T.SphereGeometry(50, 32, 24), p = g.attributes.position, q = new Float32Array(p.count * 3), k = new T.Color(); for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 50; if (y > 0) k.copy(b).lerp(a, Math.pow(y, .6)); else k.copy(b).lerp(c, Math.min(1, -y * 6)); q.set([k.r, k.g, k.b], i * 3); } g.setAttribute("color", new T.BufferAttribute(q, 3)); return new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide })); };
  envOutdoor = build(s => { s.add(domeOf(col(0x93b6d8).multiplyScalar(.72), col(0xdfeaf3).multiplyScalar(.8), col(0x8c9478).multiplyScalar(.35))); });
  envStage = build(s => {
    s.add(domeOf(col(0x3d5780), col(0x22324f), col(0x0f1828)));
    const card = (x, y, z, w, h, v) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(v, v, v * 1.06), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
    card(0, 40, 0, 46, 46, 2.6); card(-38, 14, 18, 20, 26, 2.2); card(36, 12, -20, 18, 24, 1.5);
  });
  pm.dispose();
}

/* ---------- 每一格畫面 ---------- */
function frame() {
  requestAnimationFrame(frame);
  if (!renderer || document.hidden) return;
  const now = performance.now();        // 和 flyTo 記錄起點時用同一個時鐘
  if (S.hover && now - (S.hoverAt || 0) > 70 && !S.tween) { S.hoverAt = now; const [x, y] = S.hover; setHover(probe(x, y)); const b = host.getBoundingClientRect(); tipEl.style.transform = `translate(${(x - b.left + 14).toFixed(0)}px, ${(y - b.top + 16).toFixed(0)}px)`; S.hover = null; }
  // 有人操作或視角在動：重畫整個場景。靜止時：戶外只更新空氣（很便宜，可以每格都畫）；
  // 選取設備的呼吸光在場景裡，每秒重畫約 16 次；其他情況完全不重畫
  const busy = S.tween || S.autoRotate || S.dirty || now - (S.lastInput || 0) < 300, settle = S.wasFast && !busy, since = now - (S.lastDraw || 0);      // settle：剛停下來，補畫一張高畫質
  const glow = S.eq && since >= 60, reuse = !busy && !settle && !glow;
  if (reuse && !(airOn() && post && since >= 15)) return;
  S.frames = (S.frames || 0) + 1; const gap = now - (S.lastDraw || 0); S.lastDraw = now; S.dirty = false;
  if (busy && S.wasBusy) adapt(gap); S.wasBusy = busy;
  const dt = Math.min(.05, (now - (S.last || now)) / 1000); S.last = now; S.time += dt;
  if (S.tween) {
    const k = clamp((now - S.tween.start) / S.tween.ms, 0, 1), e = ease(k), a = S.tween.from, b = S.tween.to, ex = lerp(a.ex, b.ex, e), cu = lerp(a.cut, b.cut, e);
    S.target.lerpVectors(a.t, b.t, e); S.radius = lerp(a.r, b.r, e); S.az = lerp(a.az, b.az, e); S.pol = lerp(a.pol, b.pol, e);
    if (S.explode !== ex) { S.explode = ex; applyExplode(); }
    if (S.cut !== cu) { S.cut = cu; applyClip(); }
    if (k >= 1) S.tween = null;
  } else if (S.autoRotate) S.az += dt * .03;
  const fast = busy && !S.smooth; S.wasFast = fast && !reuse; if (S.wind) S.windPhase = (S.windPhase || 0) + dt * WINDS[S.wind].speed;
  if (reuse) { draw(false, true); return; }
  animate(); placeCamera(); draw(fast); updateLabels();
}
function animate() {
  const b = .5 + .5 * Math.sin(S.time * 3.2); M.zoneFill.opacity = .34 + .2 * b; M.zoneCurtain.opacity = .6 + .3 * b;       // 選取範圍的呼吸光
}
// 依實測速度調整：夠快就全程高畫質；跟不上時先降解析度，再關環境光遮蔽
function adapt(gap) {
  if (S.instant || gap > 400) return;
  S.slow = lerp(S.slow || 24, gap, .06); S.seen = (S.seen || 0) + 1;
  if (S.seen < 40) return;
  if (S.smooth == null && S.slow < 19) { S.smooth = true; S.seen = 0; } else if (S.smooth && S.slow > 26) { S.smooth = false; S.seen = 0; }
  else if (!S.smooth && S.slow > 48 && S.quality > 1) { S.quality--; S.seen = 0; S.slow = 30; resize(); }
}

function resize() {
  if (!renderer) return;
  const w = host.clientWidth || 800, h = host.clientHeight || 500, pr = Math.min(window.devicePixelRatio || 1, S.quality > 2 ? 1.5 : 1);
  renderer.setPixelRatio(pr); renderer.setSize(w, h, false); if (post) post.size(Math.max(2, Math.round(w * pr)), Math.max(2, Math.round(h * pr)));
  const was = camera.aspect; camera.aspect = w / h; camera.updateProjectionMatrix(); S.dirty = true; for (const l of labels) l.bw = 0;      // 字級會跟著視窗變，標籤寬度要重量
  if (Math.abs(was - camera.aspect) > .02 && SITE && SITE.fabDims && !S.touched && !S.tween) { const v = S.mode === "explode" && S.selected ? null : views()[S.mode]; if (v) { S.target.copy(v.target); S.radius = v.radius; } }
}

/* ============================================================
 * 對外介面
 * ============================================================ */
function init(container, osmData) {
  try {
    host = container; osm = osmData;
    renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.outputEncoding = T.sRGBEncoding; renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = .74;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; renderer.localClippingEnabled = true;
    renderer.domElement.className = "f3-canvas"; renderer.domElement.setAttribute("aria-label", "可旋轉的 3D 廠區模型：拖曳旋轉、滾輪縮放、右鍵或 Shift 拖曳平移");
    const div = cls => Object.assign(document.createElement("div"), { className: cls });
    veilEl = div("f3-veil"); labelLayer = div("f3-labels"); tipEl = div("f3-tip"); tipEl.hidden = true; compassEl = div("f3-compass"); compassEl.setAttribute("aria-hidden", "true"); compassEl.innerHTML = '<svg viewBox="-20 -20 40 40"><circle r="18"/><path class="n" d="M0-13 5 2 0-1-5 2Z"/><path class="s" d="M0 13 5 2 0-1-5 2Z"/></svg><span>N</span>';
    host.replaceChildren(renderer.domElement, veilEl, labelLayer, tipEl, compassEl);

    scene = new T.Scene();
    const sky = col(0x4f93da), horizon = col(0xd6e4ef).multiplyScalar(1.35); sky.multiplyScalar(1.3);
    bgOutdoor = horizon; bgStage = col(0x333d50); fogOutdoor = new T.Fog(horizon, 2300, 6800); fogStage = new T.Fog(bgStage, 2200, 5200);
    dome = new T.Mesh(new T.SphereGeometry(9000, 32, 18), new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, depthWrite: false }));
    { const p = dome.geometry.attributes.position, c = new Float32Array(p.count * 3), cc = new T.Color(); for (let i = 0; i < p.count; i++) { cc.copy(horizon).lerp(sky, Math.pow(clamp(p.getY(i) / 6500, 0, 1), .75)); c[i * 3] = cc.r; c[i * 3 + 1] = cc.g; c[i * 3 + 2] = cc.b; } dome.geometry.setAttribute("color", new T.BufferAttribute(c, 3)); }
    scene.add(dome);
    camera = new T.PerspectiveCamera(32, 1.6, 4, 16000);
    hemi = new T.HemisphereLight(col(0xf1f4f8), col(0xa8a08c), .3); scene.add(hemi);
    sun = new T.DirectionalLight(0xffffff, 2); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .5; sun.shadow.radius = 2; scene.add(sun, sun.target);
    rim = new T.DirectionalLight(col(0x8fbcff), 0); scene.add(rim);

    clipPlane = new T.Plane(new T.Vector3(0, 0, -1), 1e6);
    makeTextures(); makeColors(); makeMaterials(); makePrototypes(); makeEnvMaps();
    setRidge(osm.peaks || []); analyseSite(); rim.position.set(600, 700, -1400);
    buildEnvironment(); buildFx(); buildMarks();
    post = makePost();
    S.instant = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (S.instant) S.autoRotate = false;
    bindControls(renderer.domElement);
    for (const ev of ["pointerdown", "wheel", "keydown"]) renderer.domElement.addEventListener(ev, () => { S.touched = true; }, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(resize).observe(host);
    resize(); requestAnimationFrame(frame);
    return true;
  } catch (err) { console.error("3D 場景初始化失敗", err); renderer = null; return false; }
}

function update(info) {
  const first = !lastInfo; lastInfo = info; if (!renderer) return;
  const { labels: lt, equip, phases, scope, ...geo } = info, gk = JSON.stringify(geo), ck = gk + phases + scope;
  const keep = [S.selected, S.eq], phaseChanged = ck !== campusKey;
  if (gk !== geoKey) { geoKey = gk; buildFab(info); }
  if (phaseChanged) { campusKey = ck; buildCampus(info); }
  applyLabels(info); if (phaseChanged) { const was = S.explode; S.explode = 0; for (const l of levels) l.group.position.copy(levelOffset(l, 0)); cubGroup.position.copy(SITE.home.cub); fillSteam(); S.explode = was; }
  S.selected = levels.some(l => l.id === keep[0]) ? keep[0] : null; S.eq = S.selected ? keep[1] : null;
  applyExplode(); applyClip(); applySelection();
  if (first) { const v = views()[S.mode]; S.target.copy(v.target); S.radius = v.radius; S.az = v.az; S.pol = v.pol; }
  else if (phaseChanged && !S.selected) { const v = views()[S.mode]; flyTo({ target: v.target, radius: v.radius, explode: S.explode, cut: S.cut }, 700); }     // 期數或規模變了，鏡頭跟著重新取景
}

window.Fab3D = {
  init, update, setView, focusLevel, resize,
  select: (id, eq) => { if ((id || null) !== S.selected || (eq || null) !== S.eq) select(id, eq, false); },
  setExplode(t) { S.tween = null; S.autoRotate = false; S.explode = clamp(t, 0, 1); applyExplode(); },
  setCut(t, pos) { S.tween = null; S.autoRotate = false; if (pos != null) S.cutPos = pos; S.cut = clamp(t, 0, 1); applyClip(); },
  setWind, get wind() { return S.wind; },
  advance(sec) { S.time += sec; if (S.wind) S.windPhase = (S.windPhase || 0) + sec * WINDS[S.wind].speed; },          // 把空氣往前推進（測試與截圖用）
  setAutoRotate(on) { S.autoRotate = !!on; },
  setInstant(on) { S.instant = !!on; if (on) S.tween = null; },          // 視角切換不做動畫（測試用；系統設定「減少動態效果」時也會開啟）
  setQuality(q) { S.quality = q; resize(); },
  renderNow(fast) { if (!renderer) return; animate(); placeCamera(); draw(fast); updateLabels(); },   // 立刻畫一格（測試用）
  // 右上角的數字卡打開或收起：單廠外觀會重新取景；使用者已經自己轉過鏡頭時不動它
  setPanel(open) { S.panel = !!open; S.dirty = true; if (S.mode === "fab" && !S.touched) flyTo(views().fab, 700); },
  set onSelect(fn) { onSelect = fn; }, set onView(fn) { onView = fn; },
  get ready() { return !!renderer; },
  get mode() { return S.mode; }, get cutPos() { return S.cutPos; },
  // 某一層中心（或某種設備的第一台）在畫面上的位置，測試用
  screenOf(id, eq) {
    const l = levels.find(q => q.id === id); if (!l || !renderer) return null;
    const v = new T.Vector3(0, .9, 0); if (eq) { const mx = new T.Matrix4(); l.equip[eq].meshes[0].getMatrixAt(0, mx); v.set(mx.elements[12], 2, mx.elements[14]); }
    scene.updateMatrixWorld(); l.group.localToWorld(v); v.project(camera);
    const r = renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  },
  debug() {
    const sum = kind => levels.filter(l => l.kind === kind), count = (kind, key) => sum(kind).reduce((s, l) => s + (l.equip[key] ? l.equip[key].count : 0), 0);
    let minGap = Infinity; const b = SITE && SITE.built || [];          // 廠房之間最小的淨距，負值代表重疊
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const p = b[i].f.toLocal(b[j].f.toWorld(...b[j].off)); minGap = Math.min(minGap, Math.max(Math.abs(p[0] - b[i].off[0]) - b[i].len, Math.abs(p[1] - b[i].off[1]) - b[i].wid)); }
    return { ready: !!renderer, mode: S.mode, explode: S.explode, cut: S.cut, radius: S.radius, selected: S.selected, eq: S.eq, quality: S.quality, post: !!post, frameMs: S.slow,
             levels: levels.map(l => l.id), heights: Object.fromEntries(levels.filter(l => !l.cub).map(l => [l.id, Math.round(l.h * 100) / 100])), cutLabels: labels.filter(l => l.kind === "level" && l.shown && l.trueY != null).map(l => ({ id: l.level.id, y: l.sy, mid: l.trueY, top: l.topY, bottom: l.botY })), ffuDrawn: count("plenum", "ffu"), toolsDrawn: sum("clean").reduce((s, l) => s + Object.entries(l.equip).reduce((q, [k, e]) => q + (k === "dcc" ? 0 : e.count), 0), 0), pumpsDrawn: count("csub", "pump"), equip: Object.fromEntries(levels.map(l => [l.id, Object.keys(l.equip)])),
             buildings: b.map(x => x.name), doors: SITE.doors.length, gates: SITE.gates.length, doorToGate: Math.min(...SITE.doors.flatMap(d => SITE.gates.map(g => Math.hypot(d[0] - g[0], d[1] - g[1])))), minGap, envVisible: envGroup && envGroup.visible, zones: zoneGroup ? zoneGroup.userData.zones : 0, visibleLevels: levels.filter(l => l.group.visible).map(l => l.id),
             triangles: S.stats ? S.stats.tris : 0, calls: S.stats ? S.stats.calls : 0, labels: labels.length, wind: S.wind, airOn: Boolean(airOn()), windPhase: S.windPhase || 0, windDir: air ? air.common.uDir.value.toArray() : null, frames: S.frames || 0, steam: air ? air.steam.geometry.attributes.position.count : 0, dims: SITE && SITE.fabDims };
  }
};
})();
