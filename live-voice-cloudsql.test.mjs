import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { Modality } from '@google/genai';
import WebSocket from 'ws';

import {
  ALLOWED_VOICE_NAMES,
  INPUT_SAMPLE_RATE,
  LIVE_VOICE_MODEL,
  MAX_LIVE_AUDIO_CHUNK_CHARS,
  OUTPUT_SAMPLE_RATE,
  SUPPORTED_LIVE_LANGUAGES,
  buildLiveVoiceSystemInstruction,
  float32ToPcm16Base64,
  getConfiguredDefaultVoice,
  getConfiguredLiveModelId,
  getLiveAudioSupportedLanguages,
  getLiveVoiceCopy,
  isLanguageSupportedForLiveAudio,
  parseLiveClientMessage,
  pcm16Base64ToFloat32,
  validateCartProposalPayload,
  validateLiveLanguage,
  validateMatchedMenuIds,
  validateVoiceName,
} from './live-voice-helpers.js';
import { RestaurantStore } from './backend-store.mjs';
import { createAiRateLimiter, createAppServer } from './server.mjs';
import { isSqlConfigured } from './src/db/index.ts';
import * as dbSchema from './src/db/schema.ts';
import { firebaseProjectId } from './src/lib/firebase-admin.ts';

async function withTempServer(options, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'pier25-voice-test-'));
  const store = await new RestaurantStore(join(dir, 'store.json')).init();
  const server = createAppServer({ store, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${address.port}`;

  try {
    await fn({ baseUrl, wsBaseUrl, store, server });
  } finally {
    await new Promise((resolveClose) => server.close(() => resolveClose()));
    await rm(dir, { recursive: true, force: true });
  }
}

function collectWsMessages(ws) {
  const messages = [];
  const waiters = [];
  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString('utf8'));
    messages.push(parsed);
    while (waiters.length > 0) {
      const check = waiters[0];
      if (check.predicate(parsed)) {
        waiters.shift();
        check.resolve(parsed);
      } else {
        break;
      }
    }
  });
  return {
    messages,
    waitFor(predicate, timeoutMs = 2000) {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolveWait, rejectWait) => {
        const timer = setTimeout(() => {
          rejectWait(new Error(`Timed out waiting for WebSocket frame. Received: ${JSON.stringify(messages)}`));
        }, timeoutMs);
        waiters.push({
          predicate,
          resolve(msg) {
            clearTimeout(timer);
            resolveWait(msg);
          },
        });
      });
    },
  };
}

test('live-voice-helpers validate voices, rates, languages, localized copy, and grounded instructions', () => {
  assert.equal(LIVE_VOICE_MODEL, 'gemini-3.8-live');
  assert.equal(INPUT_SAMPLE_RATE, 16000);
  assert.equal(OUTPUT_SAMPLE_RATE, 24000);
  assert.deepEqual(ALLOWED_VOICE_NAMES, ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);
  assert.deepEqual(SUPPORTED_LIVE_LANGUAGES, ['en', 'hi', 'gu']);
  assert.equal(validateVoiceName('Kore'), 'Kore');
  assert.equal(validateVoiceName('InvalidVoice'), 'Zephyr');

  assert.equal(validateLiveLanguage('hi'), 'hi');
  assert.equal(validateLiveLanguage('hi-IN'), 'hi');
  assert.equal(validateLiveLanguage('gu'), 'gu');
  assert.equal(validateLiveLanguage('gu-IN'), 'gu');
  assert.equal(validateLiveLanguage('fr'), 'en');

  assert.equal(getConfiguredLiveModelId({ GEMINI_LIVE_MODEL: 'gemini-3.8-live-extended-thinking' }), 'gemini-3.8-live-extended-thinking');
  assert.equal(getConfiguredDefaultVoice({ GEMINI_LIVE_VOICE: 'Kore' }), 'Kore');
  assert.deepEqual(getLiveAudioSupportedLanguages({ GEMINI_LIVE_AUDIO_LANGUAGES: 'en,hi' }), ['en', 'hi']);
  assert.equal(isLanguageSupportedForLiveAudio('gu', ['en', 'hi']), false);

  const guCopy = getLiveVoiceCopy('gu');
  assert.match(guCopy.welcome, /Pier 25માં તમારું સ્વાગત છે/);
  assert.match(guCopy.liveAudioUnavailableForLanguage, /ગુજરાતી/);
  assert.match(guCopy.privacyNotice, /ડિફૉલ્ટ રીતે ઑડિયો/);

  const hiCopy = getLiveVoiceCopy('hi');
  assert.match(hiCopy.welcome, /Pier 25 में आपका स्वागत है/);
  assert.match(hiCopy.unclearSpeech, /फिर से कह सकते हैं/);

  const instruction = buildLiveVoiceSystemInstruction({
    language: 'hi',
    user: { dietaryPreferences: 'Eggless & low sugar' },
    settings: { taxRate: 0.05, deliveryFee: 40, freeDeliveryThreshold: 499 },
    menuItems: [
      {
        id: 'c1',
        name: 'Butter Croissant',
        category: 'Bakery',
        subcategory: 'Viennoiserie',
        dietaryType: 'veg',
        price: 220,
        available: true,
        stockStatus: 'in_stock',
        isBestseller: true,
      },
      {
        id: 'c2',
        name: 'Sold Out Tart',
        category: 'Desserts',
        dietaryType: 'veg',
        price: 300,
        available: false,
        stockStatus: 'out_of_stock',
      },
    ],
  });

  assert.match(instruction, /Hindi \(हिन्दी\)/);
  assert.match(instruction, /Hinglish/);
  assert.match(instruction, /Butter Croissant/);
  assert.match(instruction, /INR 220/);
  assert.match(instruction, /Eggless & low sugar/);
  assert.match(instruction, /5% GST/);
  assert.match(instruction, /Not provided — ask our team/);
  assert.match(instruction, /Sold Out Tart.*Sold Out/);
});

test('live-voice-helpers validate menu IDs, cart proposals, and client WebSocket frames strictly', () => {
  const sampleMenu = [
    {
      id: 'd1',
      name: 'Pour Over Coffee',
      price: 240,
      available: true,
      stockStatus: 'in_stock',
      customisationOptions: [{ name: 'Roast', choices: ['Light', 'Medium'] }],
    },
    { id: 'd2', name: 'Sold Out Pastry', price: 180, available: false, stockStatus: 'out_of_stock' },
  ];

  assert.deepEqual(validateMatchedMenuIds(['d1', 'fake-id', 'd1', 'd2'], sampleMenu, 3), ['d1', 'd2']);
  const validProp = validateCartProposalPayload({ itemId: 'd1', quantity: 2 }, sampleMenu);
  assert.equal(validProp.valid, true);
  assert.equal(validProp.requiresCustomisationModal, true);
  assert.equal(validateCartProposalPayload({ itemId: 'd2', quantity: 1 }, sampleMenu).valid, false);
  assert.equal(validateCartProposalPayload({ itemId: 'unknown', quantity: 1 }, sampleMenu).valid, false);

  assert.deepEqual(parseLiveClientMessage(JSON.stringify({ type: 'audio', audio: 'AQID' })), {
    valid: true,
    type: 'audio',
    audio: 'AQID',
  });
  assert.deepEqual(parseLiveClientMessage(JSON.stringify({ audio: 'AQID' })), {
    valid: true,
    type: 'audio',
    audio: 'AQID',
  });
  assert.deepEqual(parseLiveClientMessage(JSON.stringify({ type: 'text', text: '  Suggest a coffee  ' })), {
    valid: true,
    type: 'text',
    text: 'Suggest a coffee',
  });
  assert.deepEqual(parseLiveClientMessage(JSON.stringify({ type: 'setLanguage', language: 'gu' })), {
    valid: true,
    type: 'setLanguage',
    language: 'gu',
  });
  assert.deepEqual(parseLiveClientMessage(JSON.stringify({ type: 'stop' })), {
    valid: true,
    type: 'stop',
  });

  assert.equal(parseLiveClientMessage('').valid, false);
  assert.equal(parseLiveClientMessage('{not-json').valid, false);
  assert.equal(parseLiveClientMessage(JSON.stringify({ type: 'text', text: '   ' })).valid, false);
  assert.equal(parseLiveClientMessage(JSON.stringify({ type: 'unknown' })).valid, false);
  assert.equal(
    parseLiveClientMessage(JSON.stringify({ type: 'audio', audio: 'A'.repeat(MAX_LIVE_AUDIO_CHUNK_CHARS + 1) })).valid,
    false
  );
});

test('float32ToPcm16Base64 and pcm16Base64ToFloat32 round-trip PCM audio accurately', () => {
  const input = new Float32Array([-1.0, -0.5, 0, 0.5, 1.0, 1.4]);
  const b64 = float32ToPcm16Base64(input);
  assert.ok(b64.length > 0);
  const decoded = pcm16Base64ToFloat32(b64);
  assert.equal(decoded.length, input.length);
  assert.ok(Math.abs(decoded[0] - -1) < 0.001);
  assert.ok(Math.abs(decoded[1] - -0.5) < 0.001);
  assert.equal(decoded[2], 0);
  assert.ok(Math.abs(decoded[3] - 0.5) < 0.001);
  assert.ok(Math.abs(decoded[4] - 1.0) < 0.001);
  assert.ok(Math.abs(decoded[5] - 1.0) < 0.001);
});

test('health endpoint exposes live voice config and /ws/live-voice handles missing API key & Gujarati live-audio unavailability honestly', async () => {
  await withTempServer(
    {
      aiConfigured: false,
      env: {
        GEMINI_LIVE_MODEL: 'gemini-3.8-live',
        GEMINI_LIVE_VOICE: 'Kore',
        GEMINI_LIVE_AUDIO_LANGUAGES: 'en,hi',
      },
    },
    async ({ baseUrl, wsBaseUrl }) => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.liveVoiceModel, 'gemini-3.8-live');
      assert.equal(body.liveVoiceDefaultVoice, 'Kore');
      assert.deepEqual(body.liveVoiceAudioLanguages, ['en', 'hi']);
      assert.equal(body.aiConfigured, false);

      // Gujarati unavailable for live audio -> explains in Gujarati without switching to English
      const wsGu = new WebSocket(`${wsBaseUrl}/ws/live-voice?lang=gu`);
      const guTracker = collectWsMessages(wsGu);
      const guErr = await guTracker.waitFor((m) => m.type === 'error');
      assert.equal(guErr.code, 'LANGUAGE_AUDIO_UNAVAILABLE');
      assert.equal(guErr.language, 'gu');
      assert.match(guErr.error, /ગુજરાતી/);
      await once(wsGu, 'close');

      // Missing API key
      const wsEn = new WebSocket(`${wsBaseUrl}/ws/live-voice?voice=Kore&lang=en`);
      const tracker = collectWsMessages(wsEn);
      const errFrame = await tracker.waitFor((m) => m.type === 'error');
      assert.equal(errFrame.code, 'AI_UNAVAILABLE');
      assert.match(errFrame.error, /GEMINI_API_KEY/i);
      await once(wsEn, 'close');

      // Concierge HTTP text endpoint returns localized service unavailable
      const chatRes = await fetch(`${baseUrl}/api/ai/concierge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'જમવાનું બતાવો', language: 'gu' }),
      });
      assert.equal(chatRes.status, 503);
      const chatBody = await chatRes.json();
      assert.equal(chatBody.code, 'AI_UNAVAILABLE');
      assert.match(chatBody.error, /ગુજરાતી|વૉઇસ સેવા/);
    }
  );
});

test('/ws/live-voice bridges multilingual audio, tool calls (compare & cart proposal), unclear speech, interruption, and rate limits', async () => {
  const connectCalls = [];
  const realtimeInputs = [];
  const toolResponses = [];
  let sessionClosed = false;
  let liveCallbacks = null;

  const mockAiClient = {
    live: {
      async connect(params) {
        connectCalls.push(params);
        liveCallbacks = params.callbacks;
        setTimeout(() => liveCallbacks?.onopen?.(), 5);
        return {
          sendToolResponse(payload) {
            toolResponses.push(payload);
          },
          sendClientContent(payload) {
            realtimeInputs.push({ clientContent: payload });
            const text = payload?.turns?.[0]?.parts?.[0]?.text || '';
            if (text.includes('Compare')) {
              liveCallbacks?.onmessage?.({
                toolCall: {
                  functionCalls: [
                    { id: 'fc-1', name: 'compare_dishes', args: { dishIds: ['coffee-1', 'bakery-1', 'bad-id'] } },
                  ],
                },
              });
            } else if (text.includes('Add')) {
              liveCallbacks?.onmessage?.({
                toolCall: {
                  functionCalls: [
                    { id: 'fc-2', name: 'propose_cart_action', args: { itemId: 'coffee-1', quantity: 2 } },
                  ],
                },
              });
            } else if (text) {
              liveCallbacks?.onmessage?.({
                serverContent: {
                  outputTranscription: { text: 'आप हमारी Espresso या Butter Croissant आज़मा सकते हैं।' },
                  modelTurn: {
                    parts: [{ inlineData: { data: float32ToPcm16Base64(new Float32Array([0.25, -0.25])), mimeType: 'audio/pcm;rate=24000' } }],
                  },
                },
              });
              liveCallbacks?.onmessage?.({
                serverContent: { turnComplete: true },
              });
            }
          },
          sendRealtimeInput(chunk) {
            realtimeInputs.push(chunk);
            if (chunk.audio) {
              if (realtimeInputs.length === 1) {
                liveCallbacks?.onmessage?.({
                  serverContent: {
                    inputTranscription: { text: 'मुझे ₹300 के अंदर कुछ हल्का खाना बताइए।' },
                    interrupted: true,
                    turnComplete: true,
                  },
                });
              } else {
                // Silent / unclear audio turn with no transcript or reply
                liveCallbacks?.onmessage?.({
                  serverContent: { turnComplete: true },
                });
              }
            }
          },
          close() {
            sessionClosed = true;
          },
        };
      },
    },
  };

  const limiter = createAiRateLimiter({ windowMs: 60_000, limits: { live_voice: 1 } });

  await withTempServer(
    {
      aiConfigured: true,
      aiClient: mockAiClient,
      rateLimiter: limiter,
      env: {},
    },
    async ({ wsBaseUrl, store }) => {
      const validIds = store.data.menuItems.slice(0, 2).map((m) => m.id);
      assert.equal(validIds.length, 2);
      // Rename test tool mock target dynamically or test with known seed IDs from store
      const ws = new WebSocket(`${wsBaseUrl}/ws/live-voice?voice=Kore&lang=hi`);
      const tracker = collectWsMessages(ws);

      const ready = await tracker.waitFor((m) => m.type === 'ready');
      assert.equal(ready.model, 'gemini-3.8-live');
      assert.equal(ready.voiceName, 'Kore');
      assert.equal(ready.language, 'hi');

      assert.equal(connectCalls.length, 1);
      assert.equal(connectCalls[0].model, 'gemini-3.8-live');
      assert.deepEqual(connectCalls[0].config.responseModalities, [Modality.AUDIO]);
      assert.equal(connectCalls[0].config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
      assert.match(connectCalls[0].config.systemInstruction, /Hindi \(हिन्दी\)/);
      assert.equal(connectCalls[0].config.tools[0].functionDeclarations.length, 3);

      // Send malformed frame -> receives BAD_FRAME without closing session
      ws.send('{invalid-json');
      const badFrame = await tracker.waitFor((m) => m.type === 'error' && m.code === 'BAD_FRAME');
      assert.ok(badFrame.error);

      // Send 16kHz PCM audio chunk -> triggers inputTranscript & interrupted relay
      const sampleAudioB64 = float32ToPcm16Base64(new Float32Array([0.1, -0.1, 0.2]));
      ws.send(JSON.stringify({ type: 'audio', audio: sampleAudioB64 }));
      const inTx = await tracker.waitFor((m) => m.type === 'inputTranscript');
      assert.match(inTx.text, /₹300/);
      await tracker.waitFor((m) => m.type === 'interrupted');

      // Second audio chunk ends with empty turn -> triggers unclearTurn prompt in Hindi
      ws.send(JSON.stringify({ type: 'audio', audio: sampleAudioB64 }));
      const unclear = await tracker.waitFor((m) => m.type === 'unclearTurn');
      assert.match(unclear.message, /फिर से कह सकते हैं/);

      // Send text turn -> triggers outputTranscript, 24kHz audio chunk, and turnComplete
      ws.send(JSON.stringify({ type: 'text', text: 'Recommend a signature brew' }));
      const outTx = await tracker.waitFor((m) => m.type === 'outputTranscript');
      assert.match(outTx.text, /Butter Croissant/);
      const outAudio = await tracker.waitFor((m) => m.type === 'audio');
      assert.equal(outAudio.mimeType, 'audio/pcm;rate=24000');
      const done = await tracker.waitFor((m) => m.type === 'turnComplete' && m.turnCount === 3);
      assert.equal(done.turnCount, 3);

      // Second concurrent connection immediately hits rate limiter
      const ws2 = new WebSocket(`${wsBaseUrl}/ws/live-voice?voice=Zephyr&lang=en`);
      const tracker2 = collectWsMessages(ws2);
      const rateErr = await tracker2.waitFor((m) => m.type === 'error');
      assert.equal(rateErr.code, 'RATE_LIMITED');
      await once(ws2, 'close');

      // Graceful stop closes Gemini live session
      ws.send(JSON.stringify({ type: 'stop' }));
      await once(ws, 'close');
      assert.equal(sessionClosed, true);
    }
  );
});

test('/ws/live-voice tools emit validated openCompare and proposeCart uiActions & POST /api/ai/concierge validates EN/HI/GU fallback', async () => {
  let activeStore = null;
  const toolClient = {
    live: {
      async connect(params) {
        setTimeout(() => params.callbacks?.onopen?.(), 5);
        return {
          sendToolResponse() {},
          sendClientContent(payload) {
            const text = payload?.turns?.[0]?.parts?.[0]?.text || '';
            const ids = (activeStore?.data?.menuItems || []).slice(0, 2).map((m) => m.id);
            if (text.includes('compare')) {
              params.callbacks?.onmessage?.({
                toolCall: {
                  functionCalls: [
                    { id: 'c-1', name: 'compare_dishes', args: { dishIds: [...ids, 'nonexistent-id'] } },
                  ],
                },
              });
            } else if (text.includes('propose')) {
              params.callbacks?.onmessage?.({
                toolCall: {
                  functionCalls: [
                    { id: 'p-1', name: 'propose_cart_action', args: { itemId: ids[0], quantity: 2 } },
                  ],
                },
              });
            }
          },
          sendRealtimeInput() {},
          close() {},
        };
      },
    },
  };

  await withTempServer(
    {
      aiConfigured: true,
      aiClient: toolClient,
      aiService: {
        async chatWithConcierge({ message, menuItems, language }) {
          const validIds = menuItems.slice(0, 2).map((m) => m.id);
          return {
            language,
            reply: language === 'gu' ? 'અહીં બે સરખામણી માટે વાનગીઓ છે.' : `Reply in ${language} for ${message}`,
            recommendedIds: [validIds[0]],
            compareIds: validIds,
            proposedCartAction: {
              valid: true,
              itemId: validIds[0],
              name: menuItems[0].name,
              effectivePrice: menuItems[0].price,
              quantity: 1,
            },
          };
        },
      },
      env: {},
    },
    async ({ baseUrl, wsBaseUrl, store }) => {
      activeStore = store;
      const initialOrdersCount = store.data.orders.length;
      const expectedIds = store.data.menuItems.slice(0, 2).map((m) => m.id);
      const ws = new WebSocket(`${wsBaseUrl}/ws/live-voice?lang=gu`);
      const tracker = collectWsMessages(ws);
      await tracker.waitFor((m) => m.type === 'ready');

      ws.send(JSON.stringify({ type: 'text', text: 'please compare' }));
      const cmpFrame = await tracker.waitFor((m) => m.type === 'uiAction' && m.action === 'openCompare');
      assert.deepEqual(cmpFrame.itemIds, expectedIds);

      ws.send(JSON.stringify({ type: 'text', text: 'please propose' }));
      const propFrame = await tracker.waitFor((m) => m.type === 'uiAction' && m.action === 'proposeCart');
      assert.equal(propFrame.proposal.itemId, expectedIds[0]);
      assert.equal(propFrame.proposal.quantity, 2);

      // Verify zero orders created automatically by voice proposal
      assert.equal(store.data.orders.length, initialOrdersCount);

      ws.send(JSON.stringify({ type: 'stop' }));
      await once(ws, 'close');

      // Verify multilingual /api/ai/concierge HTTP text fallback
      const guRes = await fetch(`${baseUrl}/api/ai/concierge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'બે વાનગીની સરખામણી કરો', language: 'gu' }),
      });
      assert.equal(guRes.status, 200);
      const guData = await guRes.json();
      assert.equal(guData.language, 'gu');
      assert.deepEqual(guData.compareIds, expectedIds);
      assert.equal(guData.proposedCartAction.itemId, expectedIds[0]);
    }
  );
});

test('Cloud SQL schema tables, configuration guard, and Firebase Admin project match balmy-figure-h40px', () => {
  assert.equal(firebaseProjectId, 'balmy-figure-h40px');
  assert.equal(isSqlConfigured({}), false);
  assert.equal(isSqlConfigured({ SQL_HOST: '127.0.0.1', SQL_USER: 'app', SQL_DB_NAME: 'app' }), true);

  for (const key of [
    'users',
    'menuItems',
    'orders',
    'reservations',
    'reviews',
    'reviewTopicAnalyses',
    'reviewTopicCorrections',
    'inventoryItems',
    'enquiries',
    'voiceSessions',
  ]) {
    assert.ok(dbSchema[key], `Expected Drizzle table export: ${key}`);
  }
});
