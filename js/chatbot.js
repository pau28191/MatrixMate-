(function (root) {
  'use strict';
  const launcher = document.getElementById('matiLauncher');
  const panel = document.getElementById('chatPanel');
  const closeButton = document.getElementById('chatClose');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('chatInput');
  const sendButton = document.getElementById('sendChat');
  const messagesEl = document.getElementById('chatMessages');
  const statusEl = document.getElementById('chatStatus');
  const connectionNote = document.getElementById('chatConnectionNote');
  const conversation = [];
  let isSending = false;
  let lastQuestion = '';
  let typingRow = null;

  function open() {
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    launcher.classList.add('open');
    launcher.setAttribute('aria-expanded', 'true');
    input.focus();
    updateConnectivity();
  }

  function close() {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    launcher.classList.remove('open');
    launcher.setAttribute('aria-expanded', 'false');
  }

  function updateConnectivity() {
    const online = navigator.onLine !== false;
    statusEl.classList.toggle('online', online);
    statusEl.classList.toggle('offline', !online);
    statusEl.lastChild.textContent = online ? ' Internet available' : ' Offline';
    if (!online) connectionNote.textContent = 'You appear to be offline. Connect to the internet to chat with Mati; the calculator still works.';
    else if (!connectionNote.dataset.serviceError) connectionNote.textContent = 'Mati needs an internet connection and a configured AI service. Your calculator works offline.';
  }

  function scrollToBottom() { messagesEl.scrollTop = messagesEl.scrollHeight; }

  function addMessage(role, text, options = {}) {
    const row = document.createElement('div');
    row.className = `chat-message-row ${role === 'user' ? 'user-row' : 'assistant-row'}`;
    if (role !== 'user') {
      const avatar = document.createElement('span');
      avatar.className = 'chat-avatar';
      avatar.textContent = 'm';
      row.appendChild(avatar);
    }
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${role === 'user' ? 'user-bubble' : 'assistant-bubble'}`;
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    bubble.appendChild(paragraph);
    if (options.error) paragraph.classList.add('chat-error');
    const time = document.createElement('span');
    time.className = 'message-time';
    time.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    bubble.appendChild(time);
    if (options.retry) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'retry-button';
      retry.textContent = '↻ Retry';
      retry.addEventListener('click', () => send(lastQuestion));
      bubble.appendChild(retry);
    }
    row.appendChild(bubble);
    messagesEl.appendChild(row);
    scrollToBottom();
    return row;
  }

  function showTyping() {
    typingRow = document.createElement('div');
    typingRow.className = 'chat-message-row assistant-row';
    typingRow.innerHTML = '<span class="chat-avatar">m</span><div class="chat-bubble assistant-bubble"><strong>Mati is thinking</strong><div class="typing-dots" aria-label="Mati is typing"><i></i><i></i><i></i></div></div>';
    messagesEl.appendChild(typingRow);
    scrollToBottom();
  }

  function removeTyping() {
    if (typingRow && typingRow.parentNode) typingRow.parentNode.removeChild(typingRow);
    typingRow = null;
  }

  function setMascotMood(mood) {
    document.querySelectorAll('.launcher-mascot').forEach((item) => {
      item.classList.remove('thinking', 'happy', 'sad');
      if (mood) item.classList.add(mood);
    });
  }

  async function send(rawText) {
    const text = String(rawText || '').trim();
    if (!text || isSending) return;
    if (text.length > 4000) {
      addMessage('assistant', 'That message is a little long. Please keep it under 4,000 characters.', { error: true });
      return;
    }
    open();
    if (!navigator.onLine) {
      addMessage('user', text);
      lastQuestion = text;
      addMessage('assistant', 'It looks like you are offline. Please reconnect to the internet, then tap Retry. Your matrix calculations are still available!', { error: true, retry: true });
      return;
    }

    lastQuestion = text;
    addMessage('user', text);
    const previousTurn = conversation[conversation.length - 1];
    if (!(previousTurn && previousTurn.role === 'user' && previousTurn.content === text)) {
      conversation.push({ role: 'user', content: text });
    }
    while (conversation.length > 24) conversation.shift();
    input.value = '';
    input.style.height = 'auto';
    isSending = true;
    sendButton.disabled = true;
    setMascotMood('thinking');
    showTyping();

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: conversation.slice(-12) })
      });
      let data = {};
      try { data = await response.json(); } catch (_) { data = {}; }
      if (!response.ok) {
        const error = data && typeof data.error === 'string' ? data.error : 'Mati is temporarily unavailable. Please try again.';
        connectionNote.textContent = error;
        connectionNote.dataset.serviceError = 'true';
        removeTyping();
        addMessage('assistant', error, { error: true, retry: true });
        setMascotMood('sad');
        if (window.MatrixSounds) MatrixSounds.play('error');
        return;
      }
      if (!data || typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('Mati returned an empty reply. Please try again.');
      conversation.push({ role: 'assistant', content: data.reply });
      removeTyping();
      addMessage('assistant', data.reply);
      connectionNote.textContent = 'Connected to the AI Math Companion. Ask a follow-up whenever you are ready.';
      delete connectionNote.dataset.serviceError;
      setMascotMood('happy');
      if (window.MatrixSounds) MatrixSounds.play('message');
    } catch (error) {
      removeTyping();
      const message = !navigator.onLine
        ? 'Your internet connection was interrupted. Reconnect, then tap Retry.'
        : (error && error.message && error.message.includes('empty reply') ? error.message : 'I could not reach the AI service. Check your connection or try again in a moment.');
      connectionNote.textContent = message;
      connectionNote.dataset.serviceError = 'true';
      addMessage('assistant', message, { error: true, retry: true });
      setMascotMood('sad');
      if (window.MatrixSounds) MatrixSounds.play('error');
    } finally {
      isSending = false;
      sendButton.disabled = false;
      input.focus();
      setTimeout(() => setMascotMood(''), 1400);
    }
  }

  if (launcher) launcher.addEventListener('click', () => panel.classList.contains('open') ? close() : open());
  if (closeButton) closeButton.addEventListener('click', close);
  if (form) form.addEventListener('submit', (event) => { event.preventDefault(); send(input.value); });
  if (input) {
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 100)}px`; });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(input.value); }
    });
  }
  document.querySelectorAll('.chat-suggestions [data-prompt]').forEach((button) => button.addEventListener('click', () => send(button.dataset.prompt)));
  window.addEventListener('online', updateConnectivity);
  window.addEventListener('offline', updateConnectivity);
  updateConnectivity();

  root.MatrixChat = {
    open,
    close,
    sendPrompt: (text) => send(text),
    focusInput: (text) => { open(); input.value = text || ''; input.focus(); }
  };
})(window);
