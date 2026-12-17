import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const FOUNDATION_JSON = path.join(DOCS, 'data', 'foundation.json');
const AUDIO_OUT = path.join(DOCS, 'audio', 'foundation');
const CACHE_DIR = path.join(ROOT, '.cache_tts', 'foundation');
const COMMUTE_OUT = path.join(DOCS, 'commute_mp3');

const VOICES = {
  female: 'en-GB-SoniaNeural',
  male: 'en-GB-RyanNeural',
  zh: 'zh-CN-XiaoxiaoNeural'
};

const FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;
const FORCE = process.argv.includes('--force');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeSilenceBuffer(ms) {
  const frameCount = Math.max(1, Math.round(ms / 24));
  const frame = Buffer.alloc(144, 0);
  frame[0] = 0xff;
  frame[1] = 0xf3;
  frame[2] = 0x64;
  frame[3] = 0xc4;
  return Buffer.concat(Array.from({ length: frameCount }, () => frame));
}

function stripId3(buf) {
  if (buf.length > 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    return buf.subarray(10 + size);
  }
  return buf;
}

async function synthesizeToFile(text, voiceKey, outPath, rate = '+0%', retries = 3) {
  if (!FORCE && fs.existsSync(outPath) && fs.statSync(outPath).size > 200) {
    return fs.readFileSync(outPath);
  }
  ensureDir(path.dirname(outPath));
  const voiceName = VOICES[voiceKey] || VOICES.female;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const tts = new MsEdgeTTS();
    try {
      await tts.setMetadata(voiceName, FORMAT);
      const { audioStream } = tts.toStream(escapeXml(text), { rate });
      const chunks = [];
      await new Promise((resolve, reject) => {
        audioStream.on('data', c => chunks.push(c));
        audioStream.on('end', resolve);
        audioStream.on('error', reject);
      });
      const buf = Buffer.concat(chunks);
      if (buf.length < 200) throw new Error(`Empty audio (${buf.length}B)`);
      fs.writeFileSync(outPath, buf);
      return buf;
    } catch (err) {
      if (attempt === retries) throw err;
      console.warn(`  [retry ${attempt}/${retries}] ${path.basename(outPath)}: ${err.message}`);
      await new Promise(r => setTimeout(r, 800 * attempt));
    } finally {
      try { tts.close(); } catch {}
    }
  }
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return;
  ensureDir(dest);
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDirSync(s, d);
    else if (!fs.existsSync(d) || fs.statSync(s).size !== fs.statSync(d).size) {
      fs.copyFileSync(s, d);
    }
  }
}

async function main() {
  // 1. Sync existing Unit 38/39 data, audio & commute_mp3 into docs/ so docs/ is 100% self-contained for GitHub Pages
  console.log('同步现有 Unit 38 / Unit 39 数据与音频到 docs/...');
  copyDirSync(path.join(ROOT, 'data'), path.join(DOCS, 'data'));
  copyDirSync(path.join(ROOT, 'audio', 'unit_38'), path.join(DOCS, 'audio', 'unit_38'));
  copyDirSync(path.join(ROOT, 'audio', 'unit_39'), path.join(DOCS, 'audio', 'unit_39'));
  copyDirSync(path.join(ROOT, 'commute_mp3'), COMMUTE_OUT);

  // 2. Generate Foundation 8 Stages British English audio
  const foundation = JSON.parse(fs.readFileSync(FOUNDATION_JSON, 'utf8'));
  ensureDir(AUDIO_OUT);
  ensureDir(CACHE_DIR);
  ensureDir(COMMUTE_OUT);

  const allQuestions = [];
  const allPairs = [];
  for (const st of foundation.stages) {
    for (const q of st.questions) {
      allQuestions.push({ stage: st, q });
      if (q.type === 'match' && Array.isArray(q.pairs)) {
        for (const p of q.pairs) {
          allPairs.push({ q, p });
        }
      }
    }
  }

  console.log(`\n开始生成基础 8 关英音音频：${allQuestions.length} 题 + ${allPairs.length} 条配对语音...`);

  let doneQ = 0;
  const qClips = await runPool(allQuestions, 3, async ({ stage, q }) => {
    const voiceKey = q.voice === 'male' ? 'male' : 'female';
    const normalPath = path.join(AUDIO_OUT, `${q.id}.mp3`);
    const slowPath = path.join(CACHE_DIR, `${q.id}_slow.mp3`);
    const zhPath = path.join(CACHE_DIR, `${q.id}_zh.mp3`);

    const normalBuf = await synthesizeToFile(q.audioText, voiceKey, normalPath, '+0%');
    const slowBuf = await synthesizeToFile(q.audioText, voiceKey, slowPath, '-22%');
    const cleanZh = (q.zhHint || '').replace(/^音频[：:]\s*/, '');
    const zhBuf = await synthesizeToFile(cleanZh, 'zh', zhPath, '+0%');

    doneQ++;
    if (doneQ % 10 === 0 || doneQ === allQuestions.length) {
      console.log(`  主音频进度: ${doneQ}/${allQuestions.length}`);
    }
    return { stage, q, normalBuf, slowBuf, zhBuf };
  });

  await runPool(allPairs, 3, async ({ q, p }) => {
    const voiceKey = q.voice === 'male' ? 'male' : 'female';
    const pPath = path.join(AUDIO_OUT, `${p.id}.mp3`);
    await synthesizeToFile(`${p.left}`, voiceKey, pPath, '+0%');
  });
  console.log(`  配对左句语音生成完成 (${allPairs.length} 条)`);

  // 3. Assemble 2 Foundation Commute MP3 packs (Stages 1-4 & Stages 5-8 so each track is a nice ~10-12 min commute!)
  async function buildCommutePack(packName, titleZh, stageNums) {
    const intro = await synthesizeToFile(
      `${titleZh}。每句先听慢速英音，再听常速英音和中文意思，最后留白两秒半，请小声跟读。`,
      'zh',
      path.join(CACHE_DIR, `${packName}_intro.mp3`)
    );
    const outro = await synthesizeToFile(
      `${titleZh}练习完成，坚持每天磨耳朵，你会越来越顺！`,
      'zh',
      path.join(CACHE_DIR, `${packName}_outro.mp3`)
    );
    const parts = [stripId3(intro), makeSilenceBuffer(900)];
    let lastStage = null;
    for (const c of qClips) {
      if (!stageNums.includes(c.stage.number)) continue;
      if (lastStage !== c.stage.number) {
        const stAnnounce = await synthesizeToFile(
          `第 ${c.stage.number} 关，${c.stage.zhTitle}。`,
          'zh',
          path.join(CACHE_DIR, `stage_${c.stage.number}_announce.mp3`)
        );
        parts.push(stripId3(stAnnounce), makeSilenceBuffer(700));
        lastStage = c.stage.number;
      }
      parts.push(
        stripId3(c.slowBuf),
        makeSilenceBuffer(650),
        stripId3(c.normalBuf),
        makeSilenceBuffer(550),
        stripId3(c.zhBuf),
        makeSilenceBuffer(450),
        stripId3(c.normalBuf),
        makeSilenceBuffer(2600)
      );
    }
    parts.push(stripId3(outro));
    const outFile = path.join(COMMUTE_OUT, `${packName}.mp3`);
    fs.writeFileSync(outFile, Buffer.concat(parts));
    console.log(`  [生成] docs/commute_mp3/${packName}.mp3 (${(fs.statSync(outFile).size / 1024 / 1024).toFixed(2)} MB)`);
  }

  await buildCommutePack('Foundation_01_基础第1-4关_磨耳朵', '基础热身第 1 到第 4 关，日常入门英音磨耳朵', [1, 2, 3, 4]);
  await buildCommutePack('Foundation_02_基础第5-8关_磨耳朵', '基础热身第 5 到第 8 关，场景与综合英音磨耳朵', [5, 6, 7, 8]);

  console.log('\n基础 8 关全部英音音频与坐车 MP3 生成完毕！');
}

main().catch(err => {
  console.error('生成失败:', err);
  process.exit(1);
});
