export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** OpenRouter chat/completions 호출. API 키는 여기(서버)에서만 사용한다. */
export async function chat({ signal, ...body }) {
  const baseUrl = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
  let response;
  let data;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    data = await response.json().catch((error) => {
      if (signal?.aborted) throw error;
      return null;
    });
  } catch (error) {
    if (signal?.aborted) {
      throw new ApiError(504, 'TIMEOUT', 'AI 응답 시간이 초과됐어요. 다시 시도해 주세요.');
    }
    console.error('OpenRouter 호출 실패:', error.message);
    throw new ApiError(502, 'UPSTREAM', 'AI 서비스에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
  }

  // OpenRouter는 HTTP 200 본문에 error를 담아 보내기도 한다.
  const status = response.ok ? data?.error?.code : response.status;
  if (status) {
    console.error(`OpenRouter 오류: ${status} ${data?.error?.message ?? ''}`);
    if (status === 429) {
      throw new ApiError(429, 'RATE_LIMIT', '무료 모델 요청 한도에 걸렸어요. 잠시 후 다시 시도해 주세요.');
    }
    throw new ApiError(502, 'UPSTREAM', 'AI 서비스에서 오류가 발생했어요. 잠시 후 다시 시도해 주세요.');
  }

  const choice = data?.choices?.[0];
  return {
    content: choice?.message?.content,
    finishReason: choice?.finish_reason,
    completionTokens: data?.usage?.completion_tokens,
  };
}

export function logParseFailure(label, { content, finishReason, completionTokens }) {
  console.error(
    `${label} 응답 파싱 실패: finish_reason=${finishReason}`,
    `completion_tokens=${completionTokens}`,
    `content=${JSON.stringify(content)?.slice(0, 400)}`,
  );
}
