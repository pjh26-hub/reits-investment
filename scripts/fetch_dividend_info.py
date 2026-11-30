# -*- coding: utf-8 -*-
"""
scripts/fetch_dividend_info.py — 금융위원회 주식배당정보(한국예탁결제원) → data/dividends.json 의 국내 리츠 배당

왜 필요한가
  - 배당 달력과 "매달 모았다면"에는 배당 '날짜'가 필요하다. DART(fetch_dividends.py)에는 결산기만 있고 날짜가 없다.
  - 예전에는 야후 파이낸스의 배당락일을 썼는데, 야후 약관이 자동 수집을 금지해서 더 받지 않는다 (2026-11-30).
  - 이 API에는 배당기준일(dvdnBasDt)과 지급일(cashDvdnPayDt), 1주당 현금배당금(stckGenrDvdnAmt)이 있다.

하는 일
  1) KRX상장종목정보(15094775)에서 종목코드 → 법인등록번호(crno)
  2) 주식배당정보(15043284)에서 법인등록번호로 배당 내역을 받는다 (보통주, 같은 종목코드의 ISIN 만)
  3) data/dividends.json 의 국내 리츠 항목에 합친다
       - periods = 배당기준일이 적힌 최근 2년 기록 (pay_date 에 지급일)
       - 최근 1년 건수가 리츠정보시스템의 연간 결산 횟수와 같을 때만 dps_annual 을 새로 계산한다 (build_public.py 와 같은 규칙)
       - 받은 기록이 없거나, 지금 있는 기록보다 최근 1년 건수가 2건 이상 적으면 그 종목은 건드리지 않는다
       - 리츠 ETF·해외 리츠는 이 API 에 없으므로 그대로 둔다

필요한 키: DATA_GO_KR_KEY (시세와 같은 키). 두 API 모두 공공데이터포털에서 '활용신청'을 해야 한다(자동 승인).
  활용신청이 안 되어 있으면 이유를 적고 아무것도 바꾸지 않은 채 정상으로 끝난다. (매주 빨간 실패 표시가 뜨지 않게)

실행
  python scripts/fetch_dividend_info.py            저장
  python scripts/fetch_dividend_info.py --dry-run  저장하지 않고 결과만 보기
  python scripts/fetch_dividend_info.py --peek     원본 응답 1건 보기

공식 명세 확인 (2026-11-30, 공공데이터포털 오픈API 명세)
  15043284 주식배당정보   GetStocDiviInfoService_V2/getDiviInfo_V2   요청 basDt·crno·stckIssuCmpyNm, 이용허락 제2유형
  15094775 KRX상장종목정보 GetKrxListedInfoService_V2/getItemInfo_V2  요청 likeSrtnCd·beginBasDt 등, 응답 srtnCd·isinCd·crno·corpNm
  실제 키로는 아직 돌려 보지 못했다. 처음 돌릴 때 로그를 꼭 볼 것.
"""

import datetime as dt
import sys

from _util import (
    Stop, data_go_kr_all, get_data_go_kr_key, has_key, load_env, load_json, norm_code, now_kst, peek, run, save_json,
    to_date, to_number, today_str, update_meta,
)

ITEM_URL = "https://apis.data.go.kr/1160100/GetKrxListedInfoService_V2/getItemInfo_V2"
DIVIDEND_URL = "https://apis.data.go.kr/1160100/GetStocDiviInfoService_V2/getDiviInfo_V2"
SOURCE = "금융위원회 주식배당정보 (공공데이터포털, 한국예탁결제원)"
SOURCE_URL = "https://www.data.go.kr/data/15043284/openapi.do"
BASIS = "배당기준일 기준"
KEEP_DAYS = 731          # 최근 2년 기록만 남긴다


def find_crno(key, code, today):
    """종목코드 → 법인등록번호. 최근 2주 상장종목정보에서 찾는다. 없으면 None"""
    query = {"serviceKey": key, "resultType": "json", "likeSrtnCd": code,
             "beginBasDt": (today - dt.timedelta(days=14)).strftime("%Y%m%d")}
    rows = data_go_kr_all(ITEM_URL, query, f"상장종목정보({code})", page_size=100)
    rows = [r for r in rows if norm_code(r.get("srtnCd")) == code and str(r.get("crno") or "").strip()]
    return str(max(rows, key=lambda r: str(r.get("basDt")))["crno"]).strip() if rows else None


def to_periods(rows, code, today):
    """API 행 → [{period_end, dps, from, pay_date, rcept_no}] 최근 것부터. 같은 기준일은 나중 작업분(basDt)이 우선"""
    since = (today - dt.timedelta(days=KEEP_DAYS)).isoformat()
    by_day = {}
    for row in sorted(rows, key=lambda r: str(r.get("basDt") or "")):
        isin = str(row.get("isinCd") or "")
        kind = str(row.get("scrsItmsKcdNm") or "")
        day = to_date(row.get("dvdnBasDt"))
        amount = to_number(row.get("stckGenrDvdnAmt"))
        if isin[3:9] != code or (kind and "보통" not in kind) or not day or not amount or amount <= 0 or day < since:
            continue
        by_day[day] = {"period_end": day, "dps": amount, "from": BASIS, "pay_date": to_date(row.get("cashDvdnPayDt")), "rcept_no": None}
    return [by_day[d] for d in sorted(by_day, reverse=True)]


def recent(periods, today):
    start = (today - dt.timedelta(days=365)).isoformat()
    return [p for p in periods if start < str(p.get("period_end") or "") <= today.isoformat()]


def annual(periods, expected, today):
    """최근 1년 합계와 이유. build_public.py 와 같은 문장 모양(화면이 이 모양을 읽어 쉬운 말로 바꾼다)"""
    last = list(reversed(recent(periods, today)))
    listing = ", ".join(f"{p['period_end']} {p['dps']:g}원" for p in last) or "없음"
    if expected and len(last) == expected:
        return (round(sum(p["dps"] for p in last), 2),
                f"최근 1년 배당 {len(last)}건 합계({listing}). 리츠정보시스템 기준 연 {expected}회 결산과 건수가 일치")
    return None, (f"최근 1년 배당 {len(last)}건({listing})이 리츠정보시스템 기준 결산 횟수"
                  f"({expected if expected else '알 수 없음'})와 맞지 않아 합계를 내지 않음")


def merge_item(item, periods, expected, today):
    """한 종목에 합친 새 항목 → (항목, 설명). 바꾸지 않으면 (None, 이유)"""
    if not periods:
        return None, "받은 배당 기록이 없음"
    old_count, new_count = len(recent(item.get("periods") or [], today)), len(recent(periods, today))
    if new_count < old_count - 1:
        return None, f"최근 1년 기록이 {new_count}건으로 지금({old_count}건)보다 많이 적음"
    merged = dict(item, periods=periods, periods_source=SOURCE, periods_as_of=today.isoformat())
    if item.get("source") != "OpenDART":              # 합계를 DART 로 구한 종목은 합계를 그대로 둔다
        total, basis = annual(periods, expected, today)
        if total is not None or item.get("dps_annual") is None:
            merged.update(dps_annual=total, dps_basis=basis)
        else:                                          # 새 기록으로 합계를 못 내면, 낡은 합계를 최신인 것처럼 남기지 않는다
            merged.update(dps_annual=None, dps_basis=basis)
        merged["source"] = SOURCE
    return merged, f"최근 1년 {new_count}건"


def main():
    load_env()
    if not has_key("DATA_GO_KR_KEY"):
        print("DATA_GO_KR_KEY 가 없어서 배당 날짜 갱신을 건너뛰어요.")
        return
    reits, current = load_json("reits"), load_json("dividends")
    if not reits or not current:
        raise Stop("data/reits.json 또는 data/dividends.json 이 없어요.")
    metrics = load_json("metrics") or {}
    expected = {m.get("id"): m.get("periods_per_year") for m in metrics.get("items", []) if m.get("id")}
    key = get_data_go_kr_key()
    today = now_kst().date()
    by_id = {i.get("id"): i for i in current["items"]}
    changed, peeked = 0, False
    for reit in reits["items"]:
        code = reit["id"]
        if reit.get("type", "reit") != "reit" or code not in by_id:
            continue
        try:
            crno = find_crno(key, code, today)
            rows = data_go_kr_all(DIVIDEND_URL, {"serviceKey": key, "resultType": "json", "crno": crno},
                                  f"주식배당정보({reit['name']})", page_size=200) if crno else []
        except Stop as e:
            print(f"[멈춤] {e}")
            print("  → 공공데이터포털에서 '금융위원회_주식배당정보'와 '금융위원회_KRX상장종목정보' 활용신청을 했는지 확인해 주세요.")
            print("  배당 기록은 바꾸지 않았어요.")
            return
        if "--peek" in sys.argv and rows and not peeked:
            peek(f"주식배당정보 원본 ({reit['name']})", rows[0])
            peeked = True
        merged, why = merge_item(by_id[code], to_periods(rows, code, today), expected.get(code), today)
        print(f"  {'[바꿈]' if merged else '[그대로]'} {reit['name']}: {why}")
        if merged:
            by_id[code] = merged
            changed += 1
    if not changed:
        print("바뀐 배당이 없어요.")
        return
    items = [by_id[i.get("id")] for i in current["items"]]
    if "--dry-run" in sys.argv:
        print(f"[저장 안 함] --dry-run ({changed}개 종목)")
        return
    for i in items:                                    # 바꾸지 않은 종목(ETF·해외 등)의 기록이 언제 것인지 잃지 않게
        i.setdefault("periods_source", current.get("source"))
        i.setdefault("periods_as_of", current.get("as_of"))
    source = SOURCE + " · 리츠 ETF·해외 리츠 등은 야후 파이낸스(비공식, 2026-11-15까지)"
    save_json("dividends", today_str(), source, items)
    update_meta("dividends", source, SOURCE_URL, today_str(), len(items),
                "국내 리츠의 배당 날짜·금액은 금융위원회 주식배당정보(배당기준일, 보통주). 최근 1년 건수가 리츠정보시스템의 결산 횟수와 맞을 때만 "
                "합계를 냄. 종목마다 받은 날짜는 periods_as_of. 과거 지급 실적이며 앞으로의 배당을 뜻하지 않음.")
    print(f"[성공] 국내 리츠 {changed}개의 배당 기록을 새로 받았어요.")


if __name__ == "__main__":
    run(main)
