import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { formatINR, getEffectiveItemPrice } from './cart-checkout.js';
import { PUBLIC_SITE_URL, buildTableMenuUrl, parseScannedQrPayload, sanitizeMenuOrigin } from './qr-tools.js';
import {
  PHOTO_SAFETY_DISCLAIMER,
  formatPhotoFileSize,
  validatePhotoFileMeta,
} from './food-photo-matching.js';
import { createLiveVoiceController } from './live-voice-client.js';

function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inferMimeFromFile(file) {
  if (file?.type) return file.type;
  const name = String(file?.name || '').toLowerCase();
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  return '';
}

function getDishPriceLabel(dish) {
  const eff = getEffectiveItemPrice(dish);
  if (eff === null) return 'Price Set by Owner';
  return formatINR(eff);
}

export function createAiConciergeController({
  apiFetch,
  getMenuItems,
  getSessionToken,
  onOpenDish,
  onAddToCart,
  onCompareDishes,
  onTableQrScanned,
}) {
  const drawer = document.querySelector('#ai-drawer');
  const backdrop = document.querySelector('#drawer-backdrop');
  const closeBtn = document.querySelector('#close-ai-btn');
  const tabBtns = document.querySelectorAll('[data-ai-tab]');
  const panels = document.querySelectorAll('[data-ai-panel]');

  const chatMessagesEl = document.querySelector('#ai-chat-messages');
  const chatForm = document.querySelector('#ai-chat-form');
  const chatInput = document.querySelector('#ai-chat-input');
  const chatQuickBtns = document.querySelectorAll('[data-ai-prompt]');

  const recommendForm = document.querySelector('#ai-recommend-form');
  const recommendResultsEl = document.querySelector('#ai-recommend-results');

  const visualForm = document.querySelector('#ai-visual-form');
  const visualFileInput = document.querySelector('#ai-visual-file');
  const visualPreviewEl = document.querySelector('#ai-visual-preview');
  const visualStatusEl = document.querySelector('#ai-visual-status');
  const visualAnalyzeBtn = document.querySelector('#ai-visual-analyze-btn');
  const visualClearBtn = document.querySelector('#ai-visual-clear-btn');
  const visualResultsEl = document.querySelector('#ai-visual-results');
  const visualSampleBtns = document.querySelectorAll('[data-visual-sample]');

  // Visual Search Table QR Scanner Overlay Elements
  const openQrScannerBtn = document.querySelector('#open-qr-scanner-btn');
  const visualActiveSeatEl = document.querySelector('#visual-qr-active-seat');
  const qrOverlay = document.querySelector('#qr-scanner-overlay');
  const closeQrOverlayBtn = document.querySelector('#close-qr-scanner-btn');
  const qrVideoEl = document.querySelector('#qr-camera-video');
  const qrCanvasEl = document.querySelector('#qr-scan-canvas');
  const qrCameraIdleEl = document.querySelector('#qr-camera-idle');
  const qrStartCamBtn = document.querySelector('#qr-start-camera-btn');
  const qrStopCamBtn = document.querySelector('#qr-stop-camera-btn');
  const qrImageFileInput = document.querySelector('#qr-image-file');
  const qrDemoScanBtn = document.querySelector('#qr-demo-scan-btn');
  const qrManualForm = document.querySelector('#qr-manual-form');
  const qrManualInput = document.querySelector('#qr-manual-input');
  const qrStatusEl = document.querySelector('#qr-scanner-status');

  let chatHistory = [];
  let selectedPhotoPayload = null;
  let isAnalyzingPhoto = false;
  let cameraStream = null;
  let scanFrameTimer = null;
  let isCameraScanning = false;
  let isProcessingQrCheckin = false;
  const liveVoice = createLiveVoiceController({
    apiFetch,
    getMenuItems,
    getSessionToken,
    onOpenDish,
    onAddToCart,
    onCompareDishes,
  });
  const chatSwitchVoiceBtn = document.querySelector('#chat-switch-voice-btn');

  function setActiveTableSeat(tableLabel = '') {
    if (!visualActiveSeatEl) return;
    if (tableLabel) {
      visualActiveSeatEl.textContent = `Checked In · ${tableLabel}`;
      visualActiveSeatEl.classList.remove('is-empty');
      visualActiveSeatEl.classList.add('is-linked');
    } else {
      visualActiveSeatEl.textContent = 'No table linked';
      visualActiveSeatEl.classList.add('is-empty');
      visualActiveSeatEl.classList.remove('is-linked');
    }
  }

  function setQrStatus(text, tone = 'info') {
    if (!qrStatusEl) return;
    qrStatusEl.textContent = text;
    qrStatusEl.className = `form-status ${tone}`;
  }

  function stopCamera() {
    isCameraScanning = false;
    if (scanFrameTimer !== null) {
      window.cancelAnimationFrame(scanFrameTimer);
      scanFrameTimer = null;
    }
    if (cameraStream) {
      for (const track of cameraStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      cameraStream = null;
    }
    if (qrVideoEl) {
      qrVideoEl.srcObject = null;
      qrVideoEl.hidden = true;
    }
    if (qrCameraIdleEl) qrCameraIdleEl.hidden = false;
    if (qrStopCamBtn) qrStopCamBtn.hidden = true;
  }

  function openQrOverlay() {
    if (!qrOverlay) return;
    qrOverlay.hidden = false;
    setQrStatus('Ready — start camera, upload a Pier 25 QR card image, or paste a table QR link.', 'info');
  }

  function closeQrOverlay() {
    stopCamera();
    if (!qrOverlay) return;
    qrOverlay.hidden = true;
  }

  async function handleDecodedQrText(rawText) {
    if (isProcessingQrCheckin) return;
    const parsed = parseScannedQrPayload(rawText);
    if (!parsed.valid) {
      setQrStatus(parsed.error || 'Unable to recognize Pier 25 table QR code.', 'error');
      return;
    }

    isProcessingQrCheckin = true;
    stopCamera();
    setQrStatus(`Detected ${parsed.tableLabel} (${parsed.zone}) — checking in seat...`, 'info');
    try {
      await onTableQrScanned?.(parsed);
      setActiveTableSeat(parsed.tableLabel);
      setQrStatus(
        `Seat associated: ${parsed.tableLabel} (${parsed.zone}). Orders will be sent straight to your table.`,
        'success'
      );
      window.setTimeout(() => {
        closeQrOverlay();
      }, 900);
    } catch (err) {
      setQrStatus(err?.message || 'Unable to check in table seat.', 'error');
    } finally {
      isProcessingQrCheckin = false;
    }
  }

  function decodeCanvasPixels(ctx, width, height) {
    if (!width || !height) return null;
    const imgData = ctx.getImageData(0, 0, width, height);
    const detected = jsQR(imgData.data, width, height, { inversionAttempts: 'attemptBoth' });
    return detected?.data || null;
  }

  async function decodeImageDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = qrCanvasEl || document.createElement('canvas');
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return reject(new Error('Canvas 2D context unavailable.'));
        ctx.drawImage(img, 0, 0, width, height);
        const decoded = decodeCanvasPixels(ctx, width, height);
        if (!decoded) {
          return reject(new Error('No valid QR code found in this image.'));
        }
        resolve(decoded);
      };
      img.onerror = () => reject(new Error('Unable to read uploaded QR image.'));
      img.src = dataUrl;
    });
  }

  async function scanVideoTick() {
    if (!isCameraScanning || !qrVideoEl || !qrCanvasEl) return;
    if (qrVideoEl.readyState >= 2 && qrVideoEl.videoWidth > 0 && qrVideoEl.videoHeight > 0) {
      qrCanvasEl.width = qrVideoEl.videoWidth;
      qrCanvasEl.height = qrVideoEl.videoHeight;
      const ctx = qrCanvasEl.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(qrVideoEl, 0, 0, qrCanvasEl.width, qrCanvasEl.height);
        const decoded = decodeCanvasPixels(ctx, qrCanvasEl.width, qrCanvasEl.height);
        if (decoded) {
          await handleDecodedQrText(decoded);
          return;
        }
      }
    }
    if (isCameraScanning) {
      scanFrameTimer = window.requestAnimationFrame(() => {
        window.setTimeout(scanVideoTick, 120);
      });
    }
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setQrStatus('Camera API unavailable here. Upload a QR photo or test with Table 05 below.', 'info');
      return;
    }
    stopCamera();
    setQrStatus('Requesting camera access for tabletop QR scan...', 'info');
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      if (qrVideoEl) {
        qrVideoEl.srcObject = cameraStream;
        qrVideoEl.hidden = false;
        await qrVideoEl.play();
      }
      if (qrCameraIdleEl) qrCameraIdleEl.hidden = true;
      if (qrStopCamBtn) qrStopCamBtn.hidden = false;
      isCameraScanning = true;
      setQrStatus('Camera active — hold Pier 25 table QR inside the gold frame.', 'info');
      scanVideoTick();
    } catch {
      setQrStatus('Camera permission denied or no webcam found. Upload a QR PNG or paste the table QR link below.', 'error');
    }
  }

  openQrScannerBtn?.addEventListener('click', openQrOverlay);
  closeQrOverlayBtn?.addEventListener('click', closeQrOverlay);
  qrOverlay?.addEventListener('click', (e) => {
    if (e.target === qrOverlay) closeQrOverlay();
  });
  qrStartCamBtn?.addEventListener('click', startCamera);
  qrStopCamBtn?.addEventListener('click', () => {
    stopCamera();
    setQrStatus('Camera stopped.', 'info');
  });

  qrImageFileInput?.addEventListener('change', () => {
    const file = qrImageFileInput.files?.[0];
    if (!file) return;
    setQrStatus('Decoding uploaded QR image...', 'info');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const text = await decodeImageDataUrl(String(reader.result || ''));
        await handleDecodedQrText(text);
      } catch (err) {
        setQrStatus(err?.message || 'Could not decode QR image.', 'error');
      } finally {
        qrImageFileInput.value = '';
      }
    };
    reader.readAsDataURL(file);
  });

  qrDemoScanBtn?.addEventListener('click', async () => {
    setQrStatus('Scanning live Table 05 QR code...', 'info');
    try {
      const origin = sanitizeMenuOrigin(typeof window !== 'undefined' ? window.location?.origin : PUBLIC_SITE_URL);
      const targetUrl = buildTableMenuUrl({ origin, tableLabel: 'Table 05', orderType: 'dine_in' });
      const dataUrl = await QRCode.toDataURL(targetUrl, { width: 320, margin: 2 });
      const decoded = await decodeImageDataUrl(dataUrl);
      await handleDecodedQrText(decoded);
    } catch (err) {
      setQrStatus(err?.message || 'Unable to run sample QR scan.', 'error');
    }
  });

  qrManualForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = qrManualInput?.value || '';
    await handleDecodedQrText(raw);
    if (qrManualInput) qrManualInput.value = '';
  });

  function openDrawer(tabName = 'chat') {
    if (!drawer) return;
    drawer.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    if (backdrop) backdrop.hidden = false;
    switchTab(tabName);
  }

  function closeDrawer() {
    closeQrOverlay();
    liveVoice.stopSession();
    if (!drawer) return;
    drawer.hidden = true;
    drawer.setAttribute('aria-hidden', 'true');
    if (backdrop && document.querySelector('#cart-drawer')?.hidden !== false) {
      backdrop.hidden = true;
    }
  }

  function switchTab(tabName) {
    if (tabName !== 'voice') {
      liveVoice.stopSession();
    } else {
      liveVoice.refreshCapabilities?.({ silent: false });
    }
    tabBtns.forEach((btn) => {
      const active = btn.getAttribute('data-ai-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    panels.forEach((panel) => {
      panel.hidden = panel.getAttribute('data-ai-panel') !== tabName;
    });
  }

  function renderDishChips(container, dishIds) {
    if (!dishIds?.length) return;
    const menuMap = new Map((getMenuItems() || []).map((m) => [m.id, m]));
    const wrap = document.createElement('div');
    wrap.className = 'ai-dish-chips';

    for (const id of dishIds) {
      const dish = menuMap.get(id);
      if (!dish) continue;
      const canOrder = getEffectiveItemPrice(dish) !== null && dish.available !== false && dish.stockStatus !== 'out_of_stock';
      const card = document.createElement('div');
      card.className = 'ai-mini-dish';
      card.innerHTML = `
        <img src="${dish.imageUrl}" alt="${dish.name}">
        <div>
          <strong>${dish.name}</strong>
          <span class="tabular-nums">${getDishPriceLabel(dish)} · ${dish.subcategory || dish.category}</span>
        </div>
      `;
      const actions = document.createElement('div');
      actions.className = 'ai-mini-actions';

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'btn-outline-sm';
      viewBtn.textContent = 'Details';
      viewBtn.addEventListener('click', () => onOpenDish(dish.id));

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn-gold-sm';
      addBtn.textContent = canOrder ? '+ Add' : 'Details';
      if (canOrder) {
        addBtn.addEventListener('click', () => onAddToCart(dish));
      } else {
        addBtn.addEventListener('click', () => onOpenDish(dish.id));
      }

      actions.append(viewBtn, addBtn);
      card.appendChild(actions);
      wrap.appendChild(card);
    }
    container.appendChild(wrap);
  }

  function appendChatMessage(role, text, dishIds = []) {
    if (!chatMessagesEl) return;
    const bubble = document.createElement('div');
    bubble.className = `ai-msg ai-msg-${role}`;
    const p = document.createElement('p');
    p.textContent = text;
    bubble.appendChild(p);
    if (dishIds.length) {
      renderDishChips(bubble, dishIds);
    }
    chatMessagesEl.appendChild(bubble);
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  async function sendChatMessage(message) {
    const clean = message.trim();
    if (!clean) return;
    appendChatMessage('user', clean);
    chatHistory.push({ role: 'user', text: clean });
    if (chatInput) chatInput.value = '';

    const loadingEl = document.createElement('div');
    loadingEl.className = 'ai-msg ai-msg-assistant ai-loading';
    loadingEl.textContent = 'Chef Concierge is pairing dishes for you...';
    chatMessagesEl?.appendChild(loadingEl);

    try {
      const res = await apiFetch('/api/ai/concierge', {
        method: 'POST',
        body: JSON.stringify({ message: clean, history: chatHistory }),
      });
      loadingEl.remove();
      appendChatMessage('assistant', res.reply, res.recommendedIds || []);
      chatHistory.push({ role: 'assistant', text: res.reply });
    } catch (err) {
      loadingEl.remove();
      appendChatMessage('error', err.message);
    }
  }

  chatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendChatMessage(chatInput?.value || '');
  });

  chatQuickBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sendChatMessage(btn.getAttribute('data-ai-prompt') || '');
    });
  });

  recommendForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!recommendResultsEl) return;
    recommendResultsEl.innerHTML = '<p class="ai-loading-text">Curating personalized recommendations...</p>';

    const preferences = document.querySelector('#ai-rec-preferences')?.value || '';
    const budgetMax = document.querySelector('#ai-rec-budget')?.value || '';
    const checkedTags = Array.from(document.querySelectorAll('input[name="ai-rec-tag"]:checked')).map((el) => el.value);

    try {
      const res = await apiFetch('/api/ai/recommend', {
        method: 'POST',
        body: JSON.stringify({
          preferences,
          dietaryTags: checkedTags,
          budgetMax: budgetMax ? Number(budgetMax) : undefined,
        }),
      });
      const menuMap = new Map((getMenuItems() || []).map((m) => [m.id, m]));
      recommendResultsEl.innerHTML = `<h4 class="ai-rec-headline">${res.headline}</h4>`;

      for (const rec of res.recommendations || []) {
        const dish = menuMap.get(rec.id);
        if (!dish) continue;
        const canOrder = getEffectiveItemPrice(dish) !== null && dish.available !== false && dish.stockStatus !== 'out_of_stock';
        const card = document.createElement('div');
        card.className = 'ai-rec-card';
        card.innerHTML = `
          <img src="${dish.imageUrl}" alt="${dish.name}">
          <div class="ai-rec-body">
            <div class="ai-rec-title">
              <strong>${dish.name}</strong>
              <span class="tabular-nums">${getDishPriceLabel(dish)}</span>
            </div>
            <p>${rec.reason}</p>
            ${rec.pairingTip ? `<p class="ai-pairing-tip">Pairing: ${rec.pairingTip}</p>` : ''}
            <div class="ai-mini-actions">
              <button type="button" class="btn-outline-sm" data-open="${dish.id}">View Dish</button>
              ${canOrder ? `<button type="button" class="btn-gold-sm" data-add="${dish.id}">+ Add to Cart</button>` : ''}
            </div>
          </div>
        `;
        card.querySelector('[data-open]')?.addEventListener('click', () => onOpenDish(dish.id));
        card.querySelector('[data-add]')?.addEventListener('click', () => onAddToCart(dish));
        recommendResultsEl.appendChild(card);
      }
    } catch (err) {
      recommendResultsEl.innerHTML = `<p class="form-status error">${err.message}</p>`;
    }
  });

  function setVisualStatus(text = '', tone = 'info') {
    if (!visualStatusEl) return;
    visualStatusEl.textContent = text;
    visualStatusEl.className = text ? `form-status ${tone}` : 'form-status';
  }

  function clearSelectedPhoto({ keepStatus = false } = {}) {
    selectedPhotoPayload = null;
    if (visualFileInput) visualFileInput.value = '';
    if (visualPreviewEl) {
      visualPreviewEl.innerHTML = '';
      visualPreviewEl.hidden = true;
    }
    if (visualAnalyzeBtn) {
      visualAnalyzeBtn.disabled = true;
      visualAnalyzeBtn.textContent = 'Analyse Photo';
    }
    if (visualClearBtn) visualClearBtn.hidden = true;
    if (visualResultsEl) visualResultsEl.innerHTML = '';
    if (!keepStatus) setVisualStatus('');
  }

  function setVisualPreview({ dataUrl, mimeType, fileName = 'dish-photo', byteLength = 0 }) {
    selectedPhotoPayload = {
      base64DataUrl: dataUrl,
      mimeType,
      fileName,
      byteLength,
    };
    if (visualPreviewEl) {
      visualPreviewEl.innerHTML = `
        <img src="${escapeHtml(dataUrl)}" alt="Local preview of ${escapeHtml(fileName)}">
        <div class="ai-visual-preview-meta">
          <span><strong>${escapeHtml(fileName)}</strong> · ${escapeHtml(mimeType)} · ${escapeHtml(formatPhotoFileSize(byteLength))}</span>
          <span>Local preview only — click <strong>Analyse Photo</strong> to match against the menu.</span>
        </div>
      `;
      visualPreviewEl.hidden = false;
    }
    if (visualAnalyzeBtn) {
      visualAnalyzeBtn.disabled = false;
      visualAnalyzeBtn.textContent = 'Analyse Photo';
    }
    if (visualClearBtn) visualClearBtn.hidden = false;
    if (visualResultsEl) visualResultsEl.innerHTML = '';
    setVisualStatus('Preview ready. Click Analyse Photo when ready to search the menu.', 'info');
  }

  function renderVisualMatchCards(res) {
    if (!visualResultsEl) return;
    visualResultsEl.innerHTML = '';
    const menuMap = new Map((getMenuItems() || []).map((m) => [m.id, m]));
    const categories = Array.isArray(res.likelyCategories) ? res.likelyCategories : [];

    const summaryBox = document.createElement('div');
    summaryBox.className = 'ai-vision-card';

    const title = res.status === 'non_food'
      ? 'Not a Food or Drink Photo'
      : res.status === 'unclear'
        ? 'Photo Too Unclear to Match'
        : res.status === 'no_match'
          ? 'No Suitable Menu Matches Found'
          : res.status === 'sold_out_only'
            ? 'Closest Menu Matches Are Currently Sold Out'
            : 'Possible Menu Matches';

    summaryBox.innerHTML = `
      <div class="ai-vision-head">
        <h4>${escapeHtml(title)}</h4>
        <span class="ai-match-badge">Visual Guidance Only</span>
      </div>
      ${
        categories.length
          ? `<div class="ai-category-chips">${categories.map((c) => `<span class="ai-cat-chip">${escapeHtml(c)}</span>`).join('')}</div>`
          : ''
      }
      ${res.visualSummary ? `<p class="ai-vision-summary">${escapeHtml(res.visualSummary)}</p>` : ''}
      ${res.noMatchReason ? `<p class="ai-vision-empty-reason">${escapeHtml(res.noMatchReason)}</p>` : ''}
    `;
    visualResultsEl.appendChild(summaryBox);

    const matches = Array.isArray(res.matches) ? res.matches.slice(0, 3) : [];
    if (matches.length > 0) {
      const list = document.createElement('div');
      list.className = 'ai-match-list';

      for (const match of matches) {
        const liveDish = menuMap.get(match.itemId);
        const priceLabel = match.effectivePrice !== null && match.effectivePrice !== undefined
          ? formatINR(match.effectivePrice)
          : 'Price Pending';
        const showStrike =
          match.price !== null &&
          match.price !== undefined &&
          match.effectivePrice !== null &&
          Number(match.effectivePrice) < Number(match.price);

        const availClass = !match.available
          ? 'is-soldout'
          : match.stockStatus === 'low_stock'
            ? 'is-low'
            : match.isOrderable
              ? 'is-available'
              : 'is-pending';

        const verifiedDietLabel = match.dietaryType === 'non-veg' ? 'Non-Veg (Menu)' : 'Veg (Menu)';
        const verifiedTags = [...(match.dietaryTags || [])].slice(0, 3);

        const card = document.createElement('article');
        card.className = 'ai-match-card';
        card.setAttribute('data-match-id', match.itemId);
        card.innerHTML = `
          <div class="ai-match-top">
            <img src="${escapeHtml(liveDish?.imageUrl || match.imageUrl)}" alt="${escapeHtml(match.name)}">
            <div class="ai-match-info">
              <div class="ai-match-title-row">
                <strong>${escapeHtml(match.name)}</strong>
                <span class="ai-avail-pill ${availClass}">${escapeHtml(match.availabilityLabel || 'Available')}</span>
              </div>
              <div class="ai-match-subrow tabular-nums">
                <span class="ai-match-price">${escapeHtml(priceLabel)}${showStrike ? ` <del>${escapeHtml(formatINR(match.price))}</del>` : ''}</span>
                <span>· ${escapeHtml(match.subcategory || match.category)}</span>
                <span>· ${escapeHtml(verifiedDietLabel)}</span>
              </div>
              ${
                verifiedTags.length
                  ? `<div class="ai-match-tags">${verifiedTags.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}</div>`
                  : ''
              }
            </div>
          </div>
          <p class="ai-match-reason"><strong>Why it may match:</strong> ${escapeHtml(match.matchReason)}</p>
        `;

        const actions = document.createElement('div');
        actions.className = 'ai-mini-actions';

        const inspectBtn = document.createElement('button');
        inspectBtn.type = 'button';
        inspectBtn.className = 'btn-outline-sm';
        inspectBtn.textContent = match.hasCustomisations ? 'Inspect & Customise' : 'Inspect Dish';
        inspectBtn.setAttribute('data-match-inspect', match.itemId);
        inspectBtn.addEventListener('click', () => onOpenDish(match.itemId));

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn-gold-sm';
        addBtn.setAttribute('data-match-add', match.itemId);

        if (match.isOrderable) {
          addBtn.textContent = '+ Add to Cart';
          addBtn.addEventListener('click', () => {
            if (liveDish) {
              onAddToCart(liveDish);
            } else {
              onOpenDish(match.itemId);
            }
          });
        } else {
          addBtn.textContent = !match.available ? 'Sold Out' : 'Price Pending';
          addBtn.disabled = true;
        }

        actions.append(inspectBtn, addBtn);
        card.appendChild(actions);
        list.appendChild(card);
      }

      visualResultsEl.appendChild(list);
    }

    const disclaimerEl = document.createElement('p');
    disclaimerEl.className = 'ai-photo-disclaimer';
    disclaimerEl.textContent = res.disclaimer || PHOTO_SAFETY_DISCLAIMER;
    visualResultsEl.appendChild(disclaimerEl);
  }

  visualFileInput?.addEventListener('change', () => {
    const file = visualFileInput.files?.[0];
    if (!file) {
      clearSelectedPhoto();
      return;
    }
    const mimeType = inferMimeFromFile(file);
    const metaCheck = validatePhotoFileMeta({
      mimeType,
      byteLength: file.size,
      fileName: file.name,
    });
    if (!metaCheck.valid) {
      clearSelectedPhoto({ keepStatus: true });
      setVisualStatus(metaCheck.error, 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setVisualPreview({
          dataUrl: reader.result,
          mimeType: metaCheck.mimeType,
          fileName: file.name,
          byteLength: metaCheck.byteLength,
        });
      }
    };
    reader.onerror = () => {
      clearSelectedPhoto({ keepStatus: true });
      setVisualStatus('Unable to read the selected image file.', 'error');
    };
    reader.readAsDataURL(file);
  });

  visualClearBtn?.addEventListener('click', () => {
    clearSelectedPhoto();
  });

  visualSampleBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const src = btn.getAttribute('data-visual-sample');
      if (!src) return;
      const sampleName = src.split('/').pop() || 'sample-dish.jpg';
      try {
        const resp = await fetch(src);
        if (!resp.ok) throw new Error('Unable to load sample image.');
        const blob = await resp.blob();
        const mime = blob.type || 'image/jpeg';
        const metaCheck = validatePhotoFileMeta({
          mimeType: mime,
          byteLength: blob.size,
          fileName: sampleName,
        });
        if (!metaCheck.valid) {
          setVisualStatus(metaCheck.error, 'error');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setVisualPreview({
              dataUrl: reader.result,
              mimeType: metaCheck.mimeType,
              fileName: sampleName,
              byteLength: metaCheck.byteLength,
            });
          }
        };
        reader.readAsDataURL(blob);
      } catch {
        setVisualStatus('Unable to load sample dish photo.', 'error');
      }
    });
  });

  visualForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!visualResultsEl || isAnalyzingPhoto) return;
    if (!selectedPhotoPayload?.base64DataUrl) {
      setVisualStatus('Choose a valid JPEG, PNG, or WebP food photo first.', 'error');
      return;
    }

    isAnalyzingPhoto = true;
    if (visualAnalyzeBtn) {
      visualAnalyzeBtn.disabled = true;
      visualAnalyzeBtn.textContent = 'Analysing Photo...';
    }
    if (visualClearBtn) visualClearBtn.disabled = true;
    setVisualStatus('Analysing food photo against the live Pier 25 menu...', 'info');
    visualResultsEl.innerHTML = '<p class="ai-loading-text">Identifying possible food categories and menu matches...</p>';

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 28000);

    try {
      const res = await apiFetch('/api/ai/visual-search', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: selectedPhotoPayload.base64DataUrl,
          mimeType: selectedPhotoPayload.mimeType,
        }),
      });
      setVisualStatus('Analysis complete. Photo was not stored.', 'success');
      renderVisualMatchCards(res);
      visualResultsEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      let friendlyMsg = err?.message || 'Unable to analyse this photo right now.';
      let heading = 'Unable to Analyse Photo';
      if (err?.name === 'AbortError' || err?.status === 504) {
        heading = 'Analysis Timed Out';
        friendlyMsg = 'Food photo analysis timed out. Please try again with a clearer or smaller JPEG/PNG/WebP photo.';
      } else if (err?.status === 503 || err?.code === 'AI_UNAVAILABLE') {
        heading = 'Food Photo Matching Unavailable';
        friendlyMsg = err?.message || 'Food photo matching is currently unavailable because AI is not configured on the server.';
      } else if (err?.status === 429 || err?.code === 'RATE_LIMITED') {
        heading = 'Too Many Requests';
      }
      setVisualStatus(`${heading}. Photo was not stored.`, 'error');
      visualResultsEl.innerHTML = `
        <div class="ai-vision-card is-error">
          <h4>${escapeHtml(heading)}</h4>
          <p>${escapeHtml(friendlyMsg)}</p>
        </div>
        <p class="ai-photo-disclaimer">${escapeHtml(PHOTO_SAFETY_DISCLAIMER)}</p>
      `;
      visualResultsEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } finally {
      window.clearTimeout(timer);
      isAnalyzingPhoto = false;
      if (visualAnalyzeBtn) {
        visualAnalyzeBtn.disabled = !selectedPhotoPayload;
        visualAnalyzeBtn.textContent = 'Analyse Photo';
      }
      if (visualClearBtn) visualClearBtn.disabled = false;
    }
  });

  chatSwitchVoiceBtn?.addEventListener('click', () => switchTab('voice'));

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-ai-tab')));
  });

  closeBtn?.addEventListener('click', closeDrawer);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (qrOverlay && !qrOverlay.hidden) {
      closeQrOverlay();
      return;
    }
    if (drawer && !drawer.hidden) {
      closeDrawer();
    }
  });

  window.addEventListener('pagehide', () => {
    closeQrOverlay();
    liveVoice.stopSession();
  });

  return {
    openDrawer,
    closeDrawer,
    openQrOverlay,
    closeQrOverlay,
    setActiveTableSeat,
  };
}
