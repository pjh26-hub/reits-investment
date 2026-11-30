/* ==========================================================================
   js/reit-marketing.js — 리츠 상세 화면의 마케팅 보드

   흐름(STP → 4P → 반응 보기)
     누구에게 말할까   타깃 3종마다 '메시지 점수' (같은 종류 리츠 안에서의 순위로 계산, 투자하기 좋다는 뜻이 아님)
     광고 시안실       타깃 × 채널(인스타 피드·스토리·카톡·건물 앞 전광판) 미리보기 + 문구 고치기 + 광고 규정 자동 검사
     A/B 문구 투표     두 문구에 표를 눌러 바로 결과 보기 (이 기기에만 저장)
     포지셔닝 맵       같은 종류 리츠들 사이에서 이 리츠의 자리 (축을 바꿀 수 있음)
     캠페인 달력       배당이 나온 달 + 2030의 일정
     SWOT · 4P         전부 데이터에서 규칙으로 뽑는다

   꼭 지킬 것
     - 숫자·이름은 data/*.json 과 그 값으로 계산한 것만. 값이 없으면 그 문구·칸을 만들지 않는다.
     - 채널·걱정·일정 같은 정성 내용은 "팀이 정한 가정"이라고 화면에 적는다.
     - 거래가 멈춘 것으로 보이는 리츠(Common.tradingHalt)는 광고 시안을 만들지 않는다.
     - 배당수익률이 주의 기준(Common.YIELD_CAUTION_PCT) 이상이면 광고 문구와 강점에 쓰지 않는다.
     - 문구는 Common.checkBannedWords 를 통과해야 하고, 위험 고지·출처·기준일은 시안에서 지울 수 없다.
   ========================================================================== */
window.ReitMarketing = (function () {
  "use strict";

  var ctx = null;
  var state = { target: null, channel: "feed", pick: "A", edited: {}, x: "price", y: "yield" };
  var AB_KEY = "reits-ab";

  // 팀이 정한 가정 (조사 결과가 아님) — 화면에도 그렇게 적는다
  var PERSONA = {
    student: { metric: "price", channel: "story", where: "캠퍼스·카페, 인스타 스토리", worry: "주식도 어려운데 부동산은 더 어려울 것 같아요", talk: "커피 값으로 바꿔서 말하기" },
    rookie: { metric: "wale", channel: "kakao", where: "출퇴근길, 카톡 공유", worry: "첫 월급을 잃을까 봐 걱정돼요", talk: "세입자 계약 기간부터 말하기" },
    renter: { metric: "yield", channel: "feed", where: "집·퇴근 후, 인스타 피드", worry: "월세 내기도 빠듯해요", talk: "배당이 나온 달을 보여 주기" }
  };
  var CHANNELS = [
    { key: "feed", label: "인스타 피드" }, { key: "story", label: "인스타 스토리" },
    { key: "kakao", label: "카톡 공유" }, { key: "ooh", label: "건물 앞 전광판" }
  ];
  var MOMENTS = {   // 2030의 일정 (팀이 정한 가정)
    student: { 3: "개강", 9: "개강", 6: "방학", 12: "방학" },
    rookie: { 1: "상반기 입사", 7: "하반기 입사", 2: "연말정산" },
    renter: { 2: "이사철", 8: "이사철", 12: "재계약 고민" }
  };

  // 앞으로의 수익을 말하거나 사라고 하는 표현 (금지어 목록과 따로 검사한다)
  var FUTURE_WORDS = ["오를", "오르는", "오른다", "오릅", "올라요", "수익이 나", "벌 수", "벌어", "두 배", "불어나", "돈 되는", "사세요", "매수", "지금 사", "놓치"];

  function $(id) { return document.getElementById(id); }
  function esc(v) { return Common.escapeHtml(v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }

  function josa(word, withFinal, without) {
    var code = String(word).charCodeAt(String(word).length - 1) - 0xAC00;
    if (code < 0 || code > 11171) { return withFinal + "(" + without + ")"; }
    return code % 28 !== 0 ? withFinal : without;
  }

  function targetInfo(key) { return Common.TARGETS.filter(function (t) { return t.key === key; })[0]; }
  function pctText(v, d) { return (v > 0 ? "+" : "") + v.toFixed(isNum(d) ? d : 1) + "%"; }

  // ---------------------------------------------------------------------
  // 비교 기준과 순위 (같은 종류, 거래가 멈추지 않은 상품만)
  // ---------------------------------------------------------------------
  function cleanYield(p) { return isNum(p.priceYield) && p.priceYield < Common.YIELD_CAUTION_PCT ? p.priceYield : null; }

  var METRICS = {
    price: { label: "1주 가격", low: true, get: function (p) { return p.price; }, fmt: function (v) { return Common.formatWon(v); }, axis: function (v) { return Common.formatNumber(Math.round(v)) + "원"; } },
    yield: { label: "주가 기준 배당수익률", low: false, get: function (p) { return p.priceYield; }, rankGet: cleanYield, fmt: function (v) { return v.toFixed(2) + "%"; }, axis: function (v) { return Math.round(v) + "%"; }, cap: 20 },
    wale: { label: "세입자 계약 기간(WALE)", low: false, get: function (p) { return isNum(p.waleYears) && p.waleYears > 0 ? p.waleYears : null; }, fmt: function (v) { return v.toFixed(2) + "년"; }, axis: function (v) { return v.toFixed(0) + "년"; } },
    pnav: { label: "P/NAV", low: true, get: function (p) { return p.pNav; }, fmt: function (v) { return v.toFixed(2) + "배"; }, axis: function (v) { return v.toFixed(1) + "배"; } },
    cap: { label: "시가총액", low: false, get: function (p) { return p.marketCap; }, fmt: function (v) { return ReitBoard.eok(v); }, axis: function (v) { return v >= 1e12 ? (v / 1e12).toFixed(1).replace(/\.0$/, "") + "조" : Math.round(v / 1e8 / 100) * 100 + "억"; } },
    year: { label: "최근 1년 주가", low: false, get: function (p) { return isNum(p.yearlyChangePct) ? p.yearlyChangePct : null; }, fmt: function (v) { return pctText(v); }, axis: function (v) { return Math.round(v) + "%"; } }
  };

  function peers() {
    return ctx.products.filter(function (p) { return p.type === ctx.product.type && !Common.tradingHalt(p); });
  }

  /** → {rank, n, score(0~100)} 또는 null. 값이 있는 상품이 3개 이상일 때만 */
  function rankOf(key) {
    var m = METRICS[key];
    var get = m.rankGet || m.get;
    var mine = get(ctx.product);
    if (!isNum(mine) || Common.tradingHalt(ctx.product)) { return null; }
    var values = peers().map(get).filter(isNum);
    if (values.length < 3) { return null; }
    var better = values.filter(function (v) { return m.low ? v < mine : v > mine; }).length;
    return { rank: better + 1, n: values.length, score: Math.round((values.length - 1 - better) / (values.length - 1) * 100) };
  }

  // 순위를 자연스러운 말로: 위쪽 절반이면 좋은 쪽에서, 아래쪽 절반이면 반대쪽에서 센다
  var RANK_WORDS = { price: ["낮", "높"], pnav: ["낮", "높"], yield: ["높", "낮"], wale: ["길", "짧"], cap: ["크", "작"], year: ["높", "낮"] };
  var WORD_FORMS = { "낮": ["낮아요", "낮음"], "높": ["높아요", "높음"], "길": ["길어요", "김"], "짧": ["짧아요", "짧음"], "크": ["커요", "큼"], "작": ["작아요", "작음"] };
  function rankText(key, r, noun) {
    var top = r.score >= 50;
    var word = WORD_FORMS[RANK_WORDS[key][top ? 0 : 1]][noun ? 1 : 0];
    var place = top ? r.rank : r.n - r.rank + 1;
    return r.n + "개 중 " + (place === 1 ? "가장 " : place + "번째로 ") + word;
  }

  function targetScores() {
    return Common.TARGETS.map(function (t) {
      var per = PERSONA[t.key];
      return { key: t.key, label: t.label, persona: per, metric: METRICS[per.metric], rank: rankOf(per.metric), value: METRICS[per.metric].get(ctx.product) };
    });
  }

  var CLEAR_SCORE = 50;      // 이 점수 이상일 때만 "뚜렷하다"고 말한다

  function bestTarget() {
    var list = targetScores().filter(function (s) { return s.rank && s.rank.score >= CLEAR_SCORE; }).sort(function (a, b) { return b.rank.score - a.rank.score; });
    return list.length ? list[0] : null;
  }

  // ---------------------------------------------------------------------
  // 데이터에서 뽑는 재료
  // ---------------------------------------------------------------------
  function cups() {
    var c = Common.COFFEE.price;
    return isNum(ctx.product.price) && isNum(c) && c > 0 ? Math.ceil(ctx.product.price / c) : null;
  }

  /** 대표 건물 이름 하나 (연면적이 가장 큰 건물 → 확인한 대표 자산 → 해외 대표 자산) */
  function building() {
    var list = ctx.assets.slice().filter(function (a) { return a.name; }).sort(function (a, b) { return (b.floor_area_m2 || 0) - (a.floor_area_m2 || 0); });
    var name = list.length ? list[0].name : null;
    if (!name && ctx.global && ctx.global.properties && ctx.global.properties[0]) { name = ctx.global.properties[0].name; }
    if (!name && ctx.profile && ctx.profile.holdings && ctx.profile.holdings[0]) { name = ctx.profile.holdings[0].name; }
    return name ? String(name).replace(/\s*\(.*?\)\s*/g, "").trim() : null;
  }

  function typeName() {
    return ctx.product.type === "reit" ? ctx.product.assetType : null;
  }

  var REGION_SHORT = { "경상남도": "경남", "경상북도": "경북", "전라남도": "전남", "전라북도": "전북", "충청남도": "충남", "충청북도": "충북" };

  function regions() {
    var count = {};
    ctx.assets.forEach(function (a) {
      var key = String(a.address || "").trim().split(/\s+/)[0];
      key = REGION_SHORT[key] || key.replace(/(통합특별시|특별자치시|특별자치도|특별시|광역시|도)$/, "");
      if (key) { count[key] = (count[key] || 0) + 1; }
    });
    return Object.keys(count).map(function (k) { return { name: k, n: count[k] }; }).sort(function (a, b) { return b.n - a.n; });
  }

  function wonText() { return isNum(ctx.product.price) ? Common.formatWon(ctx.product.price) : null; }

  // ---------------------------------------------------------------------
  // 광고 문구: 타깃마다 A·B 두 개. 필요한 값이 없으면 만들지 않는다
  // ---------------------------------------------------------------------
  function copies(target) {
    var p = ctx.product;
    var c = cups();
    var b = building();
    var won = wonText();
    var type = typeName();
    var out = {};
    function add(key, head, sub, sources, past) { out[key] = { key: key, head: head, sub: sub, sources: sources, past: !!past }; }

    if (target === "student") {
      if (c && won && c <= 10) {
        add("A", "커피 " + c + "잔 값으로\n만나는 " + p.name, "1주 " + won + " · " + Common.formatPriceBasis(p), ["prices"]);
      } else if (won) {
        add("A", "커피 한 잔 마시며 읽는\n" + p.name + " 이야기", "1주 " + won + " · " + Common.formatPriceBasis(p), ["prices"]);
      }
      if (b) {
        add("B", "매일 지나던 " + b + ",\n누가 가지고 있을까?", p.name + josa(p.name, "이", "가") + " 투자한 곳이에요", [p.type === "global" ? "global_properties" : (ctx.assets.length ? "assets" : "reit_profiles")]);
      } else if (type) {
        add("B", type + " 건물 이야기,\n커피 값에서 시작해요", p.name, ["reits"]);
      } else if (p.type === "etf") {
        add("B", "여러 리츠를 한 묶음으로,\n커피 값에서 시작해요", p.name, ["prices"]);
      }
    } else if (target === "rookie") {
      if (isNum(p.waleYears) && p.waleYears > 0) {
        add("A", "세입자 계약이\n평균 " + p.waleYears.toFixed(1) + "년 남은 건물들", p.name + " · WALE " + p.waleYears.toFixed(2) + "년", ["metrics"]);
      } else if (won) {
        add("A", "첫 월급으로 배우는\n부동산 한 걸음", p.name + " · 1주 " + won, ["prices"]);
      }
      if (type || won) { add("B", "출근길에 보던 그 건물,\n알고 보니 리츠", p.name + (type ? " · 대표 자산 " + type : ""), ["reits"]); }
    } else {
      if (ctx.recent.length && !ctx.specials.length) {
        add("A", "월세는 매달 내는데\n" + ctx.months.join("·") + "월엔 " + ctx.word + josa(ctx.word, "이", "가") + " 나온 곳",
          "지난 1년 1주당 " + ctx.money(ctx.total) + " (" + ctx.recent.length + "번, 세전)", ["dividends"], true);
      }
      add(out.A ? "B" : "A", "월세 내는 쪽 말고\n받는 쪽 이야기도 들어 보기", p.name + (type ? " · 대표 자산 " + type : ""), [type ? "reits" : "prices"]);
      if (!out.B && won && c) { add("B", "이번 달 월세 말고\n커피 " + c + "잔 값의 공부", p.name + " · 1주 " + won, ["prices"]); }
    }
    return out;
  }

  function currentCopy() {
    var list = copies(state.target);
    if (!list[state.pick]) { state.pick = list.A ? "A" : "B"; }
    var base = list[state.pick];
    if (!base) { return null; }
    var key = state.target + state.pick;
    return Object.assign({}, base, { head: state.edited[key] !== undefined ? state.edited[key] : base.head, original: base.head });
  }

  function sourceLine(copy) {
    return Common.getSourceText(ctx.meta, copy.sources);
  }

  /** 광고 규정 자동 검사 → [{ok, text}] */
  function checks(copy) {
    var banned = Common.checkBannedWords(copy.head + " " + copy.sub);
    var files = (ctx.meta && ctx.meta.files) || {};
    var hasSource = copy.sources.every(function (k) { return files[k] && files[k].source && files[k].as_of; });
    var numbers = function (t) { return String(t).match(/\d+(?:[,.]\d+)*/g) || []; };
    var allowed = numbers(copy.original + " " + copy.sub);
    var extra = numbers(copy.head).filter(function (n) { return allowed.indexOf(n) === -1; });
    var future = FUTURE_WORDS.filter(function (w) { return copy.head.indexOf(w) !== -1; });
    return [
      { ok: banned.ok, text: banned.ok ? "쓰면 안 되는 표현이 없어요" : "쓸 수 없는 표현이 있어요: " + banned.found.join(", ") },
      { ok: !extra.length, text: extra.length ? "데이터에 없는 숫자예요: " + extra.join(", ") : "모든 숫자가 데이터에서 왔어요" },
      { ok: true, text: "위험 고지(원금 손실 가능)가 자동으로 붙어요" },
      { ok: hasSource, text: hasSource ? "출처와 기준일이 붙어요" : "출처나 기준일이 없어요" },
      { ok: !future.length, text: future.length ? "앞으로의 수익을 말하거나 사라고 하는 표현이에요: " + future.join(", ") : "앞으로의 수익을 말하지 않아요" },
      { ok: !copy.past || /지난/.test(copy.sub), text: copy.past ? "배당은 '지난 기록'이라고 밝혔어요" : "배당을 앞세우지 않았어요" },
      { ok: copy.head.trim().length > 0 && copy.head.length <= 60, text: copy.head.length > 60 ? "문구가 너무 길어요 (60자까지)" : "문구 길이 " + copy.head.replace(/\n/g, "").length + "자" }
    ];
  }

  // ---------------------------------------------------------------------
  // 패널 1. 누구에게 말할까
  // ---------------------------------------------------------------------
  function whyText(s) {
    var kind = ctx.product.type === "reit" ? "국내 리츠" : (ctx.product.type === "etf" ? "리츠 ETF" : "해외 리츠");
    if (s.rank) { return s.metric.label + " " + s.metric.fmt(s.value) + " · " + kind + " " + rankText(s.persona.metric, s.rank); }
    if (s.persona.metric === "yield" && isNum(s.value) && s.value >= Common.YIELD_CAUTION_PCT) {
      return "배당수익률 " + s.value.toFixed(1) + "%는 특별 배당이 섞였을 수 있어 앞세우지 않아요";
    }
    return s.metric.label + ": " + Common.NA;
  }

  function renderWho() {
    var best = bestTarget();
    $("mk-who").innerHTML = '<div class="mk-who-list">' + targetScores().map(function (s) {
      var on = s.key === state.target;
      var why = whyText(s);
      return '<button type="button" class="mk-who-row' + (on ? " is-active" : "") + '" data-target="' + s.key + '" aria-pressed="' + on + '">' +
        '<span class="mk-who-head"><b>' + esc(s.label) + "</b>" + (best && best.key === s.key ? '<span class="mk-tag">가장 뚜렷한 메시지</span>' : "") +
        '<span class="mk-who-score">' + (s.rank ? s.rank.score + "점" : "—") + "</span></span>" +
        '<span class="mk-bar"><i style="width:' + (s.rank ? Math.max(2, s.rank.score) : 0) + '%"></i></span>' +
        '<span class="mk-who-why">' + esc(why) + "</span></button>";
    }).join("") + "</div>" +
      '<dl class="mk-persona"><div><dt>어디서 만날까</dt><dd>' + esc(PERSONA[state.target].where) + "</dd></div>" +
      "<div><dt>마음속 걱정</dt><dd>“" + esc(PERSONA[state.target].worry) + "”</dd></div>" +
      "<div><dt>어떻게 말할까</dt><dd>" + esc(PERSONA[state.target].talk) + "</dd></div></dl>" +
      '<p class="source-note">점수 = 같은 종류 안에서의 순위를 0~100으로 바꾼 값(대학생은 1주 가격, 사회초년생은 WALE, 월세 1인가구는 배당수익률). 배당수익률이 ' + Common.YIELD_CAUTION_PCT + '% 이상이면 특별 배당이 섞였을 수 있어 순위에서 뺐어요. 광고에서 강조할 숫자가 뚜렷한 정도이고, 투자하기 좋다는 뜻이 아니에요. 장소·걱정은 팀이 정한 가정이에요.</p>';
  }

  // ---------------------------------------------------------------------
  // 패널 2. 광고 시안실
  // ---------------------------------------------------------------------
  function headHtml(text) { return esc(text).replace(/\n/g, "<br>"); }

  function legalHtml(copy) {
    return '<span class="mk-legal">' + esc(Common.getCardDisclaimer(ctx.meta, copy.sources)) + "</span>";
  }

  function mockHtml(copy) {
    var p = ctx.product;
    var b = building();
    var initial = esc(p.name.slice(0, 1));
    var who = esc(targetInfo(state.target).label);
    if (state.channel === "story") {
      return '<div class="mk-phone mk-phone--story"><span class="mk-story-bar"><i></i><i></i><i></i></span>' +
        '<span class="mk-acc"><span class="mk-ava">' + initial + '</span><b>리츠 투자</b><span>광고</span></span>' +
        '<p class="mk-story-head">' + headHtml(copy.head) + '</p><p class="mk-sub">' + esc(copy.sub) + "</p>" + legalHtml(copy) +
        '<span class="mk-cta">더 알아보기</span></div>';
    }
    if (state.channel === "kakao") {
      return '<div class="mk-phone mk-phone--chat"><p class="mk-chat-date">오늘</p><div class="mk-chat-row"><span class="mk-ava">' + initial + '</span>' +
        '<div><span class="mk-chat-name">' + who + ' 친구</span><div class="mk-bubble">이거 봤어? 우리 동네 얘기인데</div>' +
        '<div class="mk-card"><div class="mk-card-img"><p>' + headHtml(copy.head) + '</p></div><div class="mk-card-body"><b>' + esc(p.name) + '</b><p class="mk-sub">' + esc(copy.sub) + "</p>" + legalHtml(copy) +
        '<span class="mk-card-btn">자세히 보기</span></div></div></div></div></div>';
    }
    if (state.channel === "ooh") {
      return '<div class="mk-ooh"><div class="mk-ooh-sky" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>' +
        '<div class="mk-ooh-screen"><span class="mk-ooh-place">' + (b ? esc(b) + " 앞" : "길거리 전광판") + '</span><p class="mk-ooh-head">' + headHtml(copy.head) + '</p><p class="mk-sub">' + esc(copy.sub) + "</p>" + legalHtml(copy) + "</div>" +
        '<div class="mk-ooh-pole" aria-hidden="true"></div></div>';
    }
    return '<div class="mk-phone"><span class="mk-acc"><span class="mk-ava">' + initial + '</span><b>리츠 투자</b><span>광고</span></span>' +
      '<div class="mk-feed-img"><span class="mk-feed-kicker">' + who + '에게</span><p class="mk-feed-head">' + headHtml(copy.head) + '</p><p class="mk-sub">' + esc(copy.sub) + "</p>" + legalHtml(copy) + "</div>" +
      '<span class="mk-feed-cta">자세히 알아보기 <span aria-hidden="true">›</span></span>' +
      '<span class="mk-feed-icons" aria-hidden="true">♡ ○ ▷</span></div>';
  }

  function renderStudio() {
    var box = $("mk-studio");
    if (Common.tradingHalt(ctx.product)) {
      box.innerHTML = '<p class="notice">' + esc(Common.haltText(ctx.product)) + " 그래서 이 리츠는 광고 시안을 만들지 않아요.</p>";
      return;
    }
    var list = copies(state.target);
    var copy = currentCopy();
    if (!copy) { box.innerHTML = '<p class="notice">이 타깃에 쓸 수 있는 데이터가 없어서 문구를 만들지 않았어요.</p>'; return; }
    box.innerHTML =
      '<div class="reit-seg reit-seg--wide" role="group" aria-label="광고 채널">' + CHANNELS.map(function (c) {
        return '<button type="button" class="reit-seg-btn' + (c.key === state.channel ? " is-active" : "") + '" data-channel="' + c.key + '" aria-pressed="' + (c.key === state.channel) + '">' + c.label + "</button>";
      }).join("") + "</div>" +
      '<div class="mk-studio"><div class="mk-stage" id="mk-stage"></div><div class="mk-side">' +
        '<span class="field-label">누구에게</span><div class="chip-row">' + Common.TARGETS.map(function (t) {
          return '<button type="button" class="chip' + (t.key === state.target ? " is-active" : "") + '" data-target="' + t.key + '" aria-pressed="' + (t.key === state.target) + '">' + esc(t.label) + "</button>";
        }).join("") + "</div>" +
        '<span class="field-label">문구 고르기</span><div class="chip-row">' + ["A", "B"].filter(function (k) { return list[k]; }).map(function (k) {
          return '<button type="button" class="chip' + (k === state.pick ? " is-active" : "") + '" data-pick="' + k + '" aria-pressed="' + (k === state.pick) + '">' + k + "안</button>";
        }).join("") + "</div>" +
        '<label class="field"><span class="field-label">직접 고쳐 보기 (쓰면 안 되는 말을 넣어 보세요)</span><textarea class="textarea mk-edit" id="mk-edit" maxlength="80" rows="2">' + esc(copy.head) + "</textarea></label>" +
        '<div class="mk-check" id="mk-check" aria-live="polite"></div>' +
        '<div class="reit-actions" id="mk-actions"></div><p class="source-note" id="mk-msg" role="status"></p></div></div>' +
      '<p class="source-note">화면용 시안이에요. 실제로 집행한 광고가 아니고, 위험 고지와 출처는 지울 수 없어요.</p>';
    paintStudio();
  }

  function paintStudio() {
    var copy = currentCopy();
    if (!copy || !$("mk-stage")) { return; }
    $("mk-stage").innerHTML = mockHtml(copy);
    var list = checks(copy);
    var pass = list.every(function (c) { return c.ok; });
    $("mk-check").innerHTML = '<p class="mk-check-title ' + (pass ? "is-pass" : "is-fail") + '">' + (pass ? "✓ 광고 규정 검사 통과" : "✕ 고쳐야 쓸 수 있어요") + "</p><ul>" +
      list.map(function (c) { return '<li class="' + (c.ok ? "is-pass" : "is-fail") + '">' + (c.ok ? "✓ " : "✕ ") + esc(c.text) + "</li>"; }).join("") + "</ul>";
    $("mk-stage").classList.toggle("is-blocked", !pass);
    $("mk-actions").innerHTML = '<button type="button" class="btn btn-primary" data-copy="1"' + (pass ? "" : " disabled") + ">문구 복사</button>" +
      (ctx.product.type === "reit" ? '<a class="btn btn-ghost" href="card.html?id=' + encodeURIComponent(ctx.product.key) + "&target=" + state.target + '">이미지 카드 만들기</a>' : "");
  }

  // ---------------------------------------------------------------------
  // 패널 3. A/B 문구 투표 (이 기기에만 저장)
  // ---------------------------------------------------------------------
  function readVotes() { try { return JSON.parse(window.localStorage.getItem(AB_KEY)) || {}; } catch (e) { return {}; } }
  function writeVotes(v) { try { window.localStorage.setItem(AB_KEY, JSON.stringify(v)); } catch (e) { /* 저장이 막힌 브라우저 */ } }
  function voteKey() { return ctx.product.key + ":" + state.target; }

  function renderVote() {
    var box = $("mk-vote");
    var list = copies(state.target);
    if (Common.tradingHalt(ctx.product) || !list.A || !list.B) {
      box.innerHTML = '<p class="notice">비교할 문구 두 개를 만들 수 없는 상품이에요.</p>';
      return;
    }
    var v = readVotes()[voteKey()] || { A: 0, B: 0 };
    var sum = v.A + v.B;
    var win = sum && v.A !== v.B ? (v.A > v.B ? "A" : "B") : null;
    box.innerHTML = '<p class="mk-vote-q">' + esc(targetInfo(state.target).label + josa(targetInfo(state.target).label, "이라면", "라면")) + " 어느 쪽을 더 누르고 싶나요?</p>" +
      ["A", "B"].map(function (k) {
        var pct = sum ? v[k] / sum * 100 : 0;
        return '<button type="button" class="mk-vote-row' + (win === k ? " is-win" : "") + '" data-vote="' + k + '"><span class="mk-vote-fill" style="width:' + pct.toFixed(1) + '%" aria-hidden="true"></span>' +
          '<span class="mk-vote-k">' + k + '</span><span class="mk-vote-t">' + headHtml(list[k].head) + '</span><span class="mk-vote-n">' + (sum ? pct.toFixed(0) + "%" : "") + "<small>" + v[k] + "표</small></span></button>";
      }).join("") +
      '<div class="reit-actions"><button type="button" class="btn btn-ghost" data-vote-undo="1"' + (sum ? "" : " disabled") + '>처음부터 다시</button></div>' +
      '<p class="source-note">' + (sum ? sum + "표 · " : "") + "누를 때마다 1표예요. 이 기기에만 저장돼요. 발표할 때 손 든 사람 수만큼 누르면 바로 결과가 나와요.</p>";
  }

  // ---------------------------------------------------------------------
  // 패널 4. 포지셔닝 맵
  // ---------------------------------------------------------------------
  function niceTicks(min, max, n) {
    var span = (max - min) || 1;
    var step = Math.pow(10, Math.floor(Math.log10(span / n)));
    var err = span / n / step;
    step *= err >= 7.5 ? 10 : (err >= 3.5 ? 5 : (err >= 1.5 ? 2 : 1));
    var out = [];
    for (var v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) { out.push(Math.round(v / step) * step); }
    return out;
  }

  function median(list) {
    var s = list.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function usableMetrics() {
    return Object.keys(METRICS).filter(function (k) { return peers().filter(function (p) { return isNum(METRICS[k].get(p)); }).length >= 3; });
  }

  /** 포지셔닝 맵에 찍을 점 (상한을 넘는 값은 끝에 붙이고 over 로 표시) */
  function mapPoints(mx, my) {
    return peers().filter(function (p) { return isNum(mx.get(p)) && isNum(my.get(p)); }).map(function (p) {
      var x = mx.get(p);
      var y = my.get(p);
      return { p: p, x: mx.cap ? Math.min(x, mx.cap) : x, y: my.cap ? Math.min(y, my.cap) : y, rx: x, ry: y, over: !!((mx.cap && x > mx.cap) || (my.cap && y > my.cap)) };
    });
  }

  function fixAxes(keys) {
    if (keys.indexOf(state.x) === -1) { state.x = keys[0]; }
    if (keys.indexOf(state.y) === -1 || state.y === state.x) { state.y = keys.filter(function (k) { return k !== state.x; })[0]; }
  }

  function isSameType(p) { return !!ctx.product.assetType && p.assetType === ctx.product.assetType; }

  function axisRange(list, pad) {
    var min = Math.min.apply(null, list);
    var max = Math.max.apply(null, list);
    var gap = (max - min) * pad || 1;
    return { lo: min >= 0 ? Math.max(0, min - gap) : min - gap, hi: max + gap };
  }

  function renderMap() {
    var box = $("mk-map");
    var keys = usableMetrics();
    if (keys.length < 2) { box.innerHTML = '<p class="notice">비교할 값이 있는 상품이 적어서 지도를 그리지 않았어요.</p>'; return; }
    fixAxes(keys);
    var mx = METRICS[state.x];
    var my = METRICS[state.y];
    var pts = mapPoints(mx, my);
    var W = 560;
    var H = 380;
    var L = 84;
    var R = 44;
    var T = 18;
    var B = 56;
    function scale(list, from, to, pad) {
      var r = axisRange(list, pad);
      return { lo: r.lo, hi: r.hi, at: function (v) { return from + (v - r.lo) / (r.hi - r.lo) * (to - from); } };
    }
    var sx = scale(pts.map(function (q) { return q.x; }), L, W - R, 0.08);
    var sy = scale(pts.map(function (q) { return q.y; }), H - B, T, 0.08);
    var midX = median(pts.map(function (q) { return q.x; }));
    var midY = median(pts.map(function (q) { return q.y; }));
    var me = pts.filter(function (q) { return q.p.key === ctx.product.key; })[0];
    var sameType = isSameType;
    pts.sort(function (a, b) { return (a.p.key === ctx.product.key ? 2 : (sameType(a.p) ? 1 : 0)) - (b.p.key === ctx.product.key ? 2 : (sameType(b.p) ? 1 : 0)); });

    var svg = '<svg class="mk-map-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc("포지셔닝 맵: 가로 " + mx.label + ", 세로 " + my.label) + '">';
    niceTicks(sx.lo, sx.hi, 5).forEach(function (v) {
      svg += '<line class="mk-grid" x1="' + sx.at(v).toFixed(1) + '" x2="' + sx.at(v).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '"></line><text class="mk-tick" x="' + sx.at(v).toFixed(1) + '" y="' + (H - B + 20) + '" text-anchor="middle">' + esc(mx.axis(v)) + (mx.cap && v >= mx.cap ? "+" : "") + "</text>";
    });
    niceTicks(sy.lo, sy.hi, 5).forEach(function (v) {
      svg += '<line class="mk-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy.at(v).toFixed(1) + '" y2="' + sy.at(v).toFixed(1) + '"></line><text class="mk-tick" x="' + (L - 8) + '" y="' + (sy.at(v) + 4).toFixed(1) + '" text-anchor="end">' + esc(my.axis(v)) + (my.cap && v >= my.cap ? "+" : "") + "</text>";
    });
    svg += '<line class="mk-mid" x1="' + sx.at(midX).toFixed(1) + '" x2="' + sx.at(midX).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '"></line><line class="mk-mid" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy.at(midY).toFixed(1) + '" y2="' + sy.at(midY).toFixed(1) + '"></line>';
    pts.forEach(function (q) {
      var mine = q.p.key === ctx.product.key;
      var cls = mine ? "is-me" : (sameType(q.p) ? "is-same" : "");
      svg += '<a href="' + Common.detailHref(q.p.key) + '" class="mk-pt ' + cls + (q.over ? " is-over" : "") + '" data-key="' + esc(q.p.key) + '" aria-label="' + esc(q.p.name + ", " + mx.label + " " + mx.fmt(q.rx) + ", " + my.label + " " + my.fmt(q.ry)) + '">' +
        '<circle class="mk-hit" cx="' + sx.at(q.x).toFixed(1) + '" cy="' + sy.at(q.y).toFixed(1) + '" r="14"></circle>' +
        '<circle class="mk-dot" cx="' + sx.at(q.x).toFixed(1) + '" cy="' + sy.at(q.y).toFixed(1) + '" r="' + (mine ? 9 : 5) + '"></circle></a>';
    });
    if (me) {
      var right = sx.at(me.x) > W - 150;
      svg += '<text class="mk-me-label" x="' + (sx.at(me.x) + (right ? -14 : 14)).toFixed(1) + '" y="' + (sy.at(me.y) + 5).toFixed(1) + '" text-anchor="' + (right ? "end" : "start") + '">' + esc(ctx.product.name) + "</text>";
    }
    svg += '<text class="mk-axis" x="' + ((L + W - R) / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(mx.label) + ' →</text><text class="mk-axis" x="14" y="' + ((T + H - B) / 2) + '" text-anchor="middle" transform="rotate(-90 14 ' + ((T + H - B) / 2) + ')">' + esc(my.label) + " →</text></svg>";

    var say = "";
    if (me) {
      say = "가운데 점선은 중간값이에요. " + ctx.product.name + josa(ctx.product.name, "은", "는") + " " + mx.label + josa(mx.label, "이", "가") + " 중간보다 <b>" + (me.x >= midX ? (state.x === "wale" ? "긴" : "높은") : (state.x === "wale" ? "짧은" : "낮은")) + "</b> 쪽, " +
        my.label + josa(my.label, "이", "가") + " 중간보다 <b>" + (me.y >= midY ? (state.y === "wale" ? "긴" : "높은") : (state.y === "wale" ? "짧은" : "낮은")) + "</b> 쪽에 있어요.";
    } else {
      say = esc(ctx.product.name) + josa(ctx.product.name, "은", "는") + " 두 값 가운데 " + Common.NA + "인 것이 있어서 지도에 없어요.";
    }
    function select(id, value) {
      return '<select class="select mk-select" id="' + id + '" aria-label="' + (id === "mk-x" ? "가로축" : "세로축") + '">' + keys.map(function (k) {
        return '<option value="' + k + '"' + (k === value ? " selected" : "") + ">" + esc(METRICS[k].label) + "</option>";
      }).join("") + "</select>";
    }
    var missing = peers().length - pts.length;
    box.innerHTML = '<div class="mk-axes"><label><span class="field-label">가로</span>' + select("mk-x", state.x) + '</label><label><span class="field-label">세로</span>' + select("mk-y", state.y) + "</label></div>" +
      '<div class="mk-map-wrap">' + svg + '<div class="reit-tip is-hidden" id="mk-tip"></div></div>' +
      '<ul class="mk-legend"><li><i class="is-me"></i>이 리츠</li>' + (ctx.product.assetType && ctx.product.type === "reit" ? '<li><i class="is-same"></i>같은 유형(' + esc(ctx.product.assetType) + ")</li>" : "") + "<li><i></i>" + (ctx.product.type === "reit" && ctx.product.assetType ? "다른 유형" : "다른 상품") + '</li><li><i class="is-over"></i>값이 너무 커서 끝에 붙인 점</li></ul>' +
      '<p class="mk-say">' + say + "</p>" +
      '<details class="mk-table"><summary>표로 보기</summary><table class="reit-daily"><thead><tr><th>이름</th><th>' + esc(mx.label) + "</th><th>" + esc(my.label) + "</th></tr></thead><tbody>" +
      pts.slice().sort(function (a, b) { return a.p.name.localeCompare(b.p.name, "ko"); }).map(function (q) { return "<tr><td>" + esc(q.p.name) + "</td><td>" + esc(mx.fmt(q.rx)) + "</td><td>" + esc(my.fmt(q.ry)) + "</td></tr>"; }).join("") + "</tbody></table></details>" +
      '<p class="source-note">점을 누르면 그 리츠로 가요.' + (missing > 0 ? " 값이 없는 " + missing + "개는 빠졌어요." : "") + " 어느 쪽이 좋다는 뜻이 아니라, 경쟁 상품 사이에서 어디에 서서 말할지 정하는 그림이에요.</p>";

    Array.prototype.forEach.call(box.querySelectorAll(".mk-pt"), function (a) {
      var q = pts.filter(function (z) { return z.p.key === a.getAttribute("data-key"); })[0];
      function show() {
        var tip = $("mk-tip");
        var wrap = box.querySelector(".mk-map-wrap").getBoundingClientRect();
        var dot = a.querySelector(".mk-dot").getBoundingClientRect();
        tip.innerHTML = "<b>" + esc(q.p.name) + "</b><br>" + esc(mx.label + " " + mx.fmt(q.rx)) + "<br>" + esc(my.label + " " + my.fmt(q.ry));
        tip.classList.remove("is-hidden");
        tip.style.left = Math.max(0, Math.min(dot.left - wrap.left + 14, wrap.width - tip.offsetWidth)) + "px";
        tip.style.top = Math.max(0, dot.top - wrap.top - tip.offsetHeight - 6) + "px";
      }
      a.addEventListener("mouseenter", show);
      a.addEventListener("focus", show);
      a.addEventListener("mouseleave", function () { $("mk-tip").classList.add("is-hidden"); });
      a.addEventListener("blur", function () { $("mk-tip").classList.add("is-hidden"); });
    });
  }

  // ---------------------------------------------------------------------
  // 패널 5. 캠페인 달력
  // ---------------------------------------------------------------------
  function renderCalendar() {
    var now = new Date().getMonth() + 1;
    var moments = MOMENTS[state.target];
    var cells = "";
    for (var i = 0; i < 12; i += 1) {
      var m = (now - 1 + i) % 12 + 1;
      var div = ctx.months.indexOf(m) !== -1;
      cells += '<div class="mk-cal-cell' + (div ? " is-div" : "") + (moments[m] ? " is-mom" : "") + (i === 0 ? " is-now" : "") + '"><span class="mk-cal-m">' + m + "월" + (i === 0 ? " · 지금" : "") + "</span>" +
        (div ? '<span class="mk-cal-t">' + esc(ctx.word) + " 이야기</span>" : "") + (moments[m] ? '<span class="mk-cal-s">' + esc(moments[m]) + "</span>" : "") + "</div>";
    }
    $("mk-cal").innerHTML = '<div class="mk-cal">' + cells + '</div><ul class="mk-legend"><li><i class="is-div"></i>지난 1년에 ' + esc(ctx.word) + josa(ctx.word, "이", "가") + ' 나온 달</li><li><i class="is-mom"></i>' + esc(targetInfo(state.target).label) + "의 일정(팀이 정한 가정)</li></ul>" +
      '<p class="source-note">' + (ctx.months.length ? esc(ctx.word) + " 기준은 배당락일이고 지난 기록이에요. 앞으로도 같은 달에 나온다는 뜻이 아니라, 그 달에 " + esc(ctx.word) + josa(ctx.word, "을", "를") + " 설명하는 콘텐츠를 올리기 좋다는 뜻이에요." : "지난 1년 " + esc(ctx.word) + " 기록이 없어서 2030 일정만 보여줘요.") + "</p>";
  }

  // ---------------------------------------------------------------------
  // 패널 6. SWOT (데이터 규칙)   패널 7. 4P
  // ---------------------------------------------------------------------
  function swot() {
    var p = ctx.product;
    var s = [];
    var w = [];
    var o = [];
    var t = [];
    ["price", "wale", "yield", "cap"].forEach(function (k) {
      var r = rankOf(k);
      var m = METRICS[k];
      if (!r) { return; }
      var line = m.label + " " + m.fmt(m.get(p)) + " (" + rankText(k, r, true) + ")";
      if (r.score >= 67) { s.push(line); } else if (r.score <= 33) { w.push(line); }
    });
    if (isNum(p.priceYield) && p.priceYield >= Common.YIELD_CAUTION_PCT) { w.push("배당수익률 " + p.priceYield.toFixed(1) + "%는 특별 배당이 섞였을 수 있어 앞세우면 오해를 부름"); }
    if (!isNum(p.dpsAnnual) && !Common.tradingHalt(p)) { w.push("최근 1년 배당 합계를 정확히 알 수 없음"); }
    if (Common.tradingHalt(p)) { w.push("거래가 멈춘 것으로 보임"); }
    if (ctx.assets.length) { o.push("사람이 지나다니는 건물 " + ctx.assets.length + "곳 (건물 앞에서 말 걸 수 있음)"); }
    var reg = regions();
    if (reg.length) { o.push("건물이 있는 곳: " + reg.slice(0, 3).map(function (r) { return r.name + " " + r.n + "곳"; }).join(", ")); }
    var c = cups();
    if (c === 1) { o.push("1주 값이 커피 1잔 값이라 바로 와닿음"); } else if (c && c <= 3) { o.push("1주 값이 커피 " + c + "잔 값"); }
    if (ctx.recent.length >= 4) { o.push(ctx.word + " 이야기를 1년에 " + ctx.recent.length + "번 할 수 있음"); }
    var rows = ctx.rows;
    if (rows.length > 20) {
      var high = Math.max.apply(null, rows.map(function (r) { return r[2]; }));
      var last = rows[rows.length - 1][4];
      var drop = (last - high) / high * 100;
      if (drop <= -10) { t.push("1년 최고가보다 " + drop.toFixed(0) + "% (주가가 내린 만큼 손실을 본 사람이 있음)"); }
      var tail = rows.slice(-20);
      var value = tail.reduce(function (a, r) { return a + r[4] * r[5]; }, 0) / tail.length;
      if (p.type === "reit" && value < 500000000) { t.push("하루 거래대금이 평균 약 " + (value / 100000000).toFixed(1) + "억 원이라 사고팔기 어려울 수 있음 (최근 20거래일)"); }
    }
    if (isNum(p.yearlyChangePct) && p.yearlyChangePct < 0) { t.push("최근 1년 주가 " + pctText(p.yearlyChangePct)); }
    t.push("금리가 오르면 이자 부담이 늘어 배당이 줄 수 있음 (리츠 공통)");
    return { S: s, W: w, O: o, T: t };
  }

  function renderSwot() {
    var d = swot();
    $("mk-swot").innerHTML = '<div class="mk-swot">' + [["S", "강점"], ["W", "약점"], ["O", "기회"], ["T", "위협"]].map(function (x) {
      return '<div class="mk-swot-cell mk-swot--' + x[0].toLowerCase() + '"><p class="mk-swot-k"><b>' + x[0] + "</b> " + x[1] + "</p>" +
        (d[x[0]].length ? "<ul>" + d[x[0]].map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ul>" : '<p class="raw-note">데이터로 말할 것이 없어요</p>') + "</div>";
    }).join("") + '</div><p class="source-note">사람이 고른 것이 아니라 데이터에서 규칙으로 뽑았어요. 강점·약점은 같은 종류 안에서 위·아래 3분의 1, 거래대금은 종가 × 거래량의 평균이에요.</p>';
  }

  function fourP() {
    var p = ctx.product;
    var b = building();
    var c = cups();
    var type = typeName();
    var reg = regions();
    var head = currentCopy();
    return [
      ["Product", "무엇을", [p.type === "etf" ? "여러 리츠를 묶은 ETF" : null, type ? "대표 자산 " + type : null, b ? "대표 건물 " + b : null, ctx.assets.length ? "직접 가진 건물 " + ctx.assets.length + "곳" : null].filter(Boolean).join(" · ") || Common.NA],
      ["Price", "얼마에", wonText() ? "1주 " + wonText() + (c ? " = 커피 " + c + "잔 값" : "") : Common.NA],
      ["Place", "어디서", "증권 계좌에서 주식처럼 거래" + (reg.length ? " · 건물은 " + reg.slice(0, 3).map(function (r) { return r.name + " " + r.n + "곳"; }).join(", ") : "")],
      ["Promotion", "어떻게", Common.tradingHalt(p) ? "거래가 멈춘 것으로 보여 알리지 않음"
        : targetInfo(state.target).label + " · " + PERSONA[state.target].talk + (head ? " · “" + head.head.replace(/\n/g, " ") + "”" : "")]
    ];
  }

  function renderFourP() {
    var best = bestTarget();
    var rows = fourP();
    $("mk-4p").innerHTML = '<dl class="mk-4p">' + rows.map(function (r) {
      return "<div><dt><b>" + r[0] + "</b><span>" + r[1] + "</span></dt><dd>" + esc(r[2]) + "</dd></div>";
    }).join("") + "</dl>" + (best && best.key !== state.target ? '<p class="source-note">이 리츠에서 메시지가 가장 뚜렷한 타깃은 ' + esc(best.label) + "이에요(" + best.rank.score + "점).</p>" : "");
  }

  function renderAll() {
    renderWho();
    renderStudio();
    renderVote();
    renderCalendar();
    renderSwot();
    renderFourP();
  }

  function setTarget(key) {
    state.target = key;
    state.channel = PERSONA[key].channel;
    state.pick = "A";
    renderAll();
  }

  function onClick(event) {
    var el = event.target.closest("button");
    if (!el) { return; }
    var target = el.getAttribute("data-target");
    var channel = el.getAttribute("data-channel");
    var pick = el.getAttribute("data-pick");
    var vote = el.getAttribute("data-vote");
    if (target) { setTarget(target); return; }
    if (channel) { state.channel = channel; renderStudio(); return; }
    if (pick) { state.pick = pick; renderStudio(); renderFourP(); return; }
    if (vote) {
      var all = readVotes();
      var v = all[voteKey()] || { A: 0, B: 0 };
      v[vote] += 1;
      all[voteKey()] = v;
      writeVotes(all);
      renderVote();
      return;
    }
    if (el.getAttribute("data-vote-undo")) {
      var store = readVotes();
      delete store[voteKey()];
      writeVotes(store);
      renderVote();
      return;
    }
    if (el.getAttribute("data-copy")) {
      var copy = currentCopy();
      var text = copy.head + "\n" + copy.sub + "\n" + Common.getCardDisclaimer(ctx.meta, copy.sources);
      var done = function (ok) { $("mk-msg").textContent = ok ? "문구와 위험 고지를 함께 복사했어요." : "복사하지 못했어요. 직접 드래그해서 복사해 주세요."; };
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); } else { done(false); }
    }
  }

  function init(context) {
    ctx = context;
    var best = bestTarget();
    state.target = Common.getTarget() || (best ? best.key : "student");
    state.channel = PERSONA[state.target].channel;
    ["mk-who", "mk-studio", "mk-vote"].forEach(function (id) { $(id).addEventListener("click", onClick); });
    $("mk-studio").addEventListener("input", function (event) {
      if (event.target.id !== "mk-edit") { return; }
      state.edited[state.target + state.pick] = event.target.value;
      paintStudio();
      renderFourP();
    });
    $("mk-map").addEventListener("change", function (event) {
      if (event.target.id === "mk-x") { state.x = event.target.value; }
      if (event.target.id === "mk-y") { state.y = event.target.value; }
      renderMap();
    });
    renderAll();
    renderMap();
  }

  /** 머리 요약 줄에 쓰는 값 */
  function headStats() {
    var c = cups();
    var best = bestTarget();
    var out = [];
    if (c) { out.push({ k: "1주는 커피", v: c + "잔 값" }); }
    if (!Common.tradingHalt(ctx.product)) { out.push({ k: "가장 뚜렷한 타깃", v: best ? best.label : "뚜렷하지 않음", cls: best ? "is-point" : "" }); }
    if (ctx.assets.length) { out.push({ k: "직접 가진 건물", v: ctx.assets.length + "곳" }); }
    if (isNum(ctx.product.marketCap)) { out.push({ k: "시가총액", v: ReitBoard.eok(ctx.product.marketCap) }); }
    return out;
  }

  // ---------------------------------------------------------------------
  // 발표 자료 한 장 (js/reit-brief.js 가 그린다)
  // ---------------------------------------------------------------------
  function choose(target, pick) {
    if (target) { setTarget(target); }
    if (pick) { state.pick = pick; renderStudio(); renderFourP(); }
  }

  function brief() {
    var p = ctx.product;
    if (Common.tradingHalt(p)) { return { ok: false, reason: Common.haltText(p) + " 그래서 발표 자료를 만들지 않아요." }; }
    var copy = currentCopy();
    if (!copy) { return { ok: false, reason: "이 타깃에 쓸 수 있는 데이터가 없어서 발표 자료를 만들지 않았어요. 다른 타깃을 골라 주세요." }; }
    var list = copies(state.target);
    var bad = checks(copy).filter(function (c) { return !c.ok; });
    var keys = usableMetrics();
    var map = null;
    if (keys.length >= 2) {
      fixAxes(keys);
      var mx = METRICS[state.x];
      var my = METRICS[state.y];
      var pts = mapPoints(mx, my).sort(function (a, b) { return (a.p.key === p.key ? 2 : (isSameType(a.p) ? 1 : 0)) - (b.p.key === p.key ? 2 : (isSameType(b.p) ? 1 : 0)); });
      var axis = function (m, values) {
        var r = axisRange(values, 0.08);
        return { label: m.label, lo: r.lo, hi: r.hi, ticks: niceTicks(r.lo, r.hi, 4).map(function (v) { return { v: v, text: m.axis(v) + (m.cap && v >= m.cap ? "+" : "") }; }) };
      };
      var xs = pts.map(function (q) { return q.x; });
      var ys = pts.map(function (q) { return q.y; });
      map = { x: axis(mx, xs), y: axis(my, ys), midX: median(xs), midY: median(ys),
        pts: pts.map(function (q) { return { x: q.x, y: q.y, over: q.over, me: q.p.key === p.key, same: isSameType(q.p) }; }) };
    }
    var votes = readVotes()[voteKey()];
    var sum = votes ? votes.A + votes.B : 0;
    var mine = targetScores().filter(function (s) { return s.key === state.target; })[0];
    return {
      ok: !bad.length, reason: bad.length ? "문구를 고쳐야 받을 수 있어요: " + bad.map(function (c) { return c.text; }).join(" / ") : "",
      id: p.key, name: p.name, target: state.target, targetLabel: targetInfo(state.target).label,
      pick: state.pick, picks: ["A", "B"].filter(function (k) { return list[k]; }),
      price: wonText() || Common.NA, basis: "1주 가격 · " + Common.formatPriceBasis(p),
      head: copy.head, sub: copy.sub, legal: Common.getCardDisclaimer(ctx.meta, copy.sources),
      scores: targetScores().map(function (s) { return { label: s.label, score: s.rank ? s.rank.score : null, on: s.key === state.target }; }),
      why: whyText(mine) + ". " + PERSONA[state.target].talk + "(" + PERSONA[state.target].where + ", 팀이 정한 가정)" +
        (sum ? " · A/B 투표 " + sum + "표: A " + Math.round(votes.A / sum * 100) + "%, B " + Math.round(votes.B / sum * 100) + "%" : ""),
      fourP: fourP(), swot: swot(), map: map,
      foot: Common.DISCLAIMER + " 메시지 점수는 같은 종류 안의 순위를 0~100으로 바꾼 값이고 투자하기 좋다는 뜻이 아니에요. 출처: " +
        Common.getSourceText(ctx.meta, ["prices", "reits", "metrics", "dividends", "assets"])
    };
  }

  return { init: init, headStats: headStats, brief: brief, choose: choose };
})();
