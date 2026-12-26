const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const DECODE = (() => {
  const table = new Int16Array(128).fill(-1)
  for (let i = 0; i < ALPHABET.length; i++) table[ALPHABET.charCodeAt(i)] = i
  return table
})()

/**
 * 字节 → base64。localStorage 只能存字符串，用它把原始字节（B1 手动切编码要用）
 * 一起存下来。手写而非 btoa：Node 与浏览器行为一致，大文件也不会爆调用栈。
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  let chunk = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = bytes[i + 1] ?? 0
    const b2 = bytes[i + 2] ?? 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    chunk +=
      ALPHABET[(triple >> 18) & 0x3f] +
      ALPHABET[(triple >> 12) & 0x3f] +
      (i + 1 < bytes.length ? ALPHABET[(triple >> 6) & 0x3f] : '=') +
      (i + 2 < bytes.length ? ALPHABET[triple & 0x3f] : '=')
    // 分批拼接：一次性 += 会让长字符串退化成 O(n²)
    if (chunk.length >= 8192) {
      out += chunk
      chunk = ''
    }
  }
  return out + chunk
}

export function base64ToBytes(text: string): Uint8Array {
  // 直接填入目标数组，避免大书恢复时再分配一个逐字符的 JS 数字数组。
  const bytes = new Uint8Array(Math.floor(text.length * 3 / 4))
  let at = 0
  let bits = 0
  let buffer = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 128 || DECODE[code] < 0) continue
    buffer = (buffer << 6) | DECODE[code]
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[at++] = buffer >>> bits
    }
  }
  return bytes.subarray(0, at)
}
