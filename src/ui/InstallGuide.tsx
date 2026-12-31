export const installed = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent)

/** ホーム画面への追加の案内。端末に合わせて出し分ける */
export function InstallGuide() {
  const ios = isIos()
  const android = /Android/.test(navigator.userAgent)
  return (
    <section className="guide">
      <h2>ホーム画面に追加すると、アプリのように使えます</h2>
      {!android && (
        <>
          {!ios && <h3>iPhone</h3>}
          <ol>
            <li>Safari でこのページを開く</li>
            <li>共有ボタン（四角から上向きの矢印）を押す。見当たらなければ「…」の中にあります</li>
            <li>「ホーム画面に追加」を選ぶ</li>
            <li>追加されたアイコンから開き、ログインする</li>
          </ol>
        </>
      )}
      {!ios && (
        <>
          {!android && <h3>Android</h3>}
          <ol>
            <li>Chrome でこのページを開く</li>
            <li>右上の「︙」を押す</li>
            <li>「ホーム画面に追加」または「アプリをインストール」を選ぶ</li>
          </ol>
        </>
      )}
    </section>
  )
}
