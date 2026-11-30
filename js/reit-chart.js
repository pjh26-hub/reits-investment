/* ==========================================================================
   js/reit-chart.js — 리츠 상세 화면의 차트 패널 (캔들·이동평균선·거래량·배당락일 표시)

   - 데이터: data/ohlcv/{종목코드}.json  [날짜, 시가, 고가, 저가, 종가, 거래량]  (전날 종가까지, 실시간 아님)
   - 그리기: TradingView Lightweight Charts 4.2.3 (Apache License 2.0). 화면 아래에 출처 링크를 꼭 남긴다.
   - 해외(미국) 리츠는 mountLive(): TradingView 공식 위젯(15분 늦은 시세, 미국 거래소). 위젯 아래 TradingView 표시를 지우지 않는다.
     한국 종목은 위젯이 막혀 있어서("TradingView에서만 제공되는 심볼") 쓰지 않는다. (2026-11-30 확인)
   - 라이브러리나 데이터가 없으면 mount() 가 false 를 돌려주고, js/reit.js 가 예전 선 그래프를 대신 그린다.
   - 주·월 캔들은 일별 값을 묶어서 만든다: 시가=첫날 시가, 고가=가장 높은 고가, 저가=가장 낮은 저가, 종가=마지막 날 종가, 거래량=합계
   ========================================================================== */
window.ReitChart = (function () {
  "use strict";

  var MA_LIST = [{ n: 5, color: "--chart-6" }, { n: 20, color: "--chart-5" }, { n: 60, color: "--chart-4" }, { n: 120, color: "--chart-1" }];
  var UNITS = [{ key: "day", label: "일" }, { key: "week", label: "주" }, { key: "month", label: "월" }];
  var RANGES = [{ key: "1m", label: "1개월", months: 1 }, { key: "3m", label: "3개월", months: 3 }, { key: "1y", label: "1년", months: 12 }];
  var HEIGHT_VAR = "--dim-360";

  function cssVar(name) { return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function esc(v) { return Common.escapeHtml(v); }

  /** 월요일 날짜(주), 1일 날짜(월)를 묶음 이름으로 */
  function bucketOf(day, unit) {
    if (unit === "day") { return day; }
    if (unit === "month") { return day.slice(0, 7); }
    var d = new Date(day + "T00:00:00");
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  /** 일별 줄 → 일·주·월 캔들 [{time, open, high, low, close, volume}]. time 은 그 묶음의 마지막 거래일 */
  function toBars(rows, unit) {
    var out = [];
    var key = null;
    rows.forEach(function (r) {
      var k = bucketOf(r[0], unit);
      if (k !== key) {
        key = k;
        out.push({ time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] });
        return;
      }
      var bar = out[out.length - 1];
      bar.time = r[0];
      bar.high = Math.max(bar.high, r[2]);
      bar.low = Math.min(bar.low, r[3]);
      bar.close = r[4];
      bar.volume += r[5];
    });
    return out;
  }

  /** n개 이동평균선. 앞의 n-1개는 값이 없어서 그리지 않는다 */
  function movingAverage(bars, n) {
    var sum = 0;
    var out = [];
    bars.forEach(function (b, i) {
      sum += b.close;
      if (i >= n) { sum -= bars[i - n].close; }
      if (i >= n - 1) { out.push({ time: b.time, value: sum / n }); }
    });
    return out;
  }

  function validRows(ohlcv) {
    return ((ohlcv && ohlcv.rows) || []).filter(function (r) {
      return Array.isArray(r) && r.length === 6 && /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && r.slice(1).every(isNum);
    });
  }

  /**
   * opts: { box, ohlcv, money(value) → 글자, dividends [{period_end, dps}], word("배당"|"분배금") }
   * 그릴 수 있으면 { resize } 를, 없으면 null 을 돌려준다
   */
  function mount(opts) {
    var LW = window.LightweightCharts;
    var rows = validRows(opts.ohlcv);
    if (!LW || rows.length < 5) { return null; }
    var view = { unit: "day", style: "candle", range: "3m", ma: { 5: true, 20: true, 60: true, 120: false } };
    var isUsd = opts.ohlcv.currency === "USD";

    opts.box.innerHTML =
      '<div class="reit-ct-tools">' +
        '<div class="reit-seg" role="group" aria-label="캔들 단위" data-role="unit"></div>' +
        '<div class="reit-seg" role="group" aria-label="차트 기간" data-role="range"></div>' +
        '<div class="reit-seg" role="group" aria-label="차트 모양" data-role="style"></div>' +
        '<div class="reit-ma" role="group" aria-label="이동평균선" data-role="ma"></div>' +
      "</div>" +
      '<p class="reit-ct-read" data-role="read" aria-live="polite"></p>' +
      '<div class="reit-ct-plot" data-role="plot"></div>' +
      '<p class="source-note reit-ct-src">' + esc(opts.ohlcv.source || "") + " · " + esc(Common.formatDate(rows[rows.length - 1][0])) +
        "까지 (실시간 아님) · 차트: " +
        '<a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">TradingView</a> Lightweight Charts</p>';
    var part = function (name) { return opts.box.querySelector('[data-role="' + name + '"]'); };
    var plot = part("plot");

    var chart = LW.createChart(plot, {
      width: plot.clientWidth || 300, height: parseFloat(cssVar(HEIGHT_VAR)) || 360,
      layout: { background: { type: "solid", color: "transparent" }, textColor: cssVar("--color-text-sub"), fontFamily: cssVar("--font-base"), fontSize: parseFloat(cssVar("--fs-xxs")) || 11 },
      grid: { vertLines: { color: cssVar("--color-label") }, horzLines: { color: cssVar("--color-label") } },
      rightPriceScale: { borderColor: cssVar("--color-line"), scaleMargins: { top: 0.08, bottom: 0.26 } },
      timeScale: { borderColor: cssVar("--color-line"), rightOffset: 2, minBarSpacing: 1 },
      crosshair: { mode: LW.CrosshairMode ? LW.CrosshairMode.Normal : 0, vertLine: { labelVisible: false } },
      localization: { locale: "ko-KR", dateFormat: "yyyy.MM.dd", priceFormatter: function (v) { return isUsd ? v.toFixed(2) : Math.round(v).toLocaleString("ko-KR"); } },
      handleScroll: { vertTouchDrag: false }, handleScale: { axisPressedMouseMove: { price: false } }
    });
    var up = cssVar("--color-up");
    var down = cssVar("--color-down");
    var candle = chart.addCandlestickSeries({ upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down, priceLineVisible: true });
    var line = chart.addLineSeries({ color: cssVar("--color-text"), lineWidth: 2, priceLineVisible: false, visible: false, lastValueVisible: false, crosshairMarkerRadius: 4 });
    var volume = chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    var maSeries = MA_LIST.map(function (m) {
      return chart.addLineSeries({ color: cssVar(m.color), lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    });

    var bars = [];
    var byTime = {};
    var maByTime = [];

    function markersFor(list) {
      var out = [];
      (opts.dividends || []).forEach(function (d) {
        var bar = list.filter(function (b) { return b.time >= d.period_end; })[0];
        if (bar && d.period_end >= list[0].time) {
          out.push({ time: bar.time, position: "belowBar", shape: "circle", color: cssVar("--color-gold"), text: opts.word === "분배금" ? "분" : "배", size: 0.6 });
        }
      });
      return out.sort(function (a, b) { return a.time < b.time ? -1 : 1; });
    }

    function applyData() {
      bars = toBars(rows, view.unit);
      byTime = {};
      bars.forEach(function (b, i) { byTime[b.time] = { bar: b, prev: i > 0 ? bars[i - 1].close : null }; });
      candle.setData(bars);
      line.setData(bars.map(function (b) { return { time: b.time, value: b.close }; }));
      volume.setData(bars.map(function (b) { return { time: b.time, value: b.volume, color: (b.close >= b.open ? up : down) + "80" }; }));
      maByTime = MA_LIST.map(function (m, i) {
        var data = movingAverage(bars, m.n);
        maSeries[i].setData(data);
        var map = {};
        data.forEach(function (d) { map[d.time] = d.value; });
        return map;
      });
      var marks = markersFor(bars);
      candle.setMarkers(marks);
      line.setMarkers(marks);
      applyStyle();
      applyRange();
      readout(null);
    }

    function applyStyle() {
      candle.applyOptions({ visible: view.style === "candle" });
      line.applyOptions({ visible: view.style === "line" });
      MA_LIST.forEach(function (m, i) { maSeries[i].applyOptions({ visible: !!view.ma[m.n] }); });
    }

    function applyRange() {
      var last = bars[bars.length - 1].time;
      var d = new Date(last + "T00:00:00");
      d.setMonth(d.getMonth() - RANGES.filter(function (r) { return r.key === view.range; })[0].months);
      var from = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      var first = 0;
      while (first < bars.length - 1 && bars[first].time < from) { first += 1; }
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(-0.5, first - 0.5), to: bars.length + 1 });
    }

    /** 위쪽 한 줄: 짚은 날(없으면 마지막 날)의 시·고·저·종·거래량·이동평균 */
    function readout(time) {
      var hit = byTime[time] || byTime[bars[bars.length - 1].time];
      var b = hit.bar;
      var pct = isNum(hit.prev) && hit.prev > 0 ? (b.close - hit.prev) / hit.prev * 100 : null;
      var cls = pct > 0 ? "num-up" : (pct < 0 ? "num-down" : "");
      part("read").innerHTML = "<b>" + esc(Common.formatDate(b.time)) + "</b>" +
        [["시작", b.open], ["고가", b.high], ["저가", b.low], ["종가", b.close]].map(function (x) {
          return '<span>' + x[0] + " <b>" + esc(opts.money(x[1])) + "</b></span>";
        }).join("") +
        (isNum(pct) ? '<span class="' + cls + '">' + (pct > 0 ? "+" : "") + pct.toFixed(2) + "%</span>" : "") +
        "<span>거래량 <b>" + esc(Common.formatNumber(b.volume)) + "</b></span>";
      MA_LIST.forEach(function (m, i) {
        var el = part("ma").querySelector('[data-ma="' + m.n + '"] .reit-ma-v');
        if (el) { el.textContent = isNum(maByTime[i][b.time]) ? (isUsd ? maByTime[i][b.time].toFixed(2) : Common.formatNumber(Math.round(maByTime[i][b.time]))) : ""; }
      });
    }

    function segHtml(list, current, attr) {
      return list.map(function (o) {
        return '<button type="button" class="reit-seg-btn' + (o.key === current ? " is-active" : "") + '" data-' + attr + '="' + o.key + '" aria-pressed="' + (o.key === current) + '">' + o.label + "</button>";
      }).join("");
    }

    function renderTools() {
      part("unit").innerHTML = segHtml(UNITS, view.unit, "unit");
      part("range").innerHTML = segHtml(RANGES, view.range, "range");
      part("style").innerHTML = segHtml([{ key: "candle", label: "캔들" }, { key: "line", label: "선" }], view.style, "style");
      part("ma").innerHTML = '<span class="reit-ma-label">이동평균</span>' + MA_LIST.map(function (m) {
        return '<button type="button" class="reit-ma-btn' + (view.ma[m.n] ? " is-active" : "") + '" data-ma="' + m.n + '" aria-pressed="' + !!view.ma[m.n] + '">' +
          '<span class="reit-ma-dot" style="background: var(' + m.color + ')" aria-hidden="true"></span>' + m.n + ' <span class="reit-ma-v"></span></button>';
      }).join("");
    }

    opts.box.addEventListener("click", function (event) {
      var b = event.target.closest("button");
      if (!b) { return; }
      var unit = b.getAttribute("data-unit");
      var range = b.getAttribute("data-range");
      var style = b.getAttribute("data-style");
      var ma = b.getAttribute("data-ma");
      if (unit) { view.unit = unit; if (unit !== "day") { view.range = "1y"; } renderTools(); applyData(); }
      if (range) { view.range = range; renderTools(); applyRange(); readout(null); }
      if (style) { view.style = style; renderTools(); applyStyle(); readout(null); }
      if (ma) { view.ma[ma] = !view.ma[ma]; renderTools(); applyStyle(); readout(null); }
    });
    chart.subscribeCrosshairMove(function (param) { readout(param && param.time ? param.time : null); });

    function resize() {
      if (plot.clientWidth > 0) { chart.applyOptions({ width: plot.clientWidth }); }
    }
    if (window.ResizeObserver) { new ResizeObserver(resize).observe(plot); } else { window.addEventListener("resize", resize); }

    renderTools();
    applyData();
    return { resize: resize };
  }

  // ---------------------------------------------------------------------
  // 해외 리츠: TradingView 공식 위젯 (Advanced Chart). 시세는 TradingView 가 직접 보여주고, 이 사이트는 저장하지 않는다
  // ---------------------------------------------------------------------
  var TV_SCRIPT = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
  var TV_NASDAQ = ["EQIX"];      // 나머지 9개는 뉴욕증권거래소(NYSE)

  function mountLive(box, ticker) {
    var symbol = (TV_NASDAQ.indexOf(ticker) !== -1 ? "NASDAQ:" : "NYSE:") + ticker;
    box.innerHTML = '<div class="reit-tv-box"><div class="tradingview-widget-container reit-tv"><div class="tradingview-widget-container__widget"></div>' +
      '<div class="tradingview-widget-copyright source-note"><a href="https://kr.tradingview.com/" rel="noopener nofollow" target="_blank">TradingView</a> 제공 차트 · 15분쯤 늦은 시세 · 이 사이트에는 저장하지 않아요</div></div></div>';
    var s = document.createElement("script");
    s.src = TV_SCRIPT;
    s.async = true;
    s.text = JSON.stringify({ autosize: true, symbol: symbol, interval: "D", timezone: "Asia/Seoul", theme: "dark", style: "1", locale: "kr",
      allow_symbol_change: false, hide_side_toolbar: true, save_image: false, calendar: false, support_host: "https://www.tradingview.com" });
    box.querySelector(".reit-tv").appendChild(s);
  }

  return { mount: mount, mountLive: mountLive, validRows: validRows };
})();
