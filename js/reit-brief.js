/* ==========================================================================
   js/reit-brief.js — 광고 발표 자료 한 장 (리츠 상세 화면의 "발표 자료 한 장" 버튼)

   - 지금 고른 타깃·문구로 16:9(1920×1080) 한 장을 캔버스에 그리고 PNG 로 받는다 (PPT 에 그대로 붙일 수 있게)
   - 내용은 전부 ReitMarketing.brief() 가 데이터에서 뽑은 것. 이 파일은 그리기만 한다
   - 고친 문구가 광고 규정 검사를 통과하지 못하면 받기 버튼이 꺼진다
   - 위험 고지·출처·기준일은 그림에서 지울 수 없다. 거래가 멈춘 것으로 보이는 리츠는 만들지 않는다
   - 색·글자는 css/style.css 변수에서 읽는다
   ========================================================================== */
window.ReitBrief = (function () {
  "use strict";

  var W = 1920;
  var H = 1080;
  var M = 72;          // 바깥 여백
  var open = false;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return Common.escapeHtml(v); }
  function css(name) { return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  // ---------------------------------------------------------------------
  // 그리기 도구
  // ---------------------------------------------------------------------
  function font(ctx, weight, size) { ctx.font = weight + " " + Math.round(size) + "px " + css("--font-base"); }

  function box(ctx, x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  /** 띄어쓰기 단위로 줄을 나눈다. 한 단어가 너무 길 때만 글자 단위 */
  function wrap(ctx, text, width) {
    var out = [];
    String(text).split("\n").forEach(function (para) {
      var line = "";
      para.split(" ").forEach(function (word) {
        var next = line ? line + " " + word : word;
        if (ctx.measureText(next).width <= width) { line = next; return; }
        if (line) { out.push(line); line = ""; }
        while (ctx.measureText(word).width > width) {
          var cut = word.length - 1;
          while (cut > 1 && ctx.measureText(word.slice(0, cut)).width > width) { cut -= 1; }
          out.push(word.slice(0, cut));
          word = word.slice(cut);
        }
        line = word;
      });
      out.push(line);
    });
    return out;
  }

  /** 상자 안에 들어갈 때까지 글자를 줄여 쓴다 → 다 쓴 뒤의 y. 그래도 안 들어가면 마지막 줄을 …로 끝낸다 */
  function text(ctx, str, x, y, width, height, max, min, weight, color, lead) {
    var size = max;
    var lines;
    var lh;
    for (;;) {
      font(ctx, weight, size);
      lines = wrap(ctx, str, width);
      lh = size * (lead || 1.35);
      if (lines.length * lh <= height || size <= min) { break; }
      size -= 1;
    }
    var fit = Math.max(1, Math.floor(height / lh + 0.001));
    if (lines.length > fit) { lines = lines.slice(0, fit); lines[fit - 1] = lines[fit - 1].replace(/.{0,2}$/, "…"); }
    ctx.fillStyle = color;
    ctx.textBaseline = "top";
    lines.forEach(function (l, i) { ctx.fillText(l, x, y + i * lh + (lh - size) / 2); });
    return y + lines.length * lh;
  }

  function label(ctx, str, x, y, color) {
    font(ctx, 800, 20);
    ctx.fillStyle = color || css("--color-primary");
    ctx.textBaseline = "top";
    ctx.fillText(str, x, y);
  }

  // ---------------------------------------------------------------------
  // 한 장 그리기
  // ---------------------------------------------------------------------
  function draw(canvas, d) {
    var ctx = canvas.getContext("2d");
    var ink = css("--color-text");
    var sub = css("--color-text-sub");
    var panel = css("--color-surface");
    var panel2 = css("--color-surface-2");
    var blue = css("--color-primary");
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = css("--color-bg");
    ctx.fillRect(0, 0, W, H);

    // 머리
    box(ctx, M, 60, 96, 8, 4, blue);
    font(ctx, 700, 22);
    ctx.fillStyle = sub;
    ctx.textBaseline = "top";
    ctx.fillText("광고 발표 자료 · 리츠 투자", M, 82);
    text(ctx, d.name + ", " + d.targetLabel + "에게 말하기", M, 114, W - M * 2 - 420, 70, 54, 34, 800, ink, 1.25);
    ctx.textAlign = "right";
    font(ctx, 800, 40);
    ctx.fillStyle = ink;
    ctx.fillText(d.price, W - M, 88);
    font(ctx, 500, 20);
    ctx.fillStyle = sub;
    ctx.fillText(d.basis, W - M, 142);
    ctx.textAlign = "left";

    var top = 212;
    var bottom = H - 112;
    var h = bottom - top;

    // 왼쪽: 광고 시안
    var ax = M;
    var aw = 470;
    var grad = ctx.createLinearGradient(ax, top, ax + aw, bottom);
    grad.addColorStop(0, blue);
    grad.addColorStop(0.6, css("--color-primary-soft"));
    grad.addColorStop(1, css("--color-bg"));
    box(ctx, ax, top, aw, h, 28, grad);
    font(ctx, 700, 22);
    ctx.fillStyle = ink;
    ctx.fillText(d.targetLabel + "에게", ax + 40, top + 40);
    font(ctx, 600, 18);
    ctx.fillStyle = ink;
    ctx.fillText("광고 시안 (집행 전 예시)", ax + 40, top + 72);
    var y = text(ctx, d.head, ax + 40, top + 240, aw - 80, 250, 52, 28, 800, ink, 1.3);
    text(ctx, d.sub, ax + 40, Math.min(y + 18, top + 510), aw - 80, 80, 24, 18, 600, ink);
    text(ctx, d.legal, ax + 40, bottom - 132, aw - 80, 92, 16, 13, 500, ink, 1.4);

    // 가운데: 왜 이 타깃인가 + 4P
    var bx = ax + aw + 28;
    var bw = 620;
    box(ctx, bx, top, bw, 352, 24, panel);
    label(ctx, "누구에게 — 메시지 점수", bx + 32, top + 28);
    d.scores.forEach(function (s, i) {
      var sy = top + 70 + i * 72;
      font(ctx, s.on ? 800 : 600, 24);
      ctx.fillStyle = s.on ? ink : sub;
      ctx.fillText(s.label, bx + 32, sy);
      ctx.textAlign = "right";
      ctx.fillText(s.score === null ? "—" : s.score + "점", bx + bw - 32, sy);
      ctx.textAlign = "left";
      box(ctx, bx + 32, sy + 36, bw - 64, 10, 5, css("--color-line"));
      if (s.score !== null) { box(ctx, bx + 32, sy + 36, Math.max(12, (bw - 64) * s.score / 100), 10, 5, s.on ? blue : css("--chart-other")); }
    });
    text(ctx, d.why, bx + 32, top + 284, bw - 64, 56, 18, 14, 500, sub, 1.4);

    var py = top + 376;
    box(ctx, bx, py, bw, bottom - py, 24, panel);
    label(ctx, "4P", bx + 32, py + 26);
    var rowH = (bottom - py - 76) / 4;
    d.fourP.forEach(function (r, i) {
      var ry = py + 62 + i * rowH;
      font(ctx, 800, 20);
      ctx.fillStyle = ink;
      ctx.fillText(r[0], bx + 32, ry);
      font(ctx, 500, 15);
      ctx.fillStyle = sub;
      ctx.fillText(r[1], bx + 32, ry + 26);
      text(ctx, r[2], bx + 168, ry, bw - 200, rowH - 10, 20, 14, 500, ink, 1.35);
    });

    // 오른쪽: 포지셔닝 맵 + SWOT
    var cx = bx + bw + 28;
    var cw = W - M - cx;
    box(ctx, cx, top, cw, 352, 24, panel);
    label(ctx, "포지셔닝 맵", cx + 28, top + 26);
    if (d.map) { drawMap(ctx, d.map, cx + 28, top + 58, cw - 56, 278, d.name); } else { text(ctx, "비교할 값이 " + Common.NA, cx + 28, top + 70, cw - 56, 60, 20, 16, 500, sub); }

    var gy = top + 376;
    var gap = 14;
    var gw = (cw - gap) / 2;
    var gh = (bottom - gy - gap) / 2;
    [["S", "강점", "--color-good"], ["W", "약점", "--color-risk"], ["O", "기회", "--color-primary"], ["T", "위협", "--color-gold"]].forEach(function (k, i) {
      var sx = cx + (i % 2) * (gw + gap);
      var sy = gy + Math.floor(i / 2) * (gh + gap);
      box(ctx, sx, sy, gw, gh, 16, panel2);
      box(ctx, sx + 16, sy, gw - 32, 4, 2, css(k[2]));
      font(ctx, 800, 20);
      ctx.fillStyle = ink;
      ctx.fillText(k[0], sx + 18, sy + 16);
      font(ctx, 500, 15);
      ctx.fillStyle = sub;
      ctx.fillText(k[1], sx + 46, sy + 20);
      var list = d.swot[k[0]];
      text(ctx, list.length ? list.map(function (l) { return "· " + l; }).join("\n") : "데이터로 말할 것이 없어요", sx + 18, sy + 46, gw - 36, gh - 56, 18, 11, 500, list.length ? ink : sub, 1.4);
    });

    // 꼬리
    text(ctx, d.foot, M, H - 92, W - M * 2, 60, 16, 12, 500, sub, 1.4);
  }

  function drawMap(ctx, m, x, y, w, h, name) {
    var L = 58;
    var B = 40;
    var px = function (v) { return x + L + (v - m.x.lo) / ((m.x.hi - m.x.lo) || 1) * (w - L - 14); };
    var py = function (v) { return y + h - B - (v - m.y.lo) / ((m.y.hi - m.y.lo) || 1) * (h - B - 8); };
    ctx.strokeStyle = css("--color-line");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + L, y + 4);
    ctx.lineTo(x + L, y + h - B);
    ctx.lineTo(x + w, y + h - B);
    ctx.stroke();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = css("--color-text-sub");
    ctx.beginPath();
    ctx.moveTo(px(m.midX), y + 4);
    ctx.lineTo(px(m.midX), y + h - B);
    ctx.moveTo(x + L, py(m.midY));
    ctx.lineTo(x + w, py(m.midY));
    ctx.stroke();
    ctx.setLineDash([]);
    font(ctx, 500, 13);
    ctx.fillStyle = css("--color-text-sub");
    ctx.textBaseline = "middle";
    m.y.ticks.forEach(function (t) { ctx.textAlign = "right"; ctx.fillText(t.text, x + L - 8, py(t.v)); });
    ctx.textBaseline = "top";
    m.x.ticks.forEach(function (t) { ctx.textAlign = "center"; ctx.fillText(t.text, px(t.v), y + h - B + 6); });
    ctx.textAlign = "center";
    font(ctx, 700, 14);
    ctx.fillText("가로 " + m.x.label + " · 세로 " + m.y.label + " · 흰 점은 같은 유형, 노란 테는 끝에 붙인 값", x + w / 2, y + h - 16);
    ctx.textAlign = "left";
    m.pts.forEach(function (p) {
      ctx.beginPath();
      ctx.arc(px(p.x), py(p.y), p.me ? 11 : 6, 0, Math.PI * 2);
      ctx.fillStyle = p.me ? css("--color-primary") : (p.same ? css("--color-text") : css("--chart-other"));
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = p.over ? css("--color-gold") : css("--color-surface");
      ctx.stroke();
    });
    var me = m.pts.filter(function (p) { return p.me; })[0];
    if (me) {
      font(ctx, 800, 18);
      var right = px(me.x) + 20 + ctx.measureText(name).width > x + w;
      ctx.textAlign = right ? "right" : "left";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 5;
      ctx.strokeStyle = css("--color-surface");
      ctx.strokeText(name, px(me.x) + (right ? -18 : 18), py(me.y));
      ctx.fillStyle = css("--color-text");
      ctx.fillText(name, px(me.x) + (right ? -18 : 18), py(me.y));
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
    }
  }

  // ---------------------------------------------------------------------
  // 열기·닫기·받기
  // ---------------------------------------------------------------------
  var data = null;

  function refresh() {
    data = ReitMarketing.brief();
    var msg = $("brief-msg");
    var button = $("brief-download");
    if (!data.ok) {
      msg.textContent = data.reason;
      button.disabled = true;
      $("brief-canvas").classList.toggle("is-hidden", !data.name);
      if (!data.name) { return; }
    } else {
      msg.textContent = "타깃·문구를 바꾸면 이 한 장도 같이 바뀌어요. PPT 에 그대로 붙일 수 있는 1920×1080 그림이에요.";
      button.disabled = false;
      $("brief-canvas").classList.remove("is-hidden");
    }
    $("brief-targets").innerHTML = Common.TARGETS.map(function (t) {
      var on = t.key === data.target;
      return '<button type="button" class="chip' + (on ? " is-active" : "") + '" data-target="' + t.key + '" aria-pressed="' + on + '">' + esc(t.label) + "</button>";
    }).join("") + '<span class="brief-gap"></span>' + data.picks.map(function (k) {
      return '<button type="button" class="chip' + (k === data.pick ? " is-active" : "") + '" data-pick="' + k + '" aria-pressed="' + (k === data.pick) + '">' + k + "안</button>";
    }).join("");
    draw($("brief-canvas"), data);
  }

  function show() {
    open = true;
    $("brief").classList.remove("is-hidden");
    document.body.classList.add("brief-open");
    var go = function () { if (open) { refresh(); } };
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(go); } else { go(); }
    $("brief-close").focus();
  }

  function hide() {
    open = false;
    $("brief").classList.add("is-hidden");
    document.body.classList.remove("brief-open");
    $("reit-brief").focus();
  }

  function download() {
    if (!data || !data.ok) { return; }
    $("brief-canvas").toBlob(function (blob) {
      if (!blob) { $("brief-msg").textContent = "PNG 저장에 실패했어요. 다른 브라우저에서 다시 시도해 주세요."; return; }
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "reits-brief-" + data.id + "-" + data.target + ".png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
      $("brief-msg").textContent = "PNG 저장을 요청했어요. 브라우저의 다운로드 목록을 확인해 주세요.";
    }, "image/png");
  }

  function init() {
    $("reit-brief").addEventListener("click", show);
    $("brief-close").addEventListener("click", hide);
    $("brief-download").addEventListener("click", download);
    $("brief").addEventListener("click", function (event) {
      if (event.target === $("brief")) { hide(); return; }
      var b = event.target.closest("button");
      if (!b) { return; }
      var target = b.getAttribute("data-target");
      var pick = b.getAttribute("data-pick");
      if (target) { ReitMarketing.choose(target, null); refresh(); }
      if (pick) { ReitMarketing.choose(null, pick); refresh(); }
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && open) { event.stopPropagation(); hide(); }
    });
  }

  return { init: init };
})();
