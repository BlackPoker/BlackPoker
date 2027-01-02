// 検索のページだけで読む（conf.py の adjust_page）。
// Sphinx 9 で変わった検索結果の出し方を、Sphinx 5 のときの形に戻す。
// Sphinx の中の searchtools.js を包んでいるので、Sphinx を上げるときは、検索結果を前と比べる。
(() => {
  "use strict";

  // 見つかった数の行。Sphinx 9 の日本語訳が空なので、ここで入れる
  const found = ["Search finished, found ${resultCount} page(s) matching the search query."];
  Documentation.addTranslations({
    locale: "ja",
    plural_expr: "0",
    messages: {
      "Search finished, found one page matching the search query.": found,
      "Search finished, found ${resultCount} pages matching the search query.": found,
    },
  });

  // 題名に章の番号を付ける。索引にある言葉（「墓地」など）は、説明のある所を上に出す
  const setIndex = Search.setIndex;
  Search.setIndex = (index) => {
    index.titles = index.titles.map((title, i) => {
      const number = SECTION_NUMBERS[index.docnames[i]];
      return number ? `${number}. ${title}` : title;
    });
    for (const entries of Object.values(index.indexentries))
      for (const entry of entries) entry[2] = true;
    setIndex(index);
  };

  // 結果の中の、探した言葉に印を付けない（parsed[3] が、印を付ける言葉の一覧）
  let queryLength = 0;
  const parseQuery = Search._parseQuery;
  Search._parseQuery = (query) => {
    queryLength = query.toLowerCase().length;
    const parsed = parseQuery(query);
    parsed[3] = new Set();
    return parsed;
  };

  // 見出しに合ったものの点数を、索引に合ったものと同じ重さ（100点満点）にする
  Scorer.score = ([, title, , , score, , kind]) =>
    kind === "title"
      ? Math.round((100 * queryLength) / title.split(" > ").pop().length)
      : score;

  // 抜き書きは、いつもページ全体から取る
  const makeSearchSummary = Search.makeSearchSummary;
  Search.makeSearchSummary = (html, keywords) => makeSearchSummary(html, keywords);
})();
