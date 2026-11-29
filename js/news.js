/* ==========================================================================
   js/news.js — 뉴스 화면 (news.html)

   보여주는 것
     - [주거용] [상업용] 두 칸의 '뉴스 주제 카드' (팀이 직접 쓴 안내 글)
     - 처음 보이는 칸은 첫 화면에서 고른 타깃을 따른다 (월세 사는 1인가구 → 주거용, 나머지 → 상업용)
     - 주제마다: 왜 보나요 한 줄, 기사에 자주 나오는 말 풀이, [최신 기사 보기] (네이버 뉴스 검색 최신순으로 나감),
       같은 건물 유형을 가진 리츠 (리츠 상세 화면으로)

   꼭 지킬 것
     - 기사 제목·본문·사진을 가져오지도 저장하지도 않는다. 검색 화면으로 나가는 링크만 둔다.
       (2026-11-28~29 에 언론사 RSS 제목을 모았다가, 언론사 저작권 규약·이용약관과 맞지 않아 11-30 에 없앴다)
     - 관련 리츠는 데이터의 대표 자산 유형(국내)·업종(해외)이 주제와 똑같은 것만. 기사 내용으로 짐작하지 않는다.
     - 거래가 멈춘 것으로 보이는 리츠(Common.tradingHalt)는 관련 리츠에 넣지 않는다.
     - 권유가 아니라 정보다. 금지어(Common.BANNED_WORDS)를 쓰지 않는다.
   ========================================================================== */
(function () {
  "use strict";

  var TABS = [
    { key: "residential", label: "주거용", desc: "전세·월세·아파트·청약·재건축처럼 사는 집에 관한 뉴스예요." },
    { key: "commercial", label: "상업용", desc: "오피스·물류센터·상가처럼 임대료를 받는 건물에 관한 뉴스예요. 리츠가 주로 가진 건물이에요." }
  ];
  var SEARCH_URL = "https://search.naver.com/search.naver?where=news&sort=1&query=";      // sort=1: 최신순
  var MAX_RELATED = 3;

  // asset: 국내 리츠의 대표 자산 유형(reits.json), industry: 해외 리츠의 업종(prices.json). 똑같은 글자일 때만 잇는다
  var TOPICS = {
    residential: [
      { name: "전세·월세", query: "전세 월세", why: "매달 내는 월세와 전세금이 어떻게 움직이는지 볼 수 있어요.",
        words: [["전월세전환율", "전세금을 월세로 바꿀 때 쓰는 1년 이율"], ["전세가율", "집값에서 전세금이 차지하는 비율"]],
        industry: "Multi-Family Residential REITs", relatedLabel: "업종이 임대주택인 리츠" },
      { name: "아파트 매매", query: "아파트 매매", why: "집을 사고파는 값과 거래가 늘었는지 줄었는지 볼 수 있어요.",
        words: [["실거래가", "실제로 계약해서 신고한 값"], ["호가", "파는 사람이 부르는 값"]] },
      { name: "청약·분양", query: "청약 분양", why: "새로 짓는 집을 언제, 얼마에 파는지 볼 수 있어요.",
        words: [["분양가", "새 집을 처음 팔 때의 값"], ["미분양", "팔려고 내놨는데 아직 안 팔린 새 집"]] },
      { name: "재건축·재개발", query: "재건축 재개발", why: "오래된 동네와 아파트가 언제 새로 지어지는지 볼 수 있어요.",
        words: [["정비사업", "낡은 집과 동네를 새로 짓는 사업(재건축·재개발 등)"], ["분담금", "새 집을 받으려고 조합원이 더 내는 돈"]] }
    ],
    commercial: [
      { name: "리츠", query: "상장리츠", why: "상장 리츠가 건물을 사고팔거나 배당을 정했다는 소식을 볼 수 있어요.",
        words: [["유상증자", "새 주식을 팔아 돈을 모으는 일"], ["차환", "만기가 된 빚을 새 빚으로 바꾸는 일"]] },
      { name: "오피스 빌딩", query: "오피스 빌딩", why: "회사들이 쓰는 빌딩의 임대료와 빈 사무실이 어떻게 바뀌는지 볼 수 있어요.",
        words: [["공실률", "빌려줄 수 있는 면적 중 비어 있는 비율"], ["책임임차", "한 회사가 건물을 통째로 빌려 임대료를 책임지는 계약"]],
        asset: "오피스", relatedLabel: "대표 자산이 오피스인 리츠" },
      { name: "물류센터", query: "물류센터", why: "택배·새벽배송 창고가 얼마나 지어지고 쓰이는지 볼 수 있어요.",
        words: [["상온·저온", "냉장·냉동 시설이 없는 창고와 있는 창고"], ["선임차", "다 짓기 전에 빌려 쓸 회사를 먼저 정하는 일"]],
        asset: "물류", industry: "Industrial REITs", relatedLabel: "대표 자산이 물류인 리츠" },
      { name: "상가·쇼핑몰", query: "상가 쇼핑몰", why: "백화점·마트·아울렛에 사람이 오는지, 가게 자리가 비는지 볼 수 있어요.",
        words: [["매출 연동 임대료", "가게 매출에 따라 달라지는 임대료"], ["앵커 테넌트", "손님을 끌어오는 큰 가게(마트·영화관 등)"]],
        asset: "리테일", industry: "Retail REITs", relatedLabel: "대표 자산이 리테일인 리츠" },
      { name: "데이터센터", query: "데이터센터", why: "인터넷·AI 서버를 두는 건물이 어디에 지어지는지 볼 수 있어요.",
        words: [["하이퍼스케일", "큰 클라우드 회사가 쓰는 아주 큰 데이터센터"], ["상면", "서버를 놓는 자리"]],
        industry: "Data Center REITs", relatedLabel: "업종이 데이터센터인 리츠" },
      { name: "금리", query: "기준금리", why: "금리가 오르면 건물을 살 때 빌린 돈의 이자가 늘어 리츠 배당이 줄 수 있어요.",
        words: [["기준금리", "한국은행이 정하는 기준이 되는 금리"], ["국고채", "나라가 돈을 빌리며 파는 채권"]] }
    ]
  };

  var state = { tab: null, products: [] };

  function $(id) { return document.getElementById(id); }
  function esc(v) { return Common.escapeHtml(v); }

  /** 같은 유형의 리츠: 국내 먼저, 시가총액 큰 순서. 거래가 멈춘 것으로 보이는 리츠는 뺀다 */
  function relatedOf(topic) {
    return state.products.filter(function (p) {
      if (Common.tradingHalt(p)) { return false; }
      return (topic.asset && p.type === "reit" && p.assetType === topic.asset) ||
        (topic.industry && p.type === "global" && p.assetType === topic.industry);
    }).sort(function (a, b) {
      if (a.type !== b.type) { return a.type === "reit" ? -1 : 1; }
      return (b.marketCap || 0) - (a.marketCap || 0);
    }).slice(0, MAX_RELATED);
  }

  function renderTabs() {
    $("news-tabs").innerHTML = TABS.map(function (t) {
      var on = t.key === state.tab;
      return '<button type="button" class="chip' + (on ? " is-active" : "") + '" data-tab="' + t.key + '" aria-pressed="' + on + '">' +
        t.label + " " + TOPICS[t.key].length + "</button>";
    }).join("");
    $("news-tab-desc").textContent = TABS.filter(function (t) { return t.key === state.tab; })[0].desc;
  }

  function topicHtml(topic) {
    var related = relatedOf(topic);
    return '<article class="card news-item">' +
      '<h3 class="news-title">' + esc(topic.name) + "</h3>" +
      '<p class="news-why">' + esc(topic.why) + "</p>" +
      '<dl class="news-words">' + topic.words.map(function (w) {
        return '<div class="news-word"><dt>' + esc(w[0]) + "</dt><dd>" + esc(w[1]) + "</dd></div>";
      }).join("") + "</dl>" +
      '<a class="btn news-go" href="' + esc(SEARCH_URL + encodeURIComponent(topic.query)) + '" target="_blank" rel="noopener noreferrer">' +
        esc(topic.name) + " 최신 기사 보기 ↗</a>" +
      (related.length ? '<div class="news-related"><span class="news-related-label">' + esc(topic.relatedLabel) + "</span>" + related.map(function (p) {
        return '<a class="news-reit" href="' + Common.detailHref(p.key) + '">' + esc(p.name) + (p.type === "global" ? " (해외)" : "") + "</a>";
      }).join("") + "</div>" : "") +
      "</article>";
  }

  function render() {
    renderTabs();
    $("news-list").innerHTML = TOPICS[state.tab].map(topicHtml).join("");
  }

  function start() {
    Common.initPage({ active: "news", sources: ["reits", "prices"] });
    var target = Common.getTarget();
    state.tab = target === "renter" ? "residential" : "commercial";
    var who = Common.TARGETS.filter(function (t) { return t.key === target; })[0];
    $("news-persona").textContent = who
      ? "첫 화면에서 '" + who.label + "'로 골라서 " + (state.tab === "residential" ? "주거용" : "상업용") + " 주제를 먼저 보여줘요. 위 버튼으로 바꿀 수 있어요."
      : "첫 화면에서 '나는 ○○예요'를 고르면 그 사람에게 맞는 칸을 먼저 보여줘요.";
    render();                                   // 주제·링크는 데이터가 없어도 보인다
    Common.loadAll(["reits", "metrics", "prices", "dividends", "history"]).then(function (data) {
      state.products = Common.buildProducts(data);
      render();
    });
    $("news-tabs").addEventListener("click", function (event) {
      var chip = event.target.closest("[data-tab]");
      if (!chip) { return; }
      state.tab = chip.getAttribute("data-tab");
      render();
    });
  }

  document.addEventListener("DOMContentLoaded", start);
})();
