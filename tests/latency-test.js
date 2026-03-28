/**
 * tests/latency-test.js
 * Integration test: simulates the pipeline without audio capture.
 * Run: node tests/latency-test.js tests/sample.wav
 * Loads API keys from .env.local via dotenv
 */

require('dotenv').config({ path: '.env.local' });

const fs = require('fs');
const path = require('path');
const { DeepgramClient } = require('@deepgram/sdk');

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

if (!DEEPGRAM_API_KEY || !ANTHROPIC_API_KEY) {
  console.error('ERROR: Set DEEPGRAM_API_KEY and ANTHROPIC_API_KEY environment variables.');
  process.exit(1);
}

const THRESHOLDS = {
  stt_ms: 400,
  ai_first_token_ms: 300,
  total_ms: 800,
};

/**
 * Parse a WAV file and return PCM data + format info.
 * Properly handles variable-length headers and extra chunks.
 */
function parseWav(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') throw new Error('Not a RIFF file');
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAVE file');

  let offset = 12;
  let sampleRate, numChannels, bitsPerSample, dataOffset, dataSize;

  while (offset < buffer.length - 8) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);

    if (chunkId === 'fmt ') {
      numChannels  = buffer.readUInt16LE(offset + 10);
      sampleRate   = buffer.readUInt32LE(offset + 12);
      bitsPerSample = buffer.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize   = chunkSize;
      break;
    }
    offset += 8 + chunkSize;
  }

  if (!dataOffset) throw new Error('No data chunk found in WAV file');
  return { sampleRate, numChannels, bitsPerSample, dataOffset, dataSize };
}

/**
 * Send a WAV file to Deepgram via the official SDK and measure STT latency.
 */
async function measureSTT(wavPath) {
  const wavData = fs.readFileSync(wavPath);
  const fmt = parseWav(wavData);
  const pcmData = wavData.slice(fmt.dataOffset, fmt.dataOffset + fmt.dataSize);

  console.log(`   WAV format: ${fmt.sampleRate}Hz, ${fmt.numChannels}ch, ${fmt.bitsPerSample}-bit — ${(pcmData.length / 1024).toFixed(1)}KB`);

  if (fmt.bitsPerSample !== 16) {
    throw new Error(`WAV must be 16-bit PCM. Convert with: ffmpeg -i ${wavPath} -ar 16000 -ac 1 -sample_fmt s16 tests/sample.wav`);
  }

  const deepgram = new DeepgramClient({ apiKey: DEEPGRAM_API_KEY });

  const socket = await deepgram.listen.v1.createConnection({
    model: 'nova-2',
    encoding: 'linear16',
    sample_rate: fmt.sampleRate,
    channels: fmt.numChannels,
    interim_results: true,
    endpointing: 500,
    utterance_end_ms: 1500,
  });

  socket.connect();
  await socket.waitForOpen();

  return new Promise((resolve, reject) => {
    let firstChunkTime = Date.now();
    let firstFinalTime = null;
    let finalTranscript = '';

    // Send all PCM chunks then close stream
    const chunkSize = 256;
    for (let i = 0; i < pcmData.length; i += chunkSize) {
      socket.sendMedia(pcmData.slice(i, i + chunkSize));
    }
    socket.sendCloseStream();

    socket.on('message', (data) => {
      if (data.type === 'Results') {
        const alt = data.channel?.alternatives?.[0];
        if (alt?.transcript && data.is_final) {
          if (!firstFinalTime) firstFinalTime = Date.now();
          finalTranscript += (finalTranscript ? ' ' : '') + alt.transcript;
        }
      }
    });

    socket.on('close', () => {
      const sttMs = firstFinalTime ? firstFinalTime - firstChunkTime : -1;
      resolve({ stt_ms: sttMs, transcript: finalTranscript });
    });

    socket.on('error', reject);

    setTimeout(() => {
      socket.close();
      reject(new Error('STT timeout — no transcript received in 15s'));
    }, 15000);
  });
}

/**
 * Send transcript to Claude Haiku and measure first-token latency.
 */
async function measureAI(transcript) {
  const startTime = Date.now();
  let firstTokenTime = null;
  let tokenCount = 0;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 256,
      stream: true,
      system: 'You are a real-time AI assistant. Be concise. Max 2-3 sentences.',
      messages: [{ role: 'user', content: transcript }],
    }),
  });

  if (!response.ok) {
    throw new Error(`Claude API ${response.status}: ${await response.text()}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let accumulated = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    accumulated += decoder.decode(value, { stream: true });
    const lines = accumulated.split('\n');
    accumulated = lines.pop();

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const jsonStr = line.slice(6);
      if (jsonStr === '[DONE]') continue;

      try {
        const event = JSON.parse(jsonStr);
        if (event.type === 'content_block_delta' && event.delta?.text) {
          if (!firstTokenTime) firstTokenTime = Date.now();
          tokenCount++;
        }
      } catch (e) {
        // Skip
      }
    }
  }

  const endTime = Date.now();
  const aiFirstTokenMs = firstTokenTime ? firstTokenTime - startTime : -1;
  const totalAiMs = endTime - startTime;
  const tokensPerSec = totalAiMs > 0 ? (tokenCount / totalAiMs) * 1000 : 0;

  return { ai_first_token_ms: aiFirstTokenMs, ai_total_ms: totalAiMs, tokens_per_sec: tokensPerSec };
}

/**
 * Run the full latency test.
 */
async function run() {
  // Use a sample WAV file if provided, otherwise create a minimal one
  const wavPath = process.argv[2] || path.join(__dirname, 'sample.wav');

  if (!fs.existsSync(wavPath)) {
    console.error(`ERROR: WAV file not found: ${wavPath}`);
    console.error('Usage: node tests/latency-test.js [path/to/sample.wav]');
    console.error('Provide a 16kHz mono 16-bit PCM WAV file.');
    process.exit(1);
  }

  console.log('--- high-insight Latency Test ---\n');

  // Step 1: Measure STT
  console.log('1. Measuring STT latency...');
  const stt = await measureSTT(wavPath);
  console.log(`   STT latency: ${stt.stt_ms}ms`);
  console.log(`   Transcript: "${stt.transcript.slice(0, 100)}..."\n`);

  if (!stt.transcript) {
    console.error('ERROR: No transcript received. Check audio file and API key.');
    process.exit(1);
  }

  // Step 2: Measure AI
  console.log('2. Measuring AI first-token latency...');
  const ai = await measureAI(stt.transcript);
  console.log(`   AI first token: ${ai.ai_first_token_ms}ms`);
  console.log(`   Token throughput: ${ai.tokens_per_sec.toFixed(1)} tokens/sec\n`);

  // Summary
  const totalMs = stt.stt_ms + ai.ai_first_token_ms;
  const summary = {
    stt_ms: stt.stt_ms,
    ai_first_token_ms: ai.ai_first_token_ms,
    total_ms: totalMs,
    tokens_per_sec: Math.round(ai.tokens_per_sec * 10) / 10,
  };

  console.log('--- Results ---');
  console.log(JSON.stringify(summary, null, 2));
  console.log();

  // Threshold checks
  let hasFailure = false;

  if (summary.stt_ms > THRESHOLDS.stt_ms) {
    console.log(`WARN  stt_ms: ${summary.stt_ms}ms (threshold: ${THRESHOLDS.stt_ms}ms)`);
  } else {
    console.log(`PASS  stt_ms: ${summary.stt_ms}ms (threshold: ${THRESHOLDS.stt_ms}ms)`);
  }

  if (summary.ai_first_token_ms > THRESHOLDS.ai_first_token_ms) {
    console.log(`WARN  ai_first_token_ms: ${summary.ai_first_token_ms}ms (threshold: ${THRESHOLDS.ai_first_token_ms}ms)`);
  } else {
    console.log(`PASS  ai_first_token_ms: ${summary.ai_first_token_ms}ms (threshold: ${THRESHOLDS.ai_first_token_ms}ms)`);
  }

  if (summary.total_ms > THRESHOLDS.total_ms) {
    console.log(`FAIL  total_ms: ${summary.total_ms}ms (threshold: ${THRESHOLDS.total_ms}ms)`);
    hasFailure = true;
  } else {
    console.log(`PASS  total_ms: ${summary.total_ms}ms (threshold: ${THRESHOLDS.total_ms}ms)`);
  }

  console.log();
  console.log(`Suite result: ${hasFailure ? 'FAIL' : 'PASS'}`);

  process.exit(hasFailure ? 1 : 0);
}

run().catch((err) => {
  console.error('Test failed:', err.message);
  process.exit(1);
});
