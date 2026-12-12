// 환경 지표 정밀화 (2026-12-12): 절단 배출의 에너지 기반 계산, 잔재 속 합성수지, 손계산 검증 예제
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { costScenario, cutCarbonPerTon, paramValues } from "../assets/js/scenario.js";
import { areaJob } from "../assets/js/insight-data.js";

const rates = JSON.parse(readFileSync(new URL("../assets/data/rates.json", import.meta.url)));
const p = paramValues(rates);
const near = (actual, expected, tol = 1e-9) => assert.ok(Math.abs(actual - expected) <= tol, `expected ${expected}, got ${actual}`);

test("절단 배출 계수는 표준 설계대가·기계경비 산출표 값에서 나온다", () => {
  assert.equal(p.co2_wiresaw_kg_per_m2, 32.3); // 1.43 h/㎡ × 8.7 ℓ/h × 2.6
  near(1.43 * 8.7 * 2.6, 32.3, 0.06);
  near(22 * 1.43 * 0.4173, rates.params.co2_wiresaw_kg_per_m2.min, 0.06); // 계통전력 하한
  assert.equal(p.co2_crane_lph, 10);
  const c = cutCarbonPerTon(p, 2);
  near(c.saw, 0.258 * 32.3);
  near(c.crane, 10 * 8 / 100 * 2.6);
  near(c.net, 0.258 * 32.3 + 2.08 - 2);
  assert.equal(p.co2_sm_cut_kgpt, undefined, "톤당 가정값은 더 쓰지 않는다");
});

test("IFC·현장에서 확인한 절단면은 면적 × 와이어쏘 배출을 더한다", () => {
  const q = { area_m2: 500, floors: 3, site: "normal", labor: "quantity", concrete_m3: 100,
    finishAreas: { board: 100, tile: 20, aluminum: 0 }, t: { concrete: 240, board: 10, tile: 20, metal: 3, aluminum: 1, copper: 1 } };
  const base = costScenario(q, p, "selective");
  const cut = costScenario({ ...q, concreteCut: { selective: { area: 40, cost: 1_000_000, days: 1, avoidedHours: 2 } } }, p, "selective");
  near(cut.carbon.cutSaw, 40 * 32.3 / 1000);
  near(cut.carbon.method - base.carbon.method, 40 * 32.3 / 1000);
  near(base.carbon.ops - cut.carbon.ops, 2 * p.co2_excavator_lph * p.co2_diesel_kg_per_l / 1000);
});

test("잔재 속 합성수지는 소각분 화석 CO2로, 나머지는 혼합잔재 계수로 센다", () => {
  near(0.26 * 0.75 * 44 / 12, p.co2_resin_residue, 0.01);
  const q = areaJob(rates, { usage: "공동주택", area: 2400, floors: 5, site: "normal", labor: "quantity" }, p);
  const r = costScenario(q, p, "crush");
  const c = r.carbon;
  near(c.residueResinTons, q.t.resin - r.split.resin);
  near(c.residueFactorTons + c.residueResinTons, r.mixed.tons);
  near(c.residue, c.residueFactorTons * p.co2_mixed_residue + c.residueResinTons * p.co2_resin_residue);
});

// 손계산 예제: 비주거 RC 6,000㎡ (5층, 면적 모드), 일괄 압쇄 vs 내장 마감재·철근·강재·비철 분리.
// 바뀌는 항목만 남는다. 굴착기 연료(ops)는 두 안이 같다.
//  철 재활용(D):   금속 438 t × (95% − 92%) = 13.14 t × 1.67           = 21.94 t
//  잔재 속 합성수지: (129 − 6.45) t × 0.72                              = 88.24 t
//  그 밖의 잔재:    (1,191.60 − 885.36) t × 0.023                       =  7.04 t
//  운반(C2):       (9,799.44 − 9,480.06) t × 10 km × 0.197 kg/t·km    =  0.63 t
//  합계 감축                                                            = 117.85 t (19.6 kg/㎡)
test("손계산 예제: 비주거 RC 6,000㎡ 내장 마감재·금속 분리의 감축량을 항목별로 재현한다", () => {
  const q = areaJob(rates, { usage: "비주거 RC", area: 6000, floors: 5, site: "normal", labor: "quantity" }, p);
  const plan = { finish: true, services: false, metal: true, structure: { wall: "crush", slab: "crush", frame: "crush" } };
  const crush = costScenario({ ...q, plan: undefined }, p, "crush");
  const sel = costScenario({ ...q, plan }, p, "selective");
  const steel = 438 * (0.95 - 0.92) * 1.67;
  const resin = (129 - 6.45) * 0.72;
  const other = (1191.6 - 885.36) * 0.023;
  const haul = (9799.44 - 9480.06) * 10 * 0.197 / 1000;
  near(sel.carbon.credit.steel - crush.carbon.credit.steel, steel, 0.01);
  near(crush.carbon.residue - sel.carbon.residue, resin + other, 0.01);
  near(crush.carbon.haul - sel.carbon.haul, haul, 0.01);
  near(crush.carbon.ops, sel.carbon.ops);
  near(crush.carbon.net - sel.carbon.net, steel + resin + other + haul, 0.02);
  near(crush.carbon.net - sel.carbon.net, 117.85, 0.05);
});

test("손계산 예제: 같은 건물에서 구조체 전부 절단하면 톤당 8.4 kgCO2가 더해진다", () => {
  const q = areaJob(rates, { usage: "비주거 RC", area: 6000, floors: 5, site: "normal", labor: "quantity" }, p);
  const plan = { finish: true, services: false, metal: true, structure: { wall: "cut", slab: "cut", frame: "cut" } };
  const r = costScenario({ ...q, plan }, p, "selective");
  // 압쇄 연료 = 561.12 h × 11.6 ℓ/h × 2.6 ÷ 8,416.8 t = 2.01 kg/t
  near(r.carbon.cutPerTon.avoided, 561.12 * 11.6 * 2.6 / 8416.8, 1e-6);
  near(r.carbon.cutPerTon.net, 0.258 * 32.3 + 2.08 - 2.0107, 0.001);
  near(r.carbon.method, 8416.8 * r.carbon.cutPerTon.net / 1000, 1e-6); // 약 70.7 t
});
