/* ==========================================================================
   js/reit-board.js — 리츠 상세 화면의 판(board): 탭, 패널 옮기기·숨기기, 아래 전광판, 일별 시세, 머리 요약 줄

   - 탭: 리츠 정보 / 마케팅 보드 / 가진 건물 / 자료. 주소의 ?tab=info|mk|bldg|docs 로 바로 열 수 있다
   - 패널: 왼쪽 위 점(⋮⋮)을 끌어서 옮기고, "패널 편집"에서 숨긴다. 순서는 이 기기(localStorage)에만 저장한다
   - 차트 패널은 하나뿐이라, 마케팅 보드와 리츠 정보 탭을 오갈 때 그 탭의 첫 칸으로 옮겨 다닌다
   ========================================================================== */
window.ReitBoard = (function () {
  "use strict";

  var TABS = [
    { key: "info", label: "리츠 정보" },
    { key: "mk", label: "마케팅 보드" },
    { key: "bldg", label: "가진 건물" },
    { key: "docs", label: "자료" }
  ];
  var CHART_TABS = { mk: true, info: true };
  var STORAGE_KEY = "reits-panels";

  function $(id) { return document.getElementById(id); }
  function esc(v) { return Common.escapeHtml(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function readStore() {
    try { return JSON.parse(window.localStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeStore(value) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch (e) { /* 저장이 막힌 브라우저: 이번 화면에서만 */ }
  }

  // ---------------------------------------------------------------------
  // 탭
  // ---------------------------------------------------------------------
  var tab = TABS[0].key;
  var openListeners = [];

  function queryTab() {
    var m = /[?&]tab=([a-z]+)/.exec(window.location.search);
    return m && TABS.some(function (t) { return t.key === m[1]; }) ? m[1] : TABS[0].key;
  }

  function renderTabs() {
    $("reit-tabs").innerHTML = TABS.map(function (t) {
      var on = t.key === tab;
      return '<button type="button" class="reit-tab' + (on ? " is-active" : "") + '" role="tab" aria-selected="' + on + '" data-tab="' + t.key + '">' + t.label + "</button>";
    }).join("");
  }

  function openTab(key, silent) {
    tab = key;
    renderTabs();
    all(".reit-board").forEach(function (b) { b.classList.toggle("is-hidden", b.getAttribute("data-board") !== tab); });
    if (CHART_TABS[tab]) {
      var slot = document.querySelector('.reit-board[data-board="' + tab + '"] [data-chart-slot]');
      var panel = document.querySelector('[data-panel="chart"]');
      if (slot && panel && panel.parentNode !== slot) { slot.appendChild(panel); }
    }
    renderEdit(true);
    if (!silent && window.history && window.history.replaceState) {
      var url = window.location.search.replace(/([?&])tab=[a-z]*/, "$1").replace(/[?&]$/, "").replace("?&", "?");
      window.history.replaceState(null, "", window.location.pathname + (url || "?") + (url && url !== "?" ? "&" : "") + "tab=" + tab);
    }
    openListeners.forEach(function (fn) { fn(tab); });
  }

  // ---------------------------------------------------------------------
  // 패널: 끌어서 옮기기, 숨기기, 처음대로
  // ---------------------------------------------------------------------
  var defaults = {};

  function columns(key) { return all('.reit-board[data-board="' + key + '"] > .reit-col'); }
  function panelsOf(col) { return all(":scope > .reit-panel", col).map(function (p) { return p.getAttribute("data-panel"); }); }

  function saveOrder(key) {
    var store = readStore();
    store[key] = store[key] || {};
    store[key].order = columns(key).map(panelsOf);
    writeStore(store);
  }

  function applyOrder(key, order) {
    var cols = columns(key);
    order.forEach(function (ids, i) {
      if (!cols[i]) { return; }
      ids.forEach(function (id) {
        var p = document.querySelector('.reit-board[data-board="' + key + '"] .reit-panel[data-panel="' + id + '"]');
        if (p) { cols[i].appendChild(p); }
      });
    });
  }

  function hiddenOf(key) { return (readStore()[key] || {}).hidden || []; }

  function applyHidden(key) {
    var hidden = hiddenOf(key);
    all('.reit-board[data-board="' + key + '"] > .reit-col > .reit-panel').forEach(function (p) {
      p.classList.toggle("is-off", hidden.indexOf(p.getAttribute("data-panel")) !== -1);
    });
  }

  function movable(key) {
    return all('.reit-board[data-board="' + key + '"] > .reit-col > .reit-panel').filter(function (p) { return !p.classList.contains("is-hidden"); });
  }

  function renderEdit(close) {
    var box = $("reit-edit-box");
    if (close) { box.classList.add("is-hidden"); $("reit-edit").setAttribute("aria-expanded", "false"); }
    var hidden = hiddenOf(tab);
    box.innerHTML = '<p class="reit-edit-title">이 탭에서 볼 패널</p>' + movable(tab).map(function (p) {
      var id = p.getAttribute("data-panel");
      return '<label class="reit-edit-row"><input type="checkbox" data-show="' + esc(id) + '"' + (hidden.indexOf(id) === -1 ? " checked" : "") + "> " +
        esc(p.getAttribute("data-title") || id) + "</label>";
    }).join("") + '<button type="button" class="btn btn-ghost" data-reset="1">처음대로</button>' +
      '<p class="source-note">패널 왼쪽 위 점을 끌면 자리를 옮길 수 있어요. 이 기기에만 저장돼요.</p>';
  }

  function initPanels() {
    TABS.forEach(function (t) {
      defaults[t.key] = columns(t.key).map(panelsOf);
      var saved = (readStore()[t.key] || {}).order;
      if (Array.isArray(saved)) { applyOrder(t.key, saved); }
      applyHidden(t.key);
    });

    var dragged = null;
    all(".reit-grip").forEach(function (grip) {
      var panel = grip.closest(".reit-panel");
      grip.addEventListener("mousedown", function () { panel.setAttribute("draggable", "true"); });
      grip.addEventListener("mouseup", function () { panel.removeAttribute("draggable"); });
      panel.addEventListener("dragstart", function (e) {
        dragged = panel;
        panel.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", panel.getAttribute("data-panel"));
      });
      panel.addEventListener("dragend", function () {
        panel.classList.remove("is-dragging");
        panel.removeAttribute("draggable");
        dragged = null;
        saveOrder(tab);
      });
    });
    all(".reit-col").forEach(function (col) {
      col.addEventListener("dragover", function (e) {
        if (!dragged || dragged.closest(".reit-board") !== col.closest(".reit-board")) { return; }
        e.preventDefault();
        var after = all(":scope > .reit-panel", col).filter(function (p) {
          return p !== dragged && e.clientY < p.getBoundingClientRect().top + p.offsetHeight / 2;
        })[0];
        col.insertBefore(dragged, after || null);
      });
      col.addEventListener("drop", function (e) { e.preventDefault(); });
    });

    $("reit-edit").addEventListener("click", function () {
      var box = $("reit-edit-box");
      var open = box.classList.contains("is-hidden");
      renderEdit(false);
      box.classList.toggle("is-hidden", !open);
      $("reit-edit").setAttribute("aria-expanded", String(open));
    });
    $("reit-edit-box").addEventListener("change", function (event) {
      var id = event.target.getAttribute("data-show");
      if (!id) { return; }
      var store = readStore();
      store[tab] = store[tab] || {};
      var hidden = (store[tab].hidden || []).filter(function (x) { return x !== id; });
      if (!event.target.checked) { hidden.push(id); }
      store[tab].hidden = hidden;
      writeStore(store);
      applyHidden(tab);
    });
    $("reit-edit-box").addEventListener("click", function (event) {
      if (!event.target.closest("[data-reset]")) { return; }
      var store = readStore();
      delete store[tab];
      writeStore(store);
      applyOrder(tab, defaults[tab]);
      applyHidden(tab);
      renderEdit(false);
    });
    document.addEventListener("click", function (event) {
      if (!event.target.closest(".reit-edit-wrap")) { $("reit-edit-box").classList.add("is-hidden"); }
    });
  }

  // ---------------------------------------------------------------------
  // 머리 요약 줄: 마케팅에 쓰는 값 먼저, 그다음 시세 범위
  // ---------------------------------------------------------------------
  function eok(won) {
    if (!isNum(won)) { return Common.NA; }
    var n = Math.round(won / 100000000);
    return n >= 10000 ? (n / 10000).toFixed(2).replace(/\.?0+$/, "") + "조 원" : Common.formatNumber(n) + "억 원";
  }

  function rangeHtml(label, low, high, now, money) {
    if (!isNum(low) || !isNum(high) || high <= low) { return ""; }
    var at = Math.max(0, Math.min(100, (now - low) / (high - low) * 100));
    return '<div class="reit-stat reit-stat--range"><span class="reit-stat-k">' + label + "</span>" +
      '<span class="reit-stat-v">' + esc(money(low)) + '<span class="reit-range" aria-hidden="true"><i style="left:' + at.toFixed(1) + '%"></i></span>' + esc(money(high)) + "</span></div>";
  }

  /** stats: [{k, v, cls}], rows: data/ohlcv 줄 */
  function renderStats(stats, rows, money) {
    var html = stats.map(function (s) {
      return '<div class="reit-stat"><span class="reit-stat-k">' + esc(s.k) + '</span><span class="reit-stat-v' + (s.cls ? " " + s.cls : "") + '">' + esc(s.v) + "</span></div>";
    }).join("");
    if (rows.length) {
      var last = rows[rows.length - 1];
      var high = Math.max.apply(null, rows.map(function (r) { return r[2]; }));
      var low = Math.min.apply(null, rows.map(function (r) { return r[3]; }));
      html += rangeHtml("하루 범위", last[3], last[2], last[4], money) + rangeHtml("1년 범위", low, high, last[4], money) +
        '<div class="reit-stat"><span class="reit-stat-k">거래량</span><span class="reit-stat-v">' + esc(Common.formatNumber(last[5])) + "주</span></div>";
    }
    $("reit-stats").innerHTML = html;
  }

  // ---------------------------------------------------------------------
  // 일별 시세 표
  // ---------------------------------------------------------------------
  function renderDaily(rows, money, source) {
    if (rows.length < 2) { return; }
    var list = rows.slice(-61).reverse();
    $("reit-daily").innerHTML = '<table class="reit-daily"><thead><tr><th>날짜</th><th>종가</th><th>등락률</th><th>거래량(주)</th></tr></thead><tbody>' +
      list.slice(0, 60).map(function (r, i) {
        var prev = list[i + 1];
        var pct = prev && prev[4] > 0 ? (r[4] - prev[4]) / prev[4] * 100 : null;
        var cls = pct > 0 ? "num-up" : (pct < 0 ? "num-down" : "");
        return "<tr><td>" + esc(Common.formatDate(r[0])) + "</td><td>" + esc(money(r[4])) + '</td><td class="' + cls + '">' +
          (isNum(pct) ? (pct > 0 ? "+" : "") + pct.toFixed(2) + "%" : "") + "</td><td>" + esc(Common.formatNumber(r[5])) + "</td></tr>";
      }).join("") + "</tbody></table>";
    $("reit-daily-note").textContent = "최근 " + Math.min(60, list.length) + "거래일. 출처: " + (source || Common.NA) + " (실시간 아님)";
    document.querySelector('[data-panel="daily"]').classList.remove("is-hidden");
  }

  // ---------------------------------------------------------------------
  // 화면 아래 전광판: 다른 리츠의 가격 (누르면 그 리츠로)
  // ---------------------------------------------------------------------
  function renderTicker(products, current) {
    var list = products.filter(function (p) { return isNum(p.price) && !Common.tradingHalt(p) && p.type === current.type && p.key !== current.key; })
      .sort(function (a, b) { return (b.marketCap || 0) - (a.marketCap || 0); });
    if (list.length < 3) { return; }
    var items = list.map(function (p) {
      var c = Common.formatChange(p.changePct);
      return '<a class="reit-tick" href="' + Common.detailHref(p.key) + '">' + esc(p.name) + " <b>" + esc(Common.formatWon(p.price)) + "</b>" +
        (c.text ? ' <span class="' + c.cls + '">' + esc(c.text) + "</span>" : "") + "</a>";
    }).join("");
    var bar = $("reit-ticker");
    bar.innerHTML = '<span class="reit-tick-label">리츠 전광판</span><div class="reit-tick-view"><div class="reit-tick-run">' + items +
      '<span aria-hidden="true" class="reit-tick-copy">' + items.replace(/<a /g, '<a tabindex="-1" ') + "</span></div></div>" +
      '<span class="reit-tick-date">' + esc(Common.formatDate(list[0].priceDate)) + " 종가</span>";
    bar.classList.remove("is-hidden");
  }

  /** 다른 리츠로 바로 가기 */
  function renderSwitch(products, current) {
    var groups = [["reit", "국내 리츠"], ["etf", "리츠 ETF"], ["global", "해외 리츠"]];
    $("reit-switch").innerHTML = groups.map(function (g) {
      return '<optgroup label="' + g[1] + '">' + products.filter(function (p) { return p.type === g[0]; })
        .sort(function (a, b) { return a.name.localeCompare(b.name, "ko"); }).map(function (p) {
          return '<option value="' + esc(p.key) + '"' + (p.key === current.key ? " selected" : "") + ">" + esc(p.name) + "</option>";
        }).join("") + "</optgroup>";
    }).join("");
    $("reit-switch").addEventListener("change", function (event) {
      window.location.href = Common.detailHref(event.target.value) + "&tab=" + tab;
    });
  }

  function init() {
    initPanels();
    $("reit-tabs").addEventListener("click", function (event) {
      var b = event.target.closest("[data-tab]");
      if (b) { openTab(b.getAttribute("data-tab")); }
    });
    openTab(queryTab(), true);
  }

  return {
    init: init, openTab: openTab, onOpen: function (fn) { openListeners.push(fn); }, current: function () { return tab; },
    renderStats: renderStats, renderDaily: renderDaily, renderTicker: renderTicker, renderSwitch: renderSwitch, eok: eok
  };
})();
