const MAX_ITEMS = 50;
const MAX_NAME_LENGTH = 20;

/** 모델 응답에서 JSON 배열을 추출해 정제한다. 형식이 틀리면 null. */
export function parseIngredients(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end <= start) return null;

  let items;
  try {
    items = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!Array.isArray(items)) return null;

  const seen = new Set();
  const result = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    const key = name.replace(/\s+/g, '').toLowerCase();
    if (!key || name.length > MAX_NAME_LENGTH || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
    if (result.length === MAX_ITEMS) break;
  }
  return result;
}
