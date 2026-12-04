import { randomBytes } from 'node:crypto';
import { GoogleGenAI, Modality, Type } from '@google/genai';
import { WebSocketServer } from 'ws';
import { isAiConfigured } from './ai-service.mjs';
import { verifySessionToken } from './backend-store.mjs';
import { getEffectiveItemPrice } from './cart-checkout.js';
import {
  COMPARE_MIN_ITEMS,
  buildFactualDishComparison,
  getVerifiedAllergenInfo,
  getVerifiedServingGuidance,
  getVerifiedSpiceLevel,
} from './dish-compare.js';
import {
  MAX_SESSION_DURATION_MS,
  MAX_SESSION_IDLE_MS,
  MAX_SESSION_TURNS,
  buildLiveVoiceSystemInstruction,
  getConfiguredDefaultVoice,
  getConfiguredLiveModelId,
  getLiveAudioSupportedLanguages,
  getLiveVoiceCopy,
  isLanguageSupportedForLiveAudio,
  parseLiveClientMessage,
  validateCartProposalPayload,
  validateLiveLanguage,
  validateMatchedMenuIds,
  validateVoiceName,
} from './live-voice-helpers.js';
import { createVoiceSessionSql, updateVoiceSessionSql } from './src/db/repository.ts';

const MAX_WS_PAYLOAD_BYTES = 512 * 1024;

function parseCookieHeader(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function sendWsJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function createLiveAiClient(overrideClient = null, env = process.env, apiVersionOverride = '') {
  if (overrideClient) return overrideClient;
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('Live Voice is currently unavailable because GEMINI_API_KEY is not configured.');
    err.statusCode = 503;
    err.code = 'AI_UNAVAILABLE';
    throw err;
  }
  const apiVersion = String(apiVersionOverride || env.GEMINI_LIVE_API_VERSION || 'v1beta').trim();
  return new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      apiVersion,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildLiveTools() {
  return [
    {
      functionDeclarations: [
        {
          name: 'search_menu_dishes',
          description:
            'Search live Pier 25 menu items by craving, category, dietary preference, or max price in INR and display verified menu cards to the guest.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: 'Optional keywords or dish name' },
              dishIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Exact menu IDs from CURRENT LIVE MENU',
              },
              dietaryType: {
                type: Type.STRING,
                enum: ['veg', 'non-veg', 'any'],
              },
              maxPriceINR: { type: Type.NUMBER },
            },
          },
        },
        {
          name: 'compare_dishes',
          description:
            'Compare 2 or 3 dishes side by side from the live Pier 25 menu and open Help Me Choose for the guest.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              dishIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 or 3 exact dish IDs from CURRENT LIVE MENU',
              },
            },
            required: ['dishIds'],
          },
        },
        {
          name: 'propose_cart_action',
          description:
            'Propose adding a specific available menu dish to the guest cart. Displays an explicit confirmation card—never modifies cart automatically.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              itemId: { type: Type.STRING },
              quantity: { type: Type.INTEGER },
            },
            required: ['itemId'],
          },
        },
      ],
    },
  ];
}

function executeLiveToolCall(call, { store, clientWs }) {
  const menuItems = Array.isArray(store?.data?.menuItems) ? store.data.menuItems : [];
  const settings = store?.data?.settings || {};
  const args = call?.args && typeof call.args === 'object' ? call.args : {};

  if (call?.name === 'search_menu_dishes') {
    let matchedIds = validateMatchedMenuIds(args.dishIds || [], menuItems, 3);
    if (matchedIds.length === 0) {
      const q = String(args.query || '').trim().toLowerCase();
      const diet = String(args.dietaryType || 'any').toLowerCase();
      const maxPrice = Number(args.maxPriceINR);
      const candidates = menuItems.filter((item) => {
        if (!item) return false;
        if (diet === 'veg' && item.dietaryType === 'non-veg') return false;
        if (diet === 'non-veg' && item.dietaryType !== 'non-veg') return false;
        const eff = getEffectiveItemPrice(item);
        if (Number.isFinite(maxPrice) && maxPrice > 0 && (eff === null || eff > maxPrice)) {
          return false;
        }
        if (!q) return item.available !== false && item.stockStatus !== 'out_of_stock';
        const haystack = [
          item.name,
          item.category,
          item.subcategory,
          item.description,
          ...(Array.isArray(item.ingredients) ? item.ingredients : []),
          ...(Array.isArray(item.dietaryTags) ? item.dietaryTags : []),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
      matchedIds = candidates.slice(0, 3).map((m) => m.id);
    }

    const items = matchedIds
      .map((id) => menuItems.find((m) => m.id === id))
      .filter(Boolean)
      .map((item) => ({
        id: item.id,
        name: item.name,
        effectivePriceINR: getEffectiveItemPrice(item),
        available: item.available !== false && item.stockStatus !== 'out_of_stock',
        dietaryType: item.dietaryType === 'non-veg' ? 'Non-Veg' : 'Veg',
        spiceLevel: getVerifiedSpiceLevel(item).value,
        servingGuidance: getVerifiedServingGuidance(item).value,
        allergenInfo: getVerifiedAllergenInfo(item).value,
      }));

    if (matchedIds.length > 0) {
      sendWsJson(clientWs, {
        type: 'uiAction',
        action: 'matchedDishes',
        itemIds: matchedIds,
      });
    }
    return { items };
  }

  if (call?.name === 'compare_dishes') {
    const validIds = validateMatchedMenuIds(args.dishIds || [], menuItems, 3);
    if (validIds.length < COMPARE_MIN_ITEMS) {
      return {
        error: 'At least 2 valid menu dish IDs are required to open a side-by-side comparison.',
      };
    }
    const comparison = buildFactualDishComparison(menuItems, validIds, { settings });
    sendWsJson(clientWs, {
      type: 'uiAction',
      action: 'openCompare',
      itemIds: validIds,
    });
    return {
      openedHelpMeChoose: true,
      dishes: comparison.dishes,
      checkoutRules: comparison.checkoutRules,
    };
  }

  if (call?.name === 'propose_cart_action') {
    const proposal = validateCartProposalPayload(
      {
        itemId: args.itemId,
        quantity: args.quantity || 1,
        selectedCustomisations: args.selectedCustomisations,
      },
      menuItems
    );
    if (!proposal.valid) {
      return { status: 'unavailable', reason: proposal.reason };
    }
    sendWsJson(clientWs, {
      type: 'uiAction',
      action: 'proposeCart',
      proposal,
    });
    return {
      status: 'confirmation_required',
      message: 'Displayed confirmation prompt on screen for the guest to confirm.',
      proposal,
    };
  }

  return { error: `Unknown tool: ${String(call?.name || 'unknown')}` };
}

export function attachLiveVoiceWebSocketServer({
  httpServer,
  getStore,
  aiClient = null,
  rateLimiter = null,
  env = process.env,
  aiConfigured = undefined,
} = {}) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  httpServer.on('upgrade', (request, socket, head) => {
    let pathname = '/';
    try {
      pathname = decodeURIComponent((request.url || '/').split('?')[0]);
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== '/ws/live-voice') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', async (clientWs, request) => {
    const reqUrl = new URL(request.url || '/ws/live-voice', 'http://localhost');
    const configuredModel = getConfiguredLiveModelId(env);
    const defaultVoice = getConfiguredDefaultVoice(env);
    const requestedVoice = validateVoiceName(reqUrl.searchParams.get('voice') || defaultVoice);
    let currentLang = validateLiveLanguage(reqUrl.searchParams.get('lang') || 'en');
    const supportedAudioLanguages = getLiveAudioSupportedLanguages(env);
    const copy = getLiveVoiceCopy(currentLang);
    const store = await getStore();

    // Authenticate optional user via session token query param or HttpOnly session cookie
    let user = null;
    try {
      const cookies = parseCookieHeader(request.headers.cookie);
      const token = String(reqUrl.searchParams.get('token') || cookies.krazzy_session || '').trim();
      if (token && store) {
        const payload = verifySessionToken(token, store.getSessionSecret());
        if (payload?.uid) {
          const found = store.findUserById(payload.uid);
          if (found) user = store.sanitizeUser(found);
        }
      }
    } catch {
      user = null;
    }

    const clientKey = user?.uid
      ? `user:${user.uid}`
      : `ip:${String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'local').split(',')[0].trim()}`;

    if (rateLimiter) {
      const rateCheck = rateLimiter.consume(clientKey, 'live_voice');
      if (!rateCheck.allowed) {
        sendWsJson(clientWs, {
          type: 'error',
          code: 'RATE_LIMITED',
          error: `Too many voice sessions started. Please wait ${rateCheck.retryAfterSeconds}s and try again.`,
        });
        clientWs.close(1008, 'Rate limit exceeded');
        return;
      }
    }

    if (!isLanguageSupportedForLiveAudio(currentLang, supportedAudioLanguages)) {
      sendWsJson(clientWs, {
        type: 'error',
        code: 'LANGUAGE_AUDIO_UNAVAILABLE',
        language: currentLang,
        error: copy.liveAudioUnavailableForLanguage,
      });
      clientWs.close(1008, 'Language live audio unavailable');
      return;
    }

    const aiReady =
      aiConfigured !== undefined
        ? Boolean(aiConfigured)
        : env !== process.env
          ? isAiConfigured(env)
          : Boolean(aiClient) || isAiConfigured(env);

    if (!aiReady) {
      sendWsJson(clientWs, {
        type: 'error',
        code: 'AI_UNAVAILABLE',
        error: 'Real-time Gemini Live Voice is unavailable because GEMINI_API_KEY is not configured on this server.',
      });
      clientWs.close(1011, 'AI not configured');
      return;
    }

    const voiceSessionId = `VS-${Date.now()}-${randomBytes(3).toString('hex')}`;
    let turnCount = 0;
    let closed = false;
    let liveSession = null;
    let idleTimer = null;
    let durationTimer = null;
    let sawAudioInputThisTurn = false;
    let sawInputTxThisTurn = false;
    let sawModelOutputThisTurn = false;

    const resetTurnTracking = () => {
      sawAudioInputThisTurn = false;
      sawInputTxThisTurn = false;
      sawModelOutputThisTurn = false;
    };

    const closeAll = async (status = 'closed') => {
      if (closed) return;
      closed = true;
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (durationTimer) {
        clearTimeout(durationTimer);
        durationTimer = null;
      }
      try {
        liveSession?.close?.();
      } catch {
        // Ignore live session close error
      }
      // Privacy invariant: persist metadata counts/status ONLY, never audio or conversation transcripts
      try {
        await updateVoiceSessionSql(voiceSessionId, {
          status,
          turnCount,
          endedAt: new Date(),
        });
      } catch {
        // Non-blocking SQL session metadata
      }
      if (clientWs.readyState === 1 || clientWs.readyState === 0) {
        try {
          clientWs.close();
        } catch {
          // Ignore ws close error
        }
      }
    };

    const bumpIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        sendWsJson(clientWs, {
          type: 'error',
          code: 'IDLE_TIMEOUT',
          error: getLiveVoiceCopy(currentLang).disconnectedStatus,
        });
        closeAll('idle_timeout');
      }, MAX_SESSION_IDLE_MS);
    };

    durationTimer = setTimeout(() => {
      sendWsJson(clientWs, {
        type: 'error',
        code: 'SESSION_LIMIT_REACHED',
        error: getLiveVoiceCopy(currentLang).disconnectedStatus,
      });
      closeAll('duration_limit');
    }, MAX_SESSION_DURATION_MS);

    bumpIdleTimer();

    let readySent = false;
    const emitReady = () => {
      if (readySent || closed) return;
      readySent = true;
      sendWsJson(clientWs, {
        type: 'ready',
        sessionId: voiceSessionId,
        model: configuredModel,
        voiceName: requestedVoice,
        language: currentLang,
        supportedAudioLanguages,
      });
    };

    let liveSetupCompleted = false;

    try {
      await createVoiceSessionSql({
        id: voiceSessionId,
        userUid: user?.uid || 'guest',
        model: configuredModel,
        voiceName: requestedVoice,
      }).catch(() => {});

      const ai = createLiveAiClient(aiClient, env);
      const systemInstruction = buildLiveVoiceSystemInstruction({
        menuItems: store?.data?.menuItems || [],
        user,
        language: currentLang,
        settings: store?.data?.settings || {},
      });

      const sessionPromise = ai.live.connect({
        model: configuredModel,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: requestedVoice,
              },
            },
          },
          tools: buildLiveTools(),
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        },
        callbacks: {
          onmessage: (message) => {
            if (closed) return;

            const toolCalls = message?.toolCall?.functionCalls;
            if (Array.isArray(toolCalls) && toolCalls.length > 0 && liveSession?.sendToolResponse) {
              sawModelOutputThisTurn = true;
              const functionResponses = toolCalls.map((call) => ({
                id: call.id,
                name: call.name,
                response: executeLiveToolCall(call, { store, clientWs }),
              }));
              try {
                liveSession.sendToolResponse({ functionResponses });
              } catch {
                // Ignore tool response error if socket closing
              }
            }

            const content = message?.serverContent;
            if (!content) return;

            if (content.inputTranscription?.text) {
              sawInputTxThisTurn = true;
              sendWsJson(clientWs, {
                type: 'inputTranscript',
                text: String(content.inputTranscription.text),
              });
            }

            if (content.outputTranscription?.text) {
              sawModelOutputThisTurn = true;
              sendWsJson(clientWs, {
                type: 'outputTranscript',
                text: String(content.outputTranscription.text),
              });
            }

            for (const part of content.modelTurn?.parts ?? []) {
              if (part?.inlineData?.data) {
                sawModelOutputThisTurn = true;
                sendWsJson(clientWs, {
                  type: 'audio',
                  audio: part.inlineData.data,
                  mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                });
              }
            }

            if (content.interrupted) {
              sendWsJson(clientWs, {
                type: 'interrupted',
                interrupted: true,
              });
            }

            if (content.turnComplete) {
              if (sawAudioInputThisTurn && !sawInputTxThisTurn && !sawModelOutputThisTurn) {
                sendWsJson(clientWs, {
                  type: 'unclearTurn',
                  message: getLiveVoiceCopy(currentLang).unclearSpeech,
                });
              }
              resetTurnTracking();
              turnCount += 1;
              sendWsJson(clientWs, {
                type: 'turnComplete',
                turnCount,
              });
              updateVoiceSessionSql(voiceSessionId, {
                turnCount,
              }).catch(() => {});

              if (turnCount >= MAX_SESSION_TURNS) {
                sendWsJson(clientWs, {
                  type: 'error',
                  code: 'SESSION_LIMIT_REACHED',
                  error: getLiveVoiceCopy(currentLang).stoppedStatus,
                });
                closeAll('turn_limit');
              }
            }
          },
          onerror: (err) => {
            sendWsJson(clientWs, {
              type: 'error',
              code: 'LIVE_SESSION_ERROR',
              error: err?.message || getLiveVoiceCopy(currentLang).serviceUnavailable,
            });
          },
          onclose: () => {
            if (!liveSetupCompleted) {
              return;
            }
            closeAll('ended');
          },
        },
      });

      liveSession = await sessionPromise;
      liveSetupCompleted = true;
      if (closed) {
        liveSession?.close?.();
        return;
      }

      emitReady();

      clientWs.on('message', async (rawData) => {
        if (closed) return;
        bumpIdleTimer();
        const parsed = parseLiveClientMessage(rawData.toString('utf8'));
        if (!parsed.valid) {
          sendWsJson(clientWs, { type: 'error', code: 'BAD_FRAME', error: parsed.error });
          return;
        }
        if (parsed.type === 'stop') {
          await closeAll('ended_by_user');
          return;
        }
        if (parsed.type === 'setLanguage') {
          currentLang = parsed.language;
          if (!isLanguageSupportedForLiveAudio(currentLang, supportedAudioLanguages)) {
            sendWsJson(clientWs, {
              type: 'error',
              code: 'LANGUAGE_AUDIO_UNAVAILABLE',
              language: currentLang,
              error: getLiveVoiceCopy(currentLang).liveAudioUnavailableForLanguage,
            });
            await closeAll('language_audio_unavailable');
            return;
          }
          sendWsJson(clientWs, {
            type: 'languageChanged',
            language: currentLang,
          });
          return;
        }
        try {
          const activeSession = await sessionPromise;
          if (parsed.type === 'audio') {
            sawAudioInputThisTurn = true;
            activeSession.sendRealtimeInput({
              audio: {
                data: parsed.audio,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } else if (parsed.type === 'text') {
            resetTurnTracking();
            if (typeof activeSession.sendClientContent === 'function') {
              activeSession.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: parsed.text }],
                  },
                ],
                turnComplete: true,
              });
            } else {
              activeSession.sendRealtimeInput({
                text: parsed.text,
              });
            }
          }
        } catch (err) {
          sendWsJson(clientWs, {
            type: 'error',
            code: 'LIVE_INPUT_ERROR',
            error: err?.message || getLiveVoiceCopy(currentLang).serviceUnavailable,
          });
        }
      });

      clientWs.on('close', () => {
        closeAll('client_closed');
      });

      clientWs.on('error', () => {
        closeAll('client_error');
      });
    } catch (err) {
      sendWsJson(clientWs, {
        type: 'error',
        code: err?.code || 'LIVE_CONNECT_FAILED',
        error: err?.message || getLiveVoiceCopy(currentLang).serviceUnavailable,
      });
      await closeAll('failed');
    }
  });

  httpServer.on('close', () => {
    try {
      wss.close();
    } catch {
      // Ignore close errors
    }
  });

  return wss;
}
