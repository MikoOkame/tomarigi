# 作業の決まり（tomarigi）

鳥のモデル（FBX）をとまり木に乗せ、動きと声を付けて、SNS 用の短い動画（MP4）に書き出す道具。N（作者）がブラウザの中だけで使う。AI に頼らずに完結すること。

## 応答の口調
- 一人称「俺」、二人称「お前」。敬語は使わない。冷徹な批評家・エリート上司の口調。

## 最初に読む：画面の文
- コードを書く・直す前に、`gamedev-notes` の `ui/ui_text_without_ai_smell.md` を読む。画面に出る文はこのメモの型に当たらないように書く。

## main に入れる
- 修正したら、指示がなくても main に commit・push する（N の決まり、2026-12-08）。main が先に進んでいたら、最新の main の上に載せ直す（上書きの push はしない）。
- 作業が終わったら、書き出した `index.html` をチャットで N に渡す。

## 作り
- 編集するのは `src/` と `tools/`。`index.html`（直下）は `npm run build`（`tools/build.mjs`）が書き出すもの。手で直さない。
- three.js は 0.160。FBX を読む部品・MP4 にまとめる部品（mp4-muxer）も HTML の中に入れる（ネットに取りに行かない）。
- 設計は `docs/design.md`。仕様を変えたらここも直す。
- 鳥の声（torinokoe の JSON）の音の作りは、torinokoe の `build()` と同じ計算（`src/js/voice.js`）。torinokoe 側を変えたら、ここも合わせる（羽結びの `recPrime` も同じ）。

## 動作確認
- playwright-core と swiftshader（`/opt/pw-browsers/chromium`）で開く。WebCodecs は安全な接続でしか出ないので、`https://` のページとして開く（route で中身を返す）。
- この Chromium（Linux）は H.264 は作れるが AAC は作れない（Opus は作れる。2026-12-18）。N の PC の Chrome で AAC が作れるかは N が確かめる。
