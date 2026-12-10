import { parseIngredients } from './ingredients.js';
import { ApiError, chat, logParseFailure } from './openrouter.js';

const MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const TIMEOUT_MS = 60_000;

const PROMPT = `이 사진은 냉장고 내부입니다. 사진에서 보이는 식재료(음식 재료)만 찾아주세요.
- 한국어 일반 명칭으로 쓰세요 (예: 달걀, 우유, 대파)
- 용기나 브랜드명이 아니라 재료 이름을 쓰세요
- 확실하지 않으면 제외하세요
- 식재료가 없으면 빈 배열 [] 로 답하세요
- 다른 설명 없이 JSON 문자열 배열로만 답하세요. 예: ["달걀","우유"]`;

/** 이미지(data URL)에서 재료 목록을 얻는다. 파싱 실패 시 1회 재시도. */
export async function recognizeIngredients(image) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await chat({
      signal,
      model: MODEL,
      max_tokens: 1500,
      temperature: 0.2,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: PROMPT },
            { type: 'image_url', image_url: { url: image } },
          ],
        },
      ],
    });
    const ingredients = parseIngredients(reply.content);
    if (ingredients) return ingredients;
    logParseFailure('인식', reply);
  }
  throw new ApiError(502, 'PARSE', '인식에 실패했어요. 다시 시도하거나 직접 추가해 주세요.');
}
