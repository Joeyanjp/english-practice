import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'data', 'manifest.json');
const AUDIO_DIR = path.join(ROOT, 'audio');
const COMMUTE_DIR = path.join(ROOT, 'commute_mp3');
const CACHE_DIR = path.join(ROOT, '.cache_tts');

const VOICES = {
  female: 'en-GB-SoniaNeural',
  male: 'en-GB-RyanNeural',
  zh: 'zh-CN-XiaoxiaoNeural'
};

const FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;
const FORCE = process.argv.includes('--force');
const UNIT_FILTER = process.argv.find(a => a.startsWith('--unit='))?.split('=')[1];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function escapeXml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// MPEG-2 Layer III, 24kHz, 48kbps, mono frame = 144 bytes = 24ms exact silence
function makeSilenceBuffer(ms) {
  const frameDurationMs = 24;
  const frameCount = Math.max(1, Math.round(ms / frameDurationMs));
  const frame = Buffer.alloc(144, 0);
  // Header: 0xFF 0xF3 0x64 0xC4 -> MPEG-2, Layer III, no CRC, 48kbps, 24kHz, no padding, mono, original
  frame[0] = 0xff;
  frame[1] = 0xf3;
  frame[2] = 0x64;
  frame[3] = 0xc4;
  return Buffer.concat(Array.from({ length: frameCount }, () => frame));
}

// Strip any leading ID3v2 tag if present so raw MPEG frames concatenate cleanly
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
        audioStream.on('data', chunk => chunks.push(chunk));
        audioStream.on('end', resolve);
        audioStream.on('error', reject);
      });
      const buf = Buffer.concat(chunks);
      if (buf.length < 200) {
        throw new Error(`Empty audio returned (${buf.length} bytes)`);
      }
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
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function processUnit(unitMeta) {
  const unitPath = path.join(ROOT, unitMeta.file);
  const unit = JSON.parse(fs.readFileSync(unitPath, 'utf8'));
  const unitAudioDir = path.join(AUDIO_DIR, unit.id);
  const unitCacheDir = path.join(CACHE_DIR, unit.id);
  ensureDir(unitAudioDir);
  ensureDir(unitCacheDir);
  ensureDir(COMMUTE_DIR);

  console.log(`\n=== 生成音频: ${unit.title} (${unit.items.length} 句 + ${unit.dialogues.length} 段对话) ===`);

  let doneItems = 0;
  const itemClips = await runPool(unit.items, 3, async (item) => {
    const voiceKey = item.voice === 'male' ? 'male' : 'female';
    const normalPath = path.join(unitAudioDir, `${item.id}.mp3`);
    const slowPath = path.join(unitCacheDir, `${item.id}_slow.mp3`);
    const zhPath = path.join(unitCacheDir, `${item.id}_zh.mp3`);
    const cuePath = path.join(unitCacheDir, `${item.id}_cue.mp3`);

    const normalBuf = await synthesizeToFile(item.en, voiceKey, normalPath, '+0%');
    const slowBuf = await synthesizeToFile(item.en, voiceKey, slowPath, '-22%');
    const zhBuf = await synthesizeToFile(item.zh, 'zh', zhPath, '+0%');
    const cueBuf = await synthesizeToFile(item.cue || item.zh, 'zh', cuePath, '+0%');

    doneItems++;
    if (doneItems % 8 === 0 || doneItems === unit.items.length) {
      console.log(`  句子进度: ${doneItems}/${unit.items.length}`);
    }
    return { item, normalBuf, slowBuf, zhBuf, cueBuf };
  });

  if (itemClips.length > 0) {
    const hdr = stripId3(itemClips[0].normalBuf).subarray(0, 4).toString('hex');
    console.log(`  音频帧头校验: ${hdr}`);
  }

  const dialogueClips = [];
  for (const dlg of unit.dialogues) {
    const titleZhBuf = await synthesizeToFile(
      `${dlg.title}。${dlg.scene}`,
      'zh',
      path.join(unitCacheDir, `${dlg.id}_intro.mp3`),
      '+0%'
    );
    const lineClips = await runPool(dlg.lines, 3, async (line) => {
      const voiceKey = line.voice === 'male' ? 'male' : 'female';
      const linePath = path.join(unitAudioDir, `${line.id}.mp3`);
      const zhLinePath = path.join(unitCacheDir, `${line.id}_zh.mp3`);
      const enBuf = await synthesizeToFile(line.en, voiceKey, linePath, '+0%');
      const zhBuf = await synthesizeToFile(line.zh, 'zh', zhLinePath, '+0%');
      return { line, enBuf, zhBuf };
    });
    dialogueClips.push({ dlg, titleZhBuf, lineClips });
    console.log(`  对话完成: ${dlg.title} (${dlg.lines.length} 句)`);
  }

  // Assemble Commute MP3 #1: 磨耳朵跟读版
  const num = unit.unitNumber;
  const track1Intro = await synthesizeToFile(
    `第 ${num} 单元，磨耳朵英音跟读版。共 ${unit.items.length} 句核心表达。每句先听慢速英音，再听常速英音和中文意思，最后留白三秒，请小声跟读。开始练习。`,
    'zh',
    path.join(unitCacheDir, `track1_intro.mp3`)
  );
  const track1Outro = await synthesizeToFile(
    `第 ${num} 单元磨耳朵跟读版练习完成，做得非常棒！`,
    'zh',
    path.join(unitCacheDir, `track1_outro.mp3`)
  );

  const t1Parts = [stripId3(track1Intro), makeSilenceBuffer(1000)];
  for (const c of itemClips) {
    t1Parts.push(
      stripId3(c.slowBuf),
      makeSilenceBuffer(750),
      stripId3(c.normalBuf),
      makeSilenceBuffer(600),
      stripId3(c.zhBuf),
      makeSilenceBuffer(500),
      stripId3(c.normalBuf),
      makeSilenceBuffer(3000)
    );
  }
  t1Parts.push(stripId3(track1Outro));
  const track1Path = path.join(COMMUTE_DIR, `Unit${num}_01_磨耳朵跟读版.mp3`);
  fs.writeFileSync(track1Path, Buffer.concat(t1Parts));
  console.log(`  [生成] ${path.relative(ROOT, track1Path)} (${(fs.statSync(track1Path).size / 1024 / 1024).toFixed(2)} MB)`);

  // Assemble Commute MP3 #2: 中英快反测试版
  const track2Intro = await synthesizeToFile(
    `第 ${num} 单元，中英口语快反测试版。先听中文场景提示，然后留白四秒，请在心里或小声说出英文，再听两遍标准英音核对。准备好了吗？开始。`,
    'zh',
    path.join(unitCacheDir, `track2_intro.mp3`)
  );
  const track2Outro = await synthesizeToFile(
    `第 ${num} 单元中英快反测试完成！没反应过来的句子，回家可以在网页错题本里重点巩固。`,
    'zh',
    path.join(unitCacheDir, `track2_outro.mp3`)
  );

  const t2Parts = [stripId3(track2Intro), makeSilenceBuffer(1000)];
  for (const c of itemClips) {
    t2Parts.push(
      stripId3(c.cueBuf),
      makeSilenceBuffer(4000),
      stripId3(c.normalBuf),
      makeSilenceBuffer(900),
      stripId3(c.normalBuf),
      makeSilenceBuffer(1500)
    );
  }
  t2Parts.push(stripId3(track2Outro));
  const track2Path = path.join(COMMUTE_DIR, `Unit${num}_02_中英快反测试版.mp3`);
  fs.writeFileSync(track2Path, Buffer.concat(t2Parts));
  console.log(`  [生成] ${path.relative(ROOT, track2Path)} (${(fs.statSync(track2Path).size / 1024 / 1024).toFixed(2)} MB)`);

  // Assemble Commute MP3 #3: 场景对话精听版
  const track3Intro = await synthesizeToFile(
    `第 ${num} 单元，英音场景对话精听版。每段对话先连贯盲听一遍，再逐句中英对照跟读。`,
    'zh',
    path.join(unitCacheDir, `track3_intro.mp3`)
  );
  const fullPassCue = await synthesizeToFile(
    `第一遍，全英文连贯盲听。`,
    'zh',
    path.join(unitCacheDir, `track3_pass1.mp3`)
  );
  const breakdownCue = await synthesizeToFile(
    `第二遍，逐句对照与留白跟读。`,
    'zh',
    path.join(unitCacheDir, `track3_pass2.mp3`)
  );
  const track3Outro = await synthesizeToFile(
    `第 ${num} 单元场景对话精听完成！`,
    'zh',
    path.join(unitCacheDir, `track3_outro.mp3`)
  );

  const t3Parts = [stripId3(track3Intro), makeSilenceBuffer(1000)];
  for (const dc of dialogueClips) {
    t3Parts.push(
      stripId3(dc.titleZhBuf),
      makeSilenceBuffer(800),
      stripId3(fullPassCue),
      makeSilenceBuffer(700)
    );
    for (const lc of dc.lineClips) {
      t3Parts.push(stripId3(lc.enBuf), makeSilenceBuffer(550));
    }
    t3Parts.push(makeSilenceBuffer(1200), stripId3(breakdownCue), makeSilenceBuffer(700));
    for (const lc of dc.lineClips) {
      t3Parts.push(
        stripId3(lc.enBuf),
        makeSilenceBuffer(500),
        stripId3(lc.zhBuf),
        makeSilenceBuffer(450),
        stripId3(lc.enBuf),
        makeSilenceBuffer(2600)
      );
    }
    t3Parts.push(makeSilenceBuffer(1500));
  }
  t3Parts.push(stripId3(track3Outro));
  const track3Path = path.join(COMMUTE_DIR, `Unit${num}_03_对话精听版.mp3`);
  fs.writeFileSync(track3Path, Buffer.concat(t3Parts));
  console.log(`  [生成] ${path.relative(ROOT, track3Path)} (${(fs.statSync(track3Path).size / 1024 / 1024).toFixed(2)} MB)`);
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const targets = UNIT_FILTER
    ? manifest.units.filter(u => u.id === UNIT_FILTER || String(u.unitNumber) === UNIT_FILTER)
    : manifest.units;

  if (targets.length === 0) {
    console.error('未找到匹配的单元:', UNIT_FILTER);
    process.exit(1);
  }

  for (const u of targets) {
    await processUnit(u);
  }
  console.log('\n全部英音音频与随身 MP3 生成完毕！');
}

main().catch(err => {
  console.error('生成音频失败:', err);
  process.exit(1);
});
