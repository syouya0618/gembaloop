"use strict";
const by = (id) => document.getElementById(id);
const scenarios = {
  forward: [
    ["棚卸し作業あり", "未照会", "計数前", "未入力", "現場の棚卸し作業から連携先の結果を照会します。", "未入力の結果を確認"],
    ["棚卸し作業あり", "未入力", "計数前", "未入力", "棚卸し側は計数前です。未入力を0個とは扱いません。", "計数後の場面に進む"],
    ["棚卸し作業あり", "再照会前", "計数済みの例", "0 個", "棚卸し側で数え終えた架空の場面に切り替わりました。", "計数済みの結果を照会"],
    ["結果を確認", "0 個", "計数済みの例", "0 個", "現場側で、数えた結果の0個を確認しました。", "完了"],
  ],
  reverse: [
    ["棚卸し作業あり", "未照会", "場所を確認中", "12 個", "棚卸し側から、この場所の関連作業を照会します。", "関連作業を照会"],
    ["棚卸し作業あり", "未照会", "関連作業を表示", "12 個", "棚卸し側に共有済みの作業名・状態・期限を表示します。", "権限取消後の場面に進む"],
    ["棚卸し作業あり", "未照会", "権限取消済みの例", "12 個", "共有が取り消された架空の場面に切り替わりました。", "関連作業を再照会"],
    ["棚卸し作業あり", "未照会", "共有情報を非表示", "12 個", "権限がないため共有情報を隠します。棚卸し数量は上書きしません。", "完了"],
  ],
};
let direction = "forward";
let step = 0;
function render() {
  const [gl, gc, ih, ic, description, action] = scenarios[direction][step];
  for (const [id, value] of Object.entries({"gl-state": gl,"gl-count":gc,"ih-state":ih,"ih-count":ic,hint:description,next:action})) by(id).textContent = value;
  const shared = direction === "reverse" && step === 1;
  by("shared-row").hidden = !shared;
  by("shared-task").textContent = shared ? "補充前の確認 · 未着手 · 12月18日" : "";
  by("step").textContent = step === 3 ? "完了 / 3 手順" : `手順 ${step + 1} / 3`;
  by("next").disabled = step === 3;
  for (const d of ["forward","reverse"]) by(d).setAttribute("aria-pressed", String(direction === d));
}
function choose(d) {
  direction = d;
  step = 0;
  render();
}
by("forward").addEventListener("click", () => choose("forward"));
by("reverse").addEventListener("click", () => choose("reverse"));
by("reset").addEventListener("click", () => choose("forward"));
by("next").addEventListener("click", () => {
  if (step < 3) step += 1;
  render();
});
render();
