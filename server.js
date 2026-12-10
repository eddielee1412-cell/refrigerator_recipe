import express from 'express';
import { fileURLToPath } from 'node:url';
import { ApiError } from './lib/openrouter.js';
import { recognizeIngredients } from './lib/recognize.js';
import { generateRecipes, normalizeRequest } from './lib/recipes.js';

try {
  process.loadEnvFile(fileURLToPath(new URL('.env', import.meta.url)));
} catch {
  // .env가 없으면 시스템 환경변수를 사용한다.
}

if (!process.env.OPENROUTER_API_KEY) {
  console.error('OPENROUTER_API_KEY가 없습니다. .env.example을 참고해 .env를 만들어 주세요.');
  process.exit(1);
}

const IMAGE_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const app = express();
app.use(express.static(fileURLToPath(new URL('public', import.meta.url))));
app.use(express.json({ limit: '5mb' }));

app.post('/api/recognize', async (req, res) => {
  const image = req.body?.image;
  if (typeof image !== 'string' || !IMAGE_PATTERN.test(image)) {
    throw new ApiError(400, 'BAD_IMAGE', 'JPEG, PNG, WebP 사진만 사용할 수 있어요.');
  }
  res.json({ ingredients: await recognizeIngredients(image) });
});

app.post('/api/recipes', async (req, res) => {
  res.json({ recipes: await generateRecipes(normalizeRequest(req.body)) });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  if (error.type === 'entity.too.large' || error.type === 'entity.parse.failed') {
    return res
      .status(error.status)
      .json({ error: { code: 'BAD_IMAGE', message: '사진을 읽을 수 없거나 너무 커요.' } });
  }
  console.error(error);
  res.status(500).json({ error: { code: 'UPSTREAM', message: '서버 오류가 발생했어요.' } });
});

// 기본은 이 PC에서만 접속 가능 (다른 사람이 내 API 키 사용량을 쓰지 않도록)
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 3000;
app.listen(port, host, (error) => {
  if (error) throw error;
  console.log(`http://localhost:${port}`);
});
