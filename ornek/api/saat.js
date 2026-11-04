// GET /api/saat
export function GET(istek) {
  return { saat: new Date().toLocaleTimeString('tr-TR'), yol: istek.url.pathname };
}
