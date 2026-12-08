/* 세이프마진 계산 엔진 — 2026-12-08 기준 요율
 * 요율 근거: index.html 하단 '수수료 기준' 표 참고
 * - 스마트스토어: Npay 수수료(매출등급별, VAT 포함) + 판매수수료(3% / 1%, VAT 포함)
 * - 쿠팡: 카테고리별 판매수수료(VAT 별도) · 배송비 수수료 3%(VAT 별도) · 로켓그로스 입출고/배송비 · 월 서비스이용료 55,000원
 * - 자사몰: PG 카드 수수료(VAT 별도)
 * - 부가세: 일반과세자=(매출세액-매입세액), 간이과세자 소매업=공급대가×1.5%-매입×0.5%, 면세=0
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.SafeMargin = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var NPAY_TIERS = [
    { v: "zero", label: "영세 · 연매출 3억 이하", rate: 1.947 },
    { v: "small1", label: "중소1 · 3억~5억", rate: 2.563 },
    { v: "small2", label: "중소2 · 5억~10억", rate: 2.728 },
    { v: "small3", label: "중소3 · 10억~30억", rate: 3.003 },
    { v: "general", label: "일반 · 30억 초과 / 신규 사업자", rate: 3.630 }
  ];

  var SS_INFLOW = [
    { v: "naver", label: "네이버 안 유입 (3%)", rate: 3.0 },
    { v: "marketing", label: "마케팅 링크·광고 유입 (1%)", rate: 1.0 }
  ];

  /* 쿠팡 카테고리 대분류 기본 요율(VAT 별도). 소분류는 윙에서 확인 */
  var COUPANG_CATS = [
    { v: "7.8|일반", label: "생활용품 · 7.8%", rate: 7.8, hi: false },
    { v: "7.8|가전", label: "가전디지털 · 7.8%", rate: 7.8, hi: true },
    { v: "9.6|일반", label: "뷰티 · 9.6%", rate: 9.6, hi: false },
    { v: "10|일반", label: "출산/유아 · 10%", rate: 10.0, hi: false },
    { v: "10|일반", label: "자동차용품 · 10%", rate: 10.0, hi: false },
    { v: "10.5|일반", label: "패션 · 10.5%", rate: 10.5, hi: false },
    { v: "10.6|일반", label: "식품 · 10.6%", rate: 10.6, hi: false },
    { v: "10.8|일반", label: "가구/홈인테리어 · 10.8%", rate: 10.8, hi: false },
    { v: "10.8|일반", label: "도서 · 10.8%", rate: 10.8, hi: false },
    { v: "10.8|일반", label: "문구/사무용품 · 10.8%", rate: 10.8, hi: false },
    { v: "10.8|일반", label: "스포츠/레저 · 10.8%", rate: 10.8, hi: false },
    { v: "10.8|일반", label: "완구/취미 · 10.8%", rate: 10.8, hi: false },
    { v: "10.8|일반", label: "주방용품 · 10.8%", rate: 10.8, hi: false },
    { v: "10.8|일반", label: "반려/애완용품 · 10.8%", rate: 10.8, hi: false }
  ];

  /* 로켓그로스 입출고비 / 배송비 시작 금액 (VAT 별도, 프로모션 기준) */
  var ROCKET_SIZES = [
    { v: "xs", label: "극소형", inout: 600, ship: 1125 },
    { v: "s", label: "소형", inout: 650, ship: 1250 },
    { v: "m", label: "중형", inout: 1250, ship: 1500 },
    { v: "l1", label: "대형1", inout: 1375, ship: 1700 },
    { v: "l2", label: "대형2", inout: 1375, ship: 2900 },
    { v: "xl", label: "특대형", inout: 1375, ship: 3500 }
  ];

  var MARKET_META = [
    { key: "smartstore", name: "스마트스토어", short: "스스" },
    { key: "coupang", name: "쿠팡 윙", short: "쿠팡" },
    { key: "own", name: "자사몰", short: "자사몰" }
  ];

  function num(v) {
    var x = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, ""));
    return isFinite(x) ? x : 0;
  }
  function clampMin(v, min) {
    return v < min ? min : v;
  }

  function findTier(v) {
    for (var i = 0; i < NPAY_TIERS.length; i++) if (NPAY_TIERS[i].v === v) return NPAY_TIERS[i];
    return NPAY_TIERS[0];
  }
  function findInflow(v) {
    for (var i = 0; i < SS_INFLOW.length; i++) if (SS_INFLOW[i].v === v) return SS_INFLOW[i];
    return SS_INFLOW[0];
  }
  function findCat(v) {
    for (var i = 0; i < COUPANG_CATS.length; i++) if (COUPANG_CATS[i].v === v) return COUPANG_CATS[i];
    return COUPANG_CATS[0];
  }
  function findSize(v) {
    for (var i = 0; i < ROCKET_SIZES.length; i++) if (ROCKET_SIZES[i].v === v) return ROCKET_SIZES[i];
    return ROCKET_SIZES[1];
  }

  /* 입력 정규화: 화면·URL에서 온 값을 숫자로 통일 */
  function normalize(raw) {
    raw = raw || {};
    var ss = raw.ss || {}, cp = raw.cp || {}, own = raw.own || {};
    var tax = raw.tax === "simple" || raw.tax === "none" ? raw.tax : "general";
    var adMode = raw.adMode === "roas" ? "roas" : "unit";
    return {
      price: clampMin(num(raw.price), 0),
      shipCharge: clampMin(num(raw.shipCharge), 0),
      cost: clampMin(num(raw.cost), 0),
      shipCost: clampMin(num(raw.shipCost), 0),
      discount: clampMin(num(raw.discount), 0),
      adMode: adMode,
      adValue: clampMin(num(raw.adValue), 0),
      tax: tax,
      ssTier: findTier(ss.tier || (raw.ssTier || "zero")).v,
      ssInflow: findInflow(ss.inflow || (raw.ssInflow || "naver")).v,
      cpCat: findCat(cp.cat || (raw.cpCat || "7.8|일반")).v,
      cpFulfill: ((cp.fulfill || raw.cpFulfill) === "rocket") ? "rocket" : "seller",
      cpSize: findSize(cp.size || (raw.cpSize || "s")).v,
      cpQty: Math.max(1, Math.round(num(cp.qty && cp.qty > 0 ? cp.qty : raw.cpQty) || 100)),
      ownPg: clampMin(num(own.pg == null ? raw.ownPg : own.pg) || 3.4, 0)
    };
  }

  function adPerUnit(p, pay) {
    if (p.adMode === "roas") {
      if (p.adValue <= 0) return 0;
      return pay > 0 ? pay / (p.adValue / 100) : 0;
    }
    return p.adValue;
  }

  function vatFor(p, supply, fee, sellerShip) {
    if (p.tax === "none") return 0;
    if (p.tax === "general") {
      var outVat = supply / 11;                        // 매출세액 (판매가·배송비 모두 부가세 포함 가정)
      var inVat = (p.cost + sellerShip) / 11 + fee / 11; // 매입세액 (원가·택배비 세금계산서 + 수수료 부가세)
      return Math.max(0, outVat - inVat);
    }
    // 간이과세자 소매업: 공급대가 × 15% × 10% − 매입 공급대가 × 0.5%
    return Math.max(0, supply * 0.015 - (p.cost + sellerShip) * 0.005);
  }

  function marketResult(p, key, ad) {
    var pay = Math.max(0, p.price - p.discount);
    var ship = p.shipCharge;
    var supply = pay + ship;
    var items = [];
    var fee = 0;
    var sellerShip = p.shipCost;
    var extra = {};

    if (key === "smartstore") {
      var tier = findTier(p.ssTier);
      var inflow = findInflow(p.ssInflow);
      var npay = supply * (tier.rate / 100);
      var sales = pay * (inflow.rate / 100);
      fee = npay + sales;
      items.push({ label: "Npay 수수료 (" + tier.rate.toFixed(3).replace(/0+$/, "").replace(/\.$/, "") + "%)", amount: npay });
      items.push({ label: "판매수수료 (" + inflow.rate + "%)", amount: sales });
      extra.note = "Npay 수수료는 배송비에도 붙고, 판매수수료는 상품금액에만 붙습니다.";
    } else if (key === "coupang") {
      var cat = findCat(p.cpCat);
      var base = pay * (cat.rate / 100);
      var salesFee = base * 1.1;                 // VAT 별도 → 10% 포함
      var shipFee = ship * 0.03 * 1.1;           // 배송비 수수료 3% (VAT 별도)
      var lg = 0;
      if (p.cpFulfill === "rocket") {
        var size = findSize(p.cpSize);
        lg = (size.inout + size.ship) * 1.1;
        sellerShip = 0;                          // 로켓그로스는 판매자 택배비 대신 쿠팡 물류비
      }
      var threshold = cat.hi ? 5000000 : 1000000;
      var monthly = pay * p.cpQty;
      var svc = monthly >= threshold ? 55000 / p.cpQty : 0;
      fee = salesFee + shipFee + lg + svc;
      items.push({ label: "판매수수료 (" + cat.rate + "% + VAT)", amount: salesFee });
      if (shipFee > 0) items.push({ label: "배송비 수수료 (3.3%)", amount: shipFee });
      if (lg > 0) items.push({ label: "로켓그로스 입출고·배송비", amount: lg });
      if (svc > 0) items.push({ label: "월 이용료 분담 (55,000원÷" + p.cpQty + "건)", amount: svc });
      extra.note = p.cpFulfill === "rocket"
        ? "로켓그로스 물류비는 VAT 별도 금액에 10%를 더했습니다. 보관·반품비는 빠져 있습니다."
        : (svc > 0 ? "월 매출 " + Math.round(threshold / 10000) + "만원 이상이면 서비스이용료 55,000원이 붙어 건당으로 나눴습니다." : "월 매출이 기준 미만이면 서비스이용료가 붙지 않습니다.");
    } else {
      var pg = pay * (p.ownPg / 100) * 1.1;
      fee = pg;
      items.push({ label: "PG 카드 수수료 (" + p.ownPg + "% + VAT)", amount: pg });
      extra.note = "PG 수수료는 결제금액 기준입니다. 영세·중소 우대요율을 받으면 더 낮아집니다.";
    }

    var vat = vatFor(p, supply, fee, sellerShip);
    var profit = supply - p.cost - sellerShip - fee - ad - vat;
    var profitBeforeAd = supply - p.cost - sellerShip - fee - vat;
    var margin = pay > 0 ? (profit / pay) * 100 : 0;
    var breakeven = profitBeforeAd > 0 ? (pay / profitBeforeAd) * 100 : Infinity;
    var meta = MARKET_META.filter(function (m) { return m.key === key; })[0];

    return {
      key: key,
      name: meta.name,
      short: meta.short,
      pay: pay,
      supply: supply,
      fee: fee,
      feeItems: items,
      sellerShip: sellerShip,
      adCost: ad,
      vat: vat,
      profit: profit,
      profitBeforeAd: profitBeforeAd,
      allowance: profitBeforeAd,
      margin: margin,
      breakevenRoas: breakeven,
      note: extra.note || ""
    };
  }

  /* 전체 계산 */
  function compute(raw) {
    var p = normalize(raw);
    var pay = Math.max(0, p.price - p.discount);
    var ad = adPerUnit(p, pay);
    var markets = MARKET_META.map(function (m) { return marketResult(p, m.key, ad); });
    var best = markets.reduce(function (a, b) { return b.profit > a.profit ? b : a; }, markets[0]);
    var worst = markets.reduce(function (a, b) { return b.profit < a.profit ? b : a; }, markets[0]);
    return {
      params: p,
      adCost: ad,
      markets: markets,
      best: best,
      worst: worst,
      spread: best.profit - worst.profit,
      totalVat: markets.reduce(function (s, m) { return s + m.vat; }, 0)
    };
  }

  /* 목표 역산: 목표 종류(profit|margin) + 값 → 마켓별 최소 권장 판매가 */
  function solvePrice(raw, targetKind, targetValue) {
    var base = normalize(raw);
    var target = num(targetValue);
    var out = [];

    MARKET_META.forEach(function (m) {
      var lo = 100, hi = 1000000, found = null;
      function test(price) {
        var pp = normalize(Object.assign({}, base, { price: price }));
        var pay = Math.max(0, pp.price - pp.discount);
        var ad = adPerUnit(pp, pay);
        var r = marketResult(pp, m.key, ad);
        return targetKind === "margin" ? r.margin : r.profit;
      }
      if (test(hi) < target) {
        out.push({ key: m.key, name: m.name, short: m.short, price: null, margin: null, profit: null });
        return;
      }
      for (var i = 0; i < 60; i++) {
        var mid = (lo + hi) / 2;
        if (test(mid) >= target) { found = mid; hi = mid; } else { lo = mid; }
      }
      var price = found == null ? null : Math.ceil(found / 100) * 100;
      var res = null;
      if (price != null) {
        var pp2 = normalize(Object.assign({}, base, { price: price }));
        var pay2 = Math.max(0, pp2.price - pp2.discount);
        res = marketResult(pp2, m.key, adPerUnit(pp2, pay2));
      }
      out.push({
        key: m.key,
        name: m.name,
        short: m.short,
        price: price,
        profit: res ? res.profit : null,
        margin: res ? res.margin : null,
        diff: price == null ? null : price - base.price
      });
    });

    return { results: out, params: base };
  }

  return {
    NPAY_TIERS: NPAY_TIERS,
    SS_INFLOW: SS_INFLOW,
    COUPANG_CATS: COUPANG_CATS,
    ROCKET_SIZES: ROCKET_SIZES,
    MARKETS: MARKET_META,
    compute: compute,
    solvePrice: solvePrice,
    normalize: normalize,
    _vatFor: vatFor
  };
});
