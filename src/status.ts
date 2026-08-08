/**
 * 頂列常駐狀態：左上角天氣溫度、右上角日期星期時間。
 *
 * 電量拿掉了：SDK 的 `DeviceStatus.batteryLevel` 在真機上回的值對不上實際電量，
 * 顯示一個錯的數字不如不顯示。天氣走 Open-Meteo——免金鑰、回應帶 CORS，所以打包成 .ehpk 之後直接連也不會被擋
 * （單字那條要走自家 API 才有 CORS/認證問題，這條沒有）。
 */

const WEATHER_URL =
  'https://api.open-meteo.com/v1/forecast' +
  '?latitude=25.033&longitude=121.565&current=temperature_2m,weather_code&timezone=Asia%2FTaipei'

/**
 * WMO weather code → 短標籤。眼鏡字型印不出 ⛅ ☂ ❄ 這類符號（實測整個不見），
 * 所以改用英文短字；晴/多雲不加標籤，避免常態佔掉右下角的寬度。
 */
function weatherTag(code: number): string {
  if (code <= 3) return ''            // 晴到多雲：不標，看溫度就好
  if (code <= 48) return 'FOG'
  if (code <= 57) return 'DRZL'
  if (code <= 67) return 'RAIN'
  if (code <= 77) return 'SNOW'
  if (code <= 82) return 'RAIN'
  if (code <= 86) return 'SNOW'
  return 'STORM'
}

export interface Weather {
  temp: number
  tag: string
}

export async function fetchWeather(): Promise<Weather | null> {
  try {
    const res = await fetch(WEATHER_URL)
    if (!res.ok) return null
    const j = await res.json()
    const temp = Math.round(j?.current?.temperature_2m)
    const code = Number(j?.current?.weather_code ?? -1)
    if (!Number.isFinite(temp)) return null
    return { temp, tag: weatherTag(code) }
  } catch {
    return null
  }
}

const WEEK = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

/** 右上角：日期 星期 時間，例如 `8/7 FRI 21:55`。 */
export function dateTimeText(): string {
  const d = new Date()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${WEEK[d.getDay()]} ${hh}:${mm}`
}

/** 左上角：天氣，例如 `26°` 或 `26° RAIN`；拿不到就空字串。 */
export function weatherText(w: Weather | null): string {
  if (!w) return ''
  return w.tag ? `${w.temp}° ${w.tag}` : `${w.temp}°`
}


