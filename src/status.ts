/**
 * 頂列右上角：日期星期時間。
 *
 * 電量拿掉了：SDK 的 `DeviceStatus.batteryLevel` 在真機上回的值對不上實際電量，
 * 顯示一個錯的數字不如不顯示。
 *
 * v0.2.0 把天氣也拿掉了（原本佔左上角）：這支 app 的頂列只剩 576px 的一行，
 * 而**期別**是對獎時唯一非看不可的脈絡（拿上一期號碼對這期發票是最貴的錯誤）。
 * 天氣跟對獎沒有任何關係，佔著最左邊那個最先被讀到的位置就是資訊層級排錯。
 * 讓出來的位置給期別 + 底線的兌領期倒數。理由寫在 docs/UIUX.md §2。
 */

const WEEK = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

/** 右上角：日期 星期 時間，例如 `8/7 FRI 21:55`。 */
export function dateTimeText(): string {
  const d = new Date()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${WEEK[d.getDay()]} ${hh}:${mm}`
}
