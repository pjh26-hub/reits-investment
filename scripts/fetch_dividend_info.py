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
       - dps_annual = 가장 최근 결산 N번의 배당 합계 (N = 리츠정보시스템의 연간 결산 횟수). 2026-12-06 고침:
           처음에는 "오늘부터 딱 1년 안"의 건수를 셌는데, 배당기준일이 결산일(5/31, 11/30 같은 날)이라
           1년 전 같은 날이 경계에 걸려 빠지고, 막 끝난 결산기의 배당은 몇 달 뒤에야 자료에 올라와서 건수가 모자랐다.
           · 기준일이 오늘보다 뒤인 기록(아직 오지 않은 날)은 빼고 센다
           · 최근 N번 사이의 간격이 결산 주기와 맞지 않으면(배당 주기가 바뀌었거나 건너뛴 결산기) 합계를 내지 않는다
           · 가장 최근 기록이 너무 오래됐으면(결산 주기 + 7개월보다 전) 합계를 내지 않는다
       - 받은 기록이 없거나, 지금 있는 기록에 더 최근 배당이 있는데 공식 자료에는 아직 없으면 그 종목은 건드리지 않는다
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


MONTH = 30.44            # 한 달을 날짜 수로
GAP_SHORT, GAP_LONG = 2, 3      # 결산 주기보다 이만큼(개월) 짧거나 길어도 같은 주기로 본다
STALE_EXTRA = 7          # 가장 최근 기록이 '결산 주기 + 이만큼(개월)'보다 오래되면 최근 1년 값이 아니라고 본다


def months_between(a, b):
    return abs((dt.date.fromisoformat(a) - dt.date.fromisoformat(b)).days) / MONTH


def past(periods, today):
    """기준일이 오늘이거나 그 전인 기록만, 최근 것부터"""
    return sorted((p for p in periods if str(p.get("period_end") or "") <= today.isoformat()),
                  key=lambda p: p["period_end"], reverse=True)


def annual(periods, expected, today):
    """가장 최근 결산 N번의 배당 합계와 이유 → (합계 또는 None, 이유 문장)"""
    done = past(periods, today)
    if not expected:
        return None, "리츠정보시스템에 1년 결산 횟수가 없어서 1년 치 합계를 내지 않음"
    last = done[:expected]
    listing = ", ".join(f"{p['period_end']} {p['dps']:g}원" for p in reversed(last)) or "없음"
    if len(last) < expected:
        return None, f"배당 기록이 {len(last)}건({listing})뿐이라 1년 {expected}번 치 합계를 내지 않음"
    cycle = 12 / expected
    age = months_between(last[0]["period_end"], today.isoformat())
    if age > cycle + STALE_EXTRA:
        return None, f"가장 최근 배당 기록({last[0]['period_end']})이 오래돼서 최근 1년 합계를 내지 않음"
    gaps = [months_between(a["period_end"], b["period_end"]) for a, b in zip(last, last[1:])]
    if any(round(g) < cycle - GAP_SHORT or round(g) > cycle + GAP_LONG for g in gaps):      # 개월 수는 반올림해서 비교
        shown = ", ".join(f"{g:.0f}개월" for g in gaps)
        return None, (f"최근 배당 {expected}번({listing}) 사이 간격({shown})이 결산 주기({cycle:.0f}개월)와 맞지 않아 "
                      "합계를 내지 않음(배당 주기가 바뀌었거나 배당을 건너뛴 결산기가 있을 수 있음)")
    span = round(sum(gaps))                    # 처음과 마지막 사이. 1년 치면 (12 - 결산 주기)개월쯤
    if span > 12 - cycle + GAP_LONG:
        return None, (f"최근 배당 {expected}번({listing})의 처음과 마지막 사이가 {span}개월이라 1년 치가 아니어서 합계를 내지 않음"
                      "(자료에 빠진 결산기가 있을 수 있음)")
    return (round(sum(p["dps"] for p in last), 2),
            f"최근 결산 {expected}번 배당 합계({listing}). 리츠정보시스템 기준 연 {expected}회 결산")


def merge_item(item, periods, expected, today):
    """한 종목에 합친 새 항목 → (항목, 설명). 바꾸지 않으면 (None, 이유)"""
    if not periods:
        return None, "받은 배당 기록이 없음"
    old_done, new_done = past(item.get("periods") or [], today), past(periods, today)
    if old_done and (not new_done or months_between(old_done[0]["period_end"], new_done[0]["period_end"]) > 1.5
                     and old_done[0]["period_end"] > new_done[0]["period_end"]):
        return None, (f"지금 기록에는 {old_done[0]['period_end']} 배당이 있는데 공식 자료의 마지막은 "
                      f"{new_done[0]['period_end'] if new_done else '없음'}이라 그대로 둠")
    merged = dict(item, periods=periods, periods_source=SOURCE, periods_as_of=today.isoformat())
    merged.pop("official_note", None)
    if item.get("source") != "OpenDART":              # 합계를 DART 로 구한 종목은 합계를 그대로 둔다
        total, basis = annual(periods, expected, today)
        if total is not None or item.get("dps_annual") is None:
            merged.update(dps_annual=total, dps_basis=basis)
        else:                                          # 새 기록으로 합계를 못 내면, 낡은 합계를 최신인 것처럼 남기지 않는다
            merged.update(dps_annual=None, dps_basis=basis)
        # 화면의 배당 달력이 합계와 같은 기록을 세도록, 합계에 쓴 결산기 날짜를 남긴다 (합계가 없으면 지운다)
        merged["annual_periods"] = [p["period_end"] for p in past(periods, today)[:expected]] if total is not None else None
        merged["source"] = SOURCE
    return merged, merged.get("dps_basis") or ""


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
