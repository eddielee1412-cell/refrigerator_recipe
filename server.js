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

// Supabase 클라이언트 라이브러리는 설치한 패키지에서 직접 제공한다.
const supabaseBundle = fileURLToPath(
  new URL('node_modules/@supabase/supabase-js/dist/umd/supabase.js', import.meta.url),
);
app.get('/vendor/supabase.js', (req, res) => res.sendFile(supabaseBundle));

// 브라우저에 공개해도 되는 값만 보낸다. publishable 키가 아니면 보내지 않는다.
app.get('/api/config', (req, res) => {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
  const ok = Boolean(url && key?.startsWith('sb_publishable_'));
  res.json({ supabaseUrl: ok ? url : null, supabaseKey: ok ? key : null });
});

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
