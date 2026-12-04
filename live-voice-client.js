import { formatINR, getEffectiveItemPrice } from './cart-checkout.js';
import {
  INPUT_SAMPLE_RATE,
  OUTPUT_SAMPLE_RATE,
  float32ToPcm16Base64,
  getLiveVoiceCopy,
  isLanguageSupportedForLiveAudio,
  pcm16Base64ToFloat32,
  validateLiveLanguage,
  validateVoiceName,
} from './live-voice-helpers.js';

const VOICE_LANG_STORAGE_KEY = 'pier25_voice_lang';
const MAX_RECONNECT_ATTEMPTS = 2;

const STATE_ICONS = Object.freeze({
  idle: 'fa-solid fa-circle-dot',
  connecting: 'fa-solid fa-spinner fa-spin',
  listening: 'fa-solid fa-microphone',
  responding: 'fa-solid fa-volume-high',
  muted: 'fa-solid fa-microphone-slash',
  reconnecting: 'fa-solid fa-rotate fa-spin',
  disconnected: 'fa-solid fa-plug-circle-xmark',
  unavailable: 'fa-solid fa-triangle-exclamation',
});

function readStoredVoiceLanguage() {
  try {
    return validateLiveLanguage(window.localStorage?.getItem(VOICE_LANG_STORAGE_KEY) || 'en');
  } catch {
    return 'en';
  }
}

function writeStoredVoiceLanguage(lang) {
  try {
    window.localStorage?.setItem(VOICE_LANG_STORAGE_KEY, validateLiveLanguage(lang));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function createLiveVoiceController({
  apiFetch,
  getMenuItems,
  getSessionToken,
  onOpenDish,
  onAddToCart,
  onCompareDishes,
} = {}) {
  const cardEl = document.querySelector('#live-voice-card');
  const langLabelEl = document.querySelector('#live-voice-lang-label');
  const langBtns = document.querySelectorAll('[data-voice-lang]');
  const eyebrowEl = document.querySelector('#live-voice-eyebrow');
  const titleEl = document.querySelector('#live-voice-title');
  const voiceLabelEl = document.querySelector('#live-voice-voice-label');
  const welcomeCopyEl = document.querySelector('#live-voice-welcome-copy');
  const privacyNoteEl = document.querySelector('#live-voice-privacy-note span');
  const voiceSelect = document.querySelector('#live-voice-select');
  const startBtn = document.querySelector('#live-voice-start-btn');
  const muteBtn = document.querySelector('#live-voice-mute-btn');
  const stopBtn = document.querySelector('#live-voice-stop-btn');
  const stateBadgeEl = document.querySelector('#live-voice-state-badge');
  const stateLabelEl = document.querySelector('#live-voice-state-label');
  const statusEl = document.querySelector('#live-voice-status');
  const visualizerEl = document.querySelector('#live-voice-visualizer');
  const quickPromptsEl = document.querySelector('#live-voice-quick-prompts');
  const actionsHostEl = document.querySelector('#live-voice-actions-host');
  const srAnnounceEl = document.querySelector('#live-voice-sr-announce');
  const transcriptEl = document.querySelector('#live-voice-transcript');
  const textForm = document.querySelector('#live-voice-text-form');
  const textInput = document.querySelector('#live-voice-text-input');
  const textSendBtn = document.querySelector('#live-voice-text-send');

  let currentLang = readStoredVoiceLanguage();
  let currentState = 'idle';
  let serverCapabilities = {
    checked: false,
    aiConfigured: true,
    liveVoiceModel: 'gemini-3.8-live',
    defaultVoice: 'Zephyr',
    audioLanguages: ['en', 'hi', 'gu'],
  };

  let ws = null;
  let mediaStream = null;
  let inputAudioCtx = null;
  let outputAudioCtx = null;
  let micSource = null;
  let processor = null;
  let isActive = false;
  let isReady = false;
  let isMuted = false;
  let hasMicrophone = false;
  let isSendingText = false;
  let userStopped = false;
  let fatalWsError = false;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let nextStartTime = 0;
  const activeSources = new Set();

  let currentUserBubble = null;
  let currentModelBubble = null;
  const textHistory = [];

  function copy() {
    return getLiveVoiceCopy(currentLang);
  }

  function announceSr(text = '') {
    if (!srAnnounceEl || !text) return;
    srAnnounceEl.textContent = '';
    window.setTimeout(() => {
      if (srAnnounceEl) srAnnounceEl.textContent = text;
    }, 30);
  }

  function setVisualLevel(mode = 'idle', level = 0) {
    if (!visualizerEl) return;
    visualizerEl.setAttribute('data-voice-state', mode);
    const clamped = Math.max(0, Math.min(1, Number(level) || 0));
    visualizerEl.style.setProperty('--voice-level', clamped.toFixed(2));
  }

  function setState(stateKey = 'idle', detailText = '', tone = 'info') {
    currentState = stateKey;
    const c = copy();
    const label = c.states?.[stateKey] || c.states.idle;
    const iconClass = STATE_ICONS[stateKey] || STATE_ICONS.idle;

    if (stateBadgeEl) {
      stateBadgeEl.className = `live-voice-state-badge is-${stateKey}`;
      stateBadgeEl.setAttribute('data-voice-state', stateKey);
      const iconEl = stateBadgeEl.querySelector('i');
      if (iconEl) iconEl.className = iconClass;
    }
    if (stateLabelEl) {
      stateLabelEl.textContent = label;
    }
    const visualMode =
      stateKey === 'responding'
        ? 'speaking'
        : stateKey === 'listening'
          ? 'listening'
          : stateKey === 'muted'
            ? 'muted'
            : stateKey === 'connecting' || stateKey === 'reconnecting'
              ? 'connecting'
              : 'idle';
    setVisualLevel(visualMode, visualMode === 'listening' ? 0.2 : visualMode === 'speaking' ? 0.8 : 0);

    if (statusEl && detailText) {
      statusEl.textContent = detailText;
      statusEl.className = `form-status ${tone}`;
    }
  }

  function updateControls() {
    const c = copy();
    if (startBtn) {
      startBtn.disabled = isActive;
      startBtn.hidden = isActive;
      const span = startBtn.querySelector('span');
      if (span) span.textContent = c.startBtn;
    }
    if (muteBtn) {
      muteBtn.hidden = !isActive || !hasMicrophone;
      muteBtn.disabled = !isActive || !hasMicrophone;
      muteBtn.setAttribute('aria-pressed', String(isMuted));
      muteBtn.innerHTML = isMuted
        ? `<i class="fa-solid fa-microphone-slash" aria-hidden="true"></i> <span>${c.unmuteBtn}</span>`
        : `<i class="fa-solid fa-microphone" aria-hidden="true"></i> <span>${c.muteBtn}</span>`;
    }
    if (stopBtn) {
      stopBtn.hidden = !isActive;
      stopBtn.disabled = !isActive;
      const span = stopBtn.querySelector('span');
      if (span) span.textContent = c.stopBtn;
    }
    if (voiceSelect) {
      voiceSelect.disabled = isActive;
    }
    // Always keep text input usable even when voice is idle/disconnected/denied/unavailable
    if (textInput) {
      textInput.disabled = isSendingText;
      textInput.placeholder = c.textPlaceholder;
    }
    if (textSendBtn) {
      textSendBtn.disabled = isSendingText;
      textSendBtn.textContent = c.textSendBtn;
    }
  }

  function renderQuickPrompts() {
    if (!quickPromptsEl) return;
    const c = copy();
    quickPromptsEl.innerHTML = '';
    for (const promptText of c.quickPrompts || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-outline-sm live-voice-quick-btn';
      btn.textContent = promptText;
      btn.addEventListener('click', () => {
        submitTextTurn(promptText);
      });
      quickPromptsEl.appendChild(btn);
    }
  }

  function clearActionsHost() {
    if (!actionsHostEl) return;
    actionsHostEl.innerHTML = '';
    actionsHostEl.hidden = true;
  }

  function renderUiActions({ matchedIds = [], compareIds = [], proposedCartAction = null } = {}) {
    if (!actionsHostEl) return;
    const c = copy();
    const menuMap = new Map((getMenuItems?.() || []).map((m) => [m.id, m]));
    const cardsToRender = [];

    if (proposedCartAction?.itemId) {
      const dish = menuMap.get(proposedCartAction.itemId);
      if (dish) {
        const box = document.createElement('div');
        box.className = 'live-voice-action-card is-cart-proposal';

        const header = document.createElement('strong');
        header.textContent = c.proposeCartHeading;

        const qty = Number(proposedCartAction.quantity) || 1;
        const eff = getEffectiveItemPrice(dish);
        const priceLabel = eff !== null ? formatINR(eff) : 'Price Pending';

        const meta = document.createElement('p');
        meta.textContent = `${dish.name} × ${qty} · ${priceLabel}`;

        const safety = document.createElement('p');
        safety.className = 'live-voice-action-note';
        safety.textContent = c.allergyReminder;

        const row = document.createElement('div');
        row.className = 'ai-mini-actions';

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'btn-gold-sm';
        confirmBtn.textContent = proposedCartAction.requiresCustomisationModal
          ? c.proposeCartCustomise
          : c.proposeCartConfirm;
        confirmBtn.addEventListener('click', () => {
          onAddToCart?.(dish, qty, proposedCartAction.selectedCustomisations || null);
          box.innerHTML = `<p class="live-voice-action-confirmed">${dish.name}: ${c.proposeCartAdded}</p>`;
        });

        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'btn-outline-sm';
        dismissBtn.textContent = c.proposeCartCancel;
        dismissBtn.addEventListener('click', () => {
          box.remove();
          if (actionsHostEl && actionsHostEl.children.length === 0) {
            actionsHostEl.hidden = true;
          }
        });

        row.append(confirmBtn, dismissBtn);
        box.append(header, meta, safety, row);
        cardsToRender.push(box);
      }
    }

    const validCompare = (Array.isArray(compareIds) ? compareIds : []).filter((id) => menuMap.has(id));
    if (validCompare.length >= 2) {
      const cmpBox = document.createElement('div');
      cmpBox.className = 'live-voice-action-card is-compare-offer';

      const note = document.createElement('p');
      note.textContent = `${c.compareReadyNote} ${validCompare.map((id) => menuMap.get(id)?.name).filter(Boolean).join(' vs ')}`;

      const cmpBtn = document.createElement('button');
      cmpBtn.type = 'button';
      cmpBtn.className = 'btn-forest';
      cmpBtn.textContent = c.compareCta;
      cmpBtn.addEventListener('click', () => {
        onCompareDishes?.(validCompare);
      });

      cmpBox.append(note, cmpBtn);
      cardsToRender.push(cmpBox);
    }

    const validMatched = (Array.isArray(matchedIds) ? matchedIds : []).filter((id) => menuMap.has(id)).slice(0, 3);
    if (validMatched.length > 0) {
      const chipsWrap = document.createElement('div');
      chipsWrap.className = 'ai-dish-chips';
      for (const id of validMatched) {
        const dish = menuMap.get(id);
        if (!dish) continue;
        const eff = getEffectiveItemPrice(dish);
        const canOrder = eff !== null && dish.available !== false && dish.stockStatus !== 'out_of_stock';
        const itemEl = document.createElement('div');
        itemEl.className = 'ai-mini-dish';

        const img = document.createElement('img');
        img.src = dish.imageUrl;
        img.alt = dish.name;

        const info = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = dish.name;
        const span = document.createElement('span');
        span.className = 'tabular-nums';
        span.textContent = `${eff !== null ? formatINR(eff) : 'Price Pending'} · ${dish.dietaryType === 'non-veg' ? 'Non-Veg' : 'Veg'}`;
        info.append(strong, span);

        const acts = document.createElement('div');
        acts.className = 'ai-mini-actions';

        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'btn-outline-sm';
        viewBtn.textContent = 'Details';
        viewBtn.addEventListener('click', () => onOpenDish?.(dish.id));

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn-gold-sm';
        addBtn.textContent = canOrder ? '+ Add' : 'Sold Out';
        addBtn.disabled = !canOrder;
        if (canOrder) {
          addBtn.addEventListener('click', () => onAddToCart?.(dish));
        }

        acts.append(viewBtn, addBtn);
        itemEl.append(img, info, acts);
        chipsWrap.appendChild(itemEl);
      }
      cardsToRender.push(chipsWrap);
    }

    if (cardsToRender.length > 0) {
      actionsHostEl.innerHTML = '';
      for (const node of cardsToRender) {
        actionsHostEl.appendChild(node);
      }
      actionsHostEl.hidden = false;
    }
  }

  function appendTranscriptChunk(role, chunkText, { isFinal = false } = {}) {
    if (!transcriptEl || !chunkText) return;
    const c = copy();
    const isUser = role === 'user';
    let targetBubble = isUser ? currentUserBubble : currentModelBubble;
    if (!targetBubble) {
      targetBubble = document.createElement('div');
      targetBubble.className = `ai-msg ${isUser ? 'ai-msg-user' : 'ai-msg-assistant'}`;
      targetBubble.setAttribute('lang', currentLang);
      const label = document.createElement('strong');
      label.className = 'live-transcript-role';
      label.textContent = isUser ? c.roleUser : c.roleAssistant;
      const p = document.createElement('p');
      p.textContent = '';
      targetBubble.append(label, p);
      transcriptEl.appendChild(targetBubble);
      if (isUser) {
        currentUserBubble = targetBubble;
        currentModelBubble = null;
      } else {
        currentModelBubble = targetBubble;
        currentUserBubble = null;
      }
    }
    const p = targetBubble.querySelector('p');
    if (p) {
      const existing = p.textContent || '';
      p.textContent = `${existing}${chunkText}`.replace(/\s{2,}/g, ' ').trimStart();
    }
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
    if (isFinal && p?.textContent) {
      announceSr(`${isUser ? c.roleUser : c.roleAssistant}: ${p.textContent}`);
    }
  }

  function appendCompleteTurn(role, text) {
    if (!transcriptEl || !text) return;
    currentUserBubble = null;
    currentModelBubble = null;
    appendTranscriptChunk(role, text, { isFinal: true });
    currentUserBubble = null;
    currentModelBubble = null;
  }

  function stopPlaybackQueue() {
    for (const source of activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSources.clear();
    nextStartTime = outputAudioCtx ? outputAudioCtx.currentTime : 0;
  }

  function schedulePcmAudioChunk(base64Data) {
    if (!outputAudioCtx || !base64Data) return;
    const float32 = pcm16Base64ToFloat32(base64Data);
    if (!float32.length) return;

    if (outputAudioCtx.state === 'suspended') {
      outputAudioCtx.resume().catch(() => {});
    }

    const audioBuffer = outputAudioCtx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.getChannelData(0).set(float32);

    const source = outputAudioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(outputAudioCtx.destination);

    const now = outputAudioCtx.currentTime;
    if (nextStartTime < now) {
      nextStartTime = now + 0.02;
    }
    source.start(nextStartTime);
    nextStartTime += audioBuffer.duration;

    activeSources.add(source);
    if (currentState !== 'responding') {
      setState('responding', copy().respondingStatus, 'success');
    } else {
      setVisualLevel('speaking', 0.85);
    }

    source.onended = () => {
      activeSources.delete(source);
      if (activeSources.size === 0 && isActive && isReady) {
        if (isMuted) {
          setState('muted', copy().mutedStatus, 'info');
        } else {
          setState('listening', copy().listeningStatus, 'success');
        }
      }
    };
  }

  function releaseAudioHardware() {
    stopPlaybackQueue();
    if (processor) {
      try {
        processor.disconnect();
      } catch {
        // Ignore disconnect error
      }
      processor.onaudioprocess = null;
      processor = null;
    }
    if (micSource) {
      try {
        micSource.disconnect();
      } catch {
        // Ignore disconnect error
      }
      micSource = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop error
        }
      }
      mediaStream = null;
    }
    if (inputAudioCtx) {
      inputAudioCtx.close().catch(() => {});
      inputAudioCtx = null;
    }
    if (outputAudioCtx) {
      outputAudioCtx.close().catch(() => {});
      outputAudioCtx = null;
    }
  }

  function cleanupAudioAndSocket({
    keepStatus = false,
    nextState = 'disconnected',
    statusMessage = '',
    tone = 'info',
  } = {}) {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    isActive = false;
    isReady = false;
    isMuted = false;
    hasMicrophone = false;
    releaseAudioHardware();
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'stop' }));
        }
        ws.close();
      } catch {
        // Ignore close error
      }
      ws = null;
    }
    currentUserBubble = null;
    currentModelBubble = null;
    updateControls();
    if (!keepStatus) {
      setState(nextState, statusMessage || copy().stoppedStatus, tone);
    }
  }

  async function refreshCapabilities({ silent = true } = {}) {
    if (typeof fetch !== 'function') return serverCapabilities;
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return serverCapabilities;
      const body = await res.json();
      serverCapabilities = {
        checked: true,
        aiConfigured: body.aiConfigured !== false,
        liveVoiceModel: body.liveVoiceModel || 'gemini-3.8-live',
        defaultVoice: validateVoiceName(body.liveVoiceDefaultVoice || 'Zephyr'),
        audioLanguages: Array.isArray(body.liveVoiceAudioLanguages)
          ? body.liveVoiceAudioLanguages
          : ['en', 'hi', 'gu'],
      };
      if (voiceSelect && !isActive && serverCapabilities.defaultVoice) {
        const optionExists = [...voiceSelect.options].some((o) => o.value === serverCapabilities.defaultVoice);
        if (optionExists && !voiceSelect.dataset.userPicked) {
          voiceSelect.value = serverCapabilities.defaultVoice;
        }
      }
      if (!silent) {
        evaluatePreStartAvailability();
      }
    } catch {
      // Keep optimistic capabilities; actual connect/text call handles failures
    }
    return serverCapabilities;
  }

  function evaluatePreStartAvailability() {
    const c = copy();
    if (serverCapabilities.checked && !serverCapabilities.aiConfigured) {
      setState('unavailable', c.serviceUnavailable, 'error');
      return false;
    }
    if (serverCapabilities.checked && !isLanguageSupportedForLiveAudio(currentLang, serverCapabilities.audioLanguages)) {
      setState('unavailable', c.liveAudioUnavailableForLanguage, 'info');
      return false;
    }
    return true;
  }

  function applyLanguageCopy(lang, { restartIfActive = true } = {}) {
    const nextLang = validateLiveLanguage(lang);
    const changed = nextLang !== currentLang;
    currentLang = nextLang;
    writeStoredVoiceLanguage(currentLang);
    const c = copy();

    if (cardEl) cardEl.setAttribute('lang', currentLang);
    if (transcriptEl) transcriptEl.setAttribute('lang', currentLang);
    if (langLabelEl) langLabelEl.textContent = c.langLabel;
    if (eyebrowEl) eyebrowEl.textContent = c.eyebrow;
    if (titleEl) titleEl.textContent = c.title;
    if (voiceLabelEl) voiceLabelEl.textContent = c.voiceLabel;
    if (welcomeCopyEl) welcomeCopyEl.textContent = c.welcome;
    if (privacyNoteEl) privacyNoteEl.textContent = c.privacyNotice;

    langBtns.forEach((btn) => {
      const btnLang = validateLiveLanguage(btn.getAttribute('data-voice-lang'));
      const active = btnLang === currentLang;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const welcomeBubble = transcriptEl?.querySelector('[data-welcome-bubble="true"]');
    if (welcomeBubble) {
      const roleEl = welcomeBubble.querySelector('.live-transcript-role');
      const pEl = welcomeBubble.querySelector('p');
      if (roleEl) roleEl.textContent = c.roleAssistant;
      if (pEl) pEl.textContent = c.welcome;
    }

    renderQuickPrompts();
    updateControls();

    if (isActive && changed && restartIfActive) {
      // Restart Live session cleanly so server-side systemInstruction switches to selected language
      cleanupAudioAndSocket({ keepStatus: true });
      if (evaluatePreStartAvailability()) {
        startSession({ isReconnect: false });
      }
      return;
    }

    if (!isActive) {
      if (evaluatePreStartAvailability()) {
        setState('idle', c.readyToStart, 'info');
      }
    } else {
      setState(currentState, '', 'info');
    }
  }

  async function openSocketConnection({ micReady = false, isReconnect = false } = {}) {
    const voiceName = validateVoiceName(voiceSelect?.value || serverCapabilities.defaultVoice);
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = typeof getSessionToken === 'function' ? String(getSessionToken() || '') : '';
    const params = new URLSearchParams({
      voice: voiceName,
      lang: currentLang,
    });
    if (token) params.set('token', token);
    const wsUrl = `${wsProto}//${window.location.host}/ws/live-voice?${params.toString()}`;

    const socket = new WebSocket(wsUrl);
    ws = socket;

    socket.addEventListener('open', async () => {
      if (ws !== socket || !isActive) return;
      if (micReady && mediaStream && inputAudioCtx) {
        try {
          if (inputAudioCtx.state === 'suspended') {
            await inputAudioCtx.resume();
          }
          if (!micSource) {
            micSource = inputAudioCtx.createMediaStreamSource(mediaStream);
          }
          if (!processor) {
            processor = inputAudioCtx.createScriptProcessor(4096, 1, 1);
            micSource.connect(processor);
            processor.connect(inputAudioCtx.destination);
            processor.onaudioprocess = (event) => {
              if (!isActive || isMuted || !ws || ws.readyState !== WebSocket.OPEN) return;
              const channelData = event.inputBuffer.getChannelData(0);
              let peak = 0;
              for (let i = 0; i < channelData.length; i += 8) {
                const abs = Math.abs(channelData[i]);
                if (abs > peak) peak = abs;
              }
              if (activeSources.size === 0 && currentState === 'listening') {
                setVisualLevel('listening', Math.min(1, peak * 3.5));
              }
              const base64Audio = float32ToPcm16Base64(channelData);
              if (base64Audio) {
                ws.send(JSON.stringify({ type: 'audio', audio: base64Audio }));
              }
            };
          }
        } catch {
          hasMicrophone = false;
          updateControls();
        }
      }
    });

    socket.addEventListener('message', (event) => {
      if (ws !== socket) return;
      let msg = null;
      try {
        msg = JSON.parse(String(event.data || '{}'));
      } catch {
        return;
      }
      const c = copy();
      if (msg.type === 'ready') {
        isReady = true;
        reconnectAttempts = 0;
        hasMicrophone = micReady && Boolean(mediaStream);
        updateControls();
        if (hasMicrophone) {
          setState('listening', c.listeningStatus, 'success');
        } else {
          setState('muted', c.micOnlyTextConnected, 'info');
        }
        announceSr(hasMicrophone ? c.listeningStatus : c.micOnlyTextConnected);
      } else if (msg.type === 'audio' && msg.audio) {
        schedulePcmAudioChunk(msg.audio);
      } else if (msg.type === 'inputTranscript' && msg.text) {
        appendTranscriptChunk('user', msg.text);
      } else if (msg.type === 'outputTranscript' && msg.text) {
        appendTranscriptChunk('assistant', msg.text);
      } else if (msg.type === 'interrupted') {
        stopPlaybackQueue();
        currentModelBubble = null;
        if (isMuted) {
          setState('muted', c.mutedStatus, 'info');
        } else {
          setState('listening', c.listeningStatus, 'success');
        }
      } else if (msg.type === 'unclearTurn') {
        const promptText = msg.message || c.unclearSpeech;
        appendCompleteTurn('assistant', promptText);
        if (isActive && !isMuted) {
          setState('listening', promptText, 'info');
        }
      } else if (msg.type === 'uiAction') {
        if (msg.action === 'matchedDishes') {
          renderUiActions({ matchedIds: msg.itemIds || [] });
        } else if (msg.action === 'openCompare' && Array.isArray(msg.itemIds) && msg.itemIds.length >= 2) {
          renderUiActions({ compareIds: msg.itemIds });
          onCompareDishes?.(msg.itemIds);
        } else if (msg.action === 'proposeCart' && msg.proposal) {
          renderUiActions({ proposedCartAction: msg.proposal });
        }
      } else if (msg.type === 'turnComplete') {
        if (currentModelBubble?.querySelector('p')?.textContent) {
          announceSr(`${c.roleAssistant}: ${currentModelBubble.querySelector('p').textContent}`);
        }
        currentUserBubble = null;
        currentModelBubble = null;
      } else if (msg.type === 'error') {
        fatalWsError = true;
        const isUnavailable =
          msg.code === 'AI_UNAVAILABLE' ||
          msg.code === 'LANGUAGE_AUDIO_UNAVAILABLE' ||
          msg.code === 'LIVE_CONNECT_FAILED';
        const messageText = msg.error || c.serviceUnavailable;
        cleanupAudioAndSocket({ keepStatus: true });
        setState(isUnavailable ? 'unavailable' : 'disconnected', messageText, 'error');
        announceSr(messageText);
      }
    });

    socket.addEventListener('close', () => {
      if (ws !== socket || !isActive) return;
      if (userStopped || fatalWsError) return;
      if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts += 1;
        isReady = false;
        updateControls();
        setState('reconnecting', copy().reconnectingStatus, 'info');
        reconnectTimer = window.setTimeout(() => {
          if (isActive && !userStopped && !fatalWsError) {
            openSocketConnection({ micReady: hasMicrophone, isReconnect: true });
          }
        }, 900);
      } else {
        cleanupAudioAndSocket({
          keepStatus: false,
          nextState: 'disconnected',
          statusMessage: copy().disconnectedStatus,
          tone: 'error',
        });
      }
    });

    socket.addEventListener('error', () => {
      if (ws !== socket) return;
      if (!isReconnect && !isReady) {
        fatalWsError = true;
        cleanupAudioAndSocket({ keepStatus: true });
        setState('unavailable', copy().serviceUnavailable, 'error');
      }
    });
  }

  async function startSession({ isReconnect = false } = {}) {
    if (isActive && !isReconnect) return;
    await refreshCapabilities({ silent: true });
    const c = copy();

    if (!evaluatePreStartAvailability()) {
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx || typeof WebSocket === 'undefined') {
      setState('unavailable', c.browserUnsupported, 'error');
      updateControls();
      return;
    }

    userStopped = false;
    fatalWsError = false;
    reconnectAttempts = 0;
    isActive = true;
    isReady = false;
    isMuted = false;
    updateControls();
    setState('connecting', c.connectingStatus, 'info');

    try {
      outputAudioCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
      inputAudioCtx = new AudioCtx({ sampleRate: INPUT_SAMPLE_RATE });

      // Request microphone ONLY when user explicitly clicked Start Voice
      let micReady = false;
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
            },
          });
          micReady = true;
        } catch {
          micReady = false;
          setState('connecting', c.micDenied, 'info');
        }
      } else {
        setState('connecting', c.micDenied, 'info');
      }

      hasMicrophone = micReady;
      updateControls();
      await openSocketConnection({ micReady, isReconnect });
    } catch {
      cleanupAudioAndSocket({ keepStatus: true });
      setState('unavailable', copy().serviceUnavailable, 'error');
    }
  }

  async function submitTextTurn(rawText) {
    const clean = String(rawText || '').trim();
    if (!clean || isSendingText) return;
    const c = copy();

    appendCompleteTurn('user', clean);
    textHistory.push({ role: 'user', text: clean });
    if (textInput) textInput.value = '';

    // If Live Voice WebSocket is currently open & ready, stream turn through Live session
    if (isActive && isReady && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'text', text: clean }));
      return;
    }

    // Reliable multilingual text fallback when voice isn't started, mic denied, disconnected, or Gujarati text-only
    if (typeof apiFetch !== 'function') {
      setState('unavailable', c.serviceUnavailable, 'error');
      return;
    }

    isSendingText = true;
    updateControls();
    const prevState = currentState;
    setState(prevState, c.thinkingTextStatus, 'info');

    try {
      const res = await apiFetch('/api/ai/concierge', {
        method: 'POST',
        body: JSON.stringify({
          message: clean,
          history: textHistory.slice(-8),
          language: currentLang,
        }),
      });
      const reply = String(res?.reply || '').trim();
      if (reply) {
        appendCompleteTurn('assistant', reply);
        textHistory.push({ role: 'assistant', text: reply });
      }
      renderUiActions({
        matchedIds: res?.recommendedIds || [],
        compareIds: res?.compareIds || [],
        proposedCartAction: res?.proposedCartAction || null,
      });
      if (!isActive) {
        if (evaluatePreStartAvailability()) {
          setState(currentState === 'disconnected' ? 'disconnected' : 'idle', c.readyToStart, 'info');
        }
      }
    } catch (err) {
      const errMsg = err?.status === 503 ? c.serviceUnavailable : err?.message || c.serviceUnavailable;
      appendCompleteTurn('assistant', errMsg);
      setState('unavailable', errMsg, 'error');
    } finally {
      isSendingText = false;
      updateControls();
    }
  }

  langBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = btn.getAttribute('data-voice-lang') || 'en';
      applyLanguageCopy(chosen, { restartIfActive: true });
    });
  });

  voiceSelect?.addEventListener('change', () => {
    voiceSelect.dataset.userPicked = '1';
  });

  startBtn?.addEventListener('click', () => {
    startSession();
  });

  muteBtn?.addEventListener('click', () => {
    if (!isActive) return;
    isMuted = !isMuted;
    const c = copy();
    if (isMuted) {
      setState('muted', c.mutedStatus, 'info');
    } else {
      setState('listening', c.listeningStatus, 'success');
    }
    updateControls();
  });

  stopBtn?.addEventListener('click', () => {
    userStopped = true;
    cleanupAudioAndSocket({
      keepStatus: false,
      nextState: 'disconnected',
      statusMessage: copy().stoppedStatus,
      tone: 'info',
    });
  });

  textForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitTextTurn(textInput?.value || '');
  });

  applyLanguageCopy(currentLang, { restartIfActive: false });
  clearActionsHost();

  return {
    stopSession: () => {
      if (isActive || mediaStream || inputAudioCtx || outputAudioCtx || ws) {
        userStopped = true;
        cleanupAudioAndSocket({
          keepStatus: false,
          nextState: 'disconnected',
          statusMessage: copy().stoppedStatus,
          tone: 'info',
        });
      }
    },
    isSessionActive: () => isActive,
    setLanguage: (lang) => applyLanguageCopy(lang, { restartIfActive: true }),
    getLanguage: () => currentLang,
    refreshCapabilities,
  };
}
