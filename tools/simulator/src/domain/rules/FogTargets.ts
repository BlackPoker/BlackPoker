/**
 * フォグの対象（bindings.target）のうち、ユニットの ID ではなく「だれ全員か」を表す言葉 → 画面に出す文。
 * この言葉は公開の情報なので、観測で隠さない（hiddenNames.ts）。
 * BP言語で書ける言葉を増やしたら、ここにも足す（bpLanguageDrift.test.ts が見張る）。
 */
export const FOG_GROUP_TARGETS: ReadonlyMap<string, string> = new Map([["self.soldiers", "自分の兵士全て"]]);
