"use strict";

import { readAudioMetadata } from './meme-music-player-metadata.js';

const _toyRoot = new URL('./', import.meta.url).href;
const CSS_URL = new URL('meme-music-player.css', _toyRoot).href;
const ICON_URL = new URL('meme-music-player-icon.png', _toyRoot).href;
const SUPPORTED_EXTENSIONS = /\.(mp3|wav|ogg|flac)$/i;

let _styleEl = null;
let _wrapper = null;
let _playerPanel = null;
let _killSelf = null;
let _events = null;
let _audio = null;
let _artwork = null;
let _status = null;
let _title = null;
let _artist = null;
let _album = null;
let _queueList = null;
let _playButton = null;
let _miniPlayButton = null;
let _miniTitle = null;
let _minimizeButton = null;
let _seekInput = null;
let _currentTime = null;
let _duration = null;
let _volumeInput = null;
let _muteButton = null;
let _previousButton = null;
let _nextButton = null;
let _stopButton = null;
let _loopButton = null;
let _files = [];
let _currentIndex = -1;
let _trackRequest = 0;
let _playbackMessageRequest = -1;
let _audioUrl = null;
let _artUrl = null;

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function injectCSS() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = CSS_URL;
  link.dataset.memeMusicPlayerCss = '1';
  document.head.appendChild(link);
  _styleEl = link;
}

function showStatus(message) {
  if (_status) _status.textContent = message;
}

function releaseAudioUrl() {
  if (_audioUrl) {
    URL.revokeObjectURL(_audioUrl);
    _audioUrl = null;
  }
}

function setArtwork(picture) {
  if (_artUrl) {
    URL.revokeObjectURL(_artUrl);
    _artUrl = null;
  }
  if (picture) {
    _artUrl = URL.createObjectURL(new Blob([picture.bytes], { type: picture.mime }));
    _artwork.src = _artUrl;
  } else {
    _artwork.src = ICON_URL;
  }
}

function renderQueue() {
  _queueList.replaceChildren();
  _files.forEach((file, index) => {
    const item = makeElement('button', 'mmp-queue-item', file.name);
    item.type = 'button';
    item.title = `Play ${file.name}`;
    item.classList.toggle('is-current', index === _currentIndex);
    item.setAttribute('aria-current', index === _currentIndex ? 'true' : 'false');
    item.addEventListener('click', () => playTrack(index), { signal: _events.signal });
    _queueList.appendChild(item);
  });
  updateAudioControls();
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function updateAudioControls() {
  if (!_audio) return;
  const duration = Number.isFinite(_audio.duration) ? _audio.duration : 0;
  const progress = duration ? (_audio.currentTime / duration) * 1000 : 0;
  _playButton.textContent = _audio.paused ? '▶' : '⏸';
  _miniPlayButton.textContent = _playButton.textContent;
  _playButton.title = _audio.paused ? 'Play' : 'Pause';
  _playButton.setAttribute('aria-label', _playButton.title);
  _miniPlayButton.title = _playButton.title;
  _miniPlayButton.setAttribute('aria-label', _playButton.title);
  _miniTitle.textContent = _currentIndex === -1 ? 'Nothing playing' : _title.textContent;
  _seekInput.value = String(progress);
  _seekInput.style.setProperty('--mmp-progress', `${progress / 10}%`);
  _seekInput.disabled = duration === 0;
  _currentTime.textContent = formatTime(_audio.currentTime);
  _duration.textContent = formatTime(duration);
  const muted = _audio.muted || _audio.volume === 0;
  _muteButton.textContent = muted ? '🔇' : '🔊';
  _muteButton.title = muted ? 'Unmute' : 'Mute';
  _muteButton.setAttribute('aria-label', _muteButton.title);
  _volumeInput.value = String(_audio.volume);
  _volumeInput.style.setProperty('--mmp-progress', `${_audio.volume * 100}%`);
  _playButton.disabled = _currentIndex === -1;
  _previousButton.disabled = _currentIndex <= 0;
  _nextButton.disabled = _currentIndex < 0 || _currentIndex >= _files.length - 1;
  _stopButton.disabled = _currentIndex === -1;
  _loopButton.classList.toggle('is-looping', _audio.loop);
  _loopButton.title = _audio.loop ? 'Stop looping track' : 'Loop track';
  _loopButton.setAttribute('aria-label', _loopButton.title);
  _loopButton.setAttribute('aria-pressed', String(_audio.loop));
  _loopButton.disabled = _currentIndex === -1;
}

function togglePlayback() {
  if (_audio.paused) {
    _audio.play().catch(() => showStatus('Playback could not start. Press play to try again.'));
  } else {
    _audio.pause();
  }
}

function setMinimized(minimized) {
  _wrapper.classList.toggle('is-minimized', minimized);
  _playerPanel.style.left = '';
  _playerPanel.style.top = '';
  _playerPanel.style.right = '';
  _playerPanel.style.bottom = '';
  _playerPanel.style.transform = '';
  _minimizeButton.textContent = minimized ? '□' : '—';
  _minimizeButton.title = minimized ? 'Restore player' : 'Minimize player';
  _minimizeButton.setAttribute('aria-label', _minimizeButton.title);
}

function makeDraggable(handle, panel) {
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const bounds = panel.getBoundingClientRect();
    panel.style.left = `${bounds.left}px`;
    panel.style.top = `${bounds.top}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.transform = 'none';
    panel.dataset.dragX = String(event.clientX);
    panel.dataset.dragY = String(event.clientY);
    panel.dataset.dragLeft = String(bounds.left);
    panel.dataset.dragTop = String(bounds.top);
    handle.classList.add('is-dragging');
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  }, { signal: _events.signal });
  handle.addEventListener('pointermove', event => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    const left = Number(panel.dataset.dragLeft) + event.clientX - Number(panel.dataset.dragX);
    const top = Number(panel.dataset.dragTop) + event.clientY - Number(panel.dataset.dragY);
    panel.style.left = `${Math.max(0, Math.min(Math.max(0, window.innerWidth - panel.offsetWidth), left))}px`;
    panel.style.top = `${Math.max(0, Math.min(Math.max(0, window.innerHeight - panel.offsetHeight), top))}px`;
  }, { signal: _events.signal });
  const stopDragging = event => {
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    handle.classList.remove('is-dragging');
  };
  handle.addEventListener('pointerup', stopDragging, { signal: _events.signal });
  handle.addEventListener('pointercancel', stopDragging, { signal: _events.signal });
}

function stopAndClear() {
  ++_trackRequest;
  _playbackMessageRequest = -1;
  _audio.pause();
  _audio.loop = false;
  _audio.removeAttribute('src');
  _audio.load();
  releaseAudioUrl();
  _files = [];
  _currentIndex = -1;
  _title.textContent = 'No track loaded';
  _artist.textContent = '—';
  _album.textContent = '—';
  _artwork.alt = 'Meme Music Player artwork';
  setArtwork(null);
  renderQueue();
  showStatus('Player cleared. Add or drop audio files to start again.');
}

async function playTrack(index) {
  if (index < 0 || index >= _files.length) return;
  _currentIndex = index;
  const request = ++_trackRequest;
  _playbackMessageRequest = -1;
  const file = _files[index];

  _audio.pause();
  releaseAudioUrl();
  _audioUrl = URL.createObjectURL(file);
  _audio.src = _audioUrl;
  _audio.load();
  _title.textContent = file.name.replace(/\.[^.]+$/, '');
  _artist.textContent = 'Unknown artist';
  _album.textContent = 'Unknown album';
  _artwork.alt = `${_title.textContent} album art`;
  setArtwork(null);
  renderQueue();
  showStatus(`Reading tags for ${file.name}…`);

  _audio.play().catch(() => {
    if (request === _trackRequest) {
      _playbackMessageRequest = request;
      showStatus('Track loaded. Press play when you’re ready.');
    }
  });

  try {
    const metadata = await readAudioMetadata(file);
    if (request !== _trackRequest) return;
    _title.textContent = metadata.title || file.name.replace(/\.[^.]+$/, '');
    _artist.textContent = metadata.artist || 'Unknown artist';
    _album.textContent = metadata.album || 'Unknown album';
    updateAudioControls();
    _artwork.alt = `${_title.textContent} album art`;
    setArtwork(metadata.picture);
    if (_playbackMessageRequest !== request) showStatus(`Now loaded · ${file.name}`);
  } catch {
    if (request !== _trackRequest) return;
    if (_playbackMessageRequest !== request) {
      showStatus(`Couldn't read tags for ${file.name}; showing the filename instead.`);
    }
  }
}

function addFiles(fileList) {
  const incoming = Array.from(fileList);
  const supported = incoming.filter(file => SUPPORTED_EXTENSIONS.test(file.name));
  const rejectedCount = incoming.length - supported.length;
  if (rejectedCount) {
    showStatus(`${rejectedCount} unsupported file${rejectedCount === 1 ? '' : 's'} skipped. Choose MP3, WAV, OGG, or FLAC.`);
  } else if (supported.length) {
    showStatus(`${supported.length} track${supported.length === 1 ? '' : 's'} added.`);
  }
  if (!supported.length) return;

  _files.push(...supported);
  renderQueue();
  if (_currentIndex === -1) playTrack(0);
}

function buildPlayer(container) {
  const wrapper = makeElement('div', 'mmp-overlay');
  wrapper.id = 'toy-meme-music-player-wrapper';
  const panel = makeElement('section', 'mmp-player');
  _playerPanel = panel;
  panel.setAttribute('aria-label', 'Meme Music Player');

  const header = makeElement('header', 'mmp-header');
  const heading = makeElement('h1', 'mmp-heading', '🌈 MEME MUSIC PLAYER 🌈');
  const closeButton = makeElement('button', 'mmp-close', '✕');
  closeButton.type = 'button';
  closeButton.title = 'Close music player';
  closeButton.setAttribute('aria-label', 'Close music player');
  closeButton.addEventListener('click', () => {
    if (_killSelf) _killSelf();
    else musicPlayerToy.unmount();
  }, { signal: _events.signal });
  _minimizeButton = makeElement('button', 'mmp-minimize', '—');
  _minimizeButton.type = 'button';
  _minimizeButton.title = 'Minimize player';
  _minimizeButton.setAttribute('aria-label', 'Minimize player');
  _minimizeButton.addEventListener('click', () => setMinimized(true), { signal: _events.signal });
  const headerActions = makeElement('div', 'mmp-header-actions');
  headerActions.append(_minimizeButton, closeButton);
  header.append(heading, headerActions);
  makeDraggable(header, panel);

  const miniBar = makeElement('div', 'mmp-mini-bar');
  _miniTitle = makeElement('span', 'mmp-mini-title', 'Nothing playing');
  _miniPlayButton = makeElement('button', 'mmp-mini-play', '▶');
  _miniPlayButton.type = 'button';
  _miniPlayButton.title = 'Play';
  _miniPlayButton.setAttribute('aria-label', 'Play');
  _miniPlayButton.addEventListener('click', togglePlayback, { signal: _events.signal });
  const restoreButton = makeElement('button', 'mmp-mini-action', '↗');
  restoreButton.type = 'button';
  restoreButton.title = 'Restore player';
  restoreButton.setAttribute('aria-label', 'Restore player');
  restoreButton.addEventListener('click', () => setMinimized(false), { signal: _events.signal });
  const miniCloseButton = makeElement('button', 'mmp-mini-action mmp-mini-close', '✕');
  miniCloseButton.type = 'button';
  miniCloseButton.title = 'Close music player';
  miniCloseButton.setAttribute('aria-label', 'Close music player');
  miniCloseButton.addEventListener('click', () => {
    if (_killSelf) _killSelf();
    else musicPlayerToy.unmount();
  }, { signal: _events.signal });
  miniBar.append(_miniTitle, _miniPlayButton, restoreButton, miniCloseButton);
  makeDraggable(miniBar, panel);

  const dropArea = makeElement('div', 'mmp-drop-area');
  dropArea.setAttribute('aria-label', 'Drop supported audio files here');
  const artFrame = makeElement('div', 'mmp-art-frame');
  _artwork = makeElement('img', 'mmp-artwork');
  _artwork.src = ICON_URL;
  _artwork.alt = 'Meme Music Player artwork';
  artFrame.appendChild(_artwork);

  const details = makeElement('div', 'mmp-details');
  _title = makeElement('h2', 'mmp-title', 'No track loaded');
  _artist = makeElement('p', 'mmp-artist', 'Unknown artist');
  const albumRow = makeElement('p', 'mmp-album');
  albumRow.append(makeElement('span', '', 'Album: '));
  _album = makeElement('span', '', 'Unknown album');
  albumRow.appendChild(_album);
  details.append(_title, _artist, albumRow);

  const controls = makeElement('div', 'mmp-controls');
  _previousButton = makeElement('button', 'mmp-skip', '⏮');
  _previousButton.type = 'button';
  _previousButton.title = 'Previous track';
  _previousButton.setAttribute('aria-label', 'Previous track');
  _previousButton.addEventListener('click', () => {
    if (_currentIndex > 0) playTrack(_currentIndex - 1);
  }, { signal: _events.signal });
  _playButton = makeElement('button', 'mmp-play', '▶');
  _playButton.type = 'button';
  _playButton.title = 'Play';
  _playButton.setAttribute('aria-label', 'Play');
  _playButton.addEventListener('click', togglePlayback, { signal: _events.signal });
  _audio = makeElement('audio', 'mmp-audio');
  _audio.hidden = true;
  _audio.preload = 'metadata';
  _nextButton = makeElement('button', 'mmp-skip', '⏭');
  _nextButton.type = 'button';
  _nextButton.title = 'Next track';
  _nextButton.setAttribute('aria-label', 'Next track');
  _nextButton.addEventListener('click', () => {
    if (_currentIndex + 1 < _files.length) playTrack(_currentIndex + 1);
  }, { signal: _events.signal });
  _stopButton = makeElement('button', 'mmp-stop', '⏹');
  _stopButton.type = 'button';
  _stopButton.title = 'Stop and clear player';
  _stopButton.setAttribute('aria-label', 'Stop and clear player');
  _stopButton.addEventListener('click', stopAndClear, { signal: _events.signal });
  _loopButton = makeElement('button', 'mmp-loop', '🔁');
  _loopButton.type = 'button';
  _loopButton.title = 'Loop track';
  _loopButton.setAttribute('aria-label', 'Loop track');
  _loopButton.setAttribute('aria-pressed', 'false');
  _loopButton.addEventListener('click', () => {
    _audio.loop = !_audio.loop;
    updateAudioControls();
  }, { signal: _events.signal });
  const transport = makeElement('div', 'mmp-transport');
  transport.append(_previousButton, _playButton, _nextButton, _loopButton, _stopButton);
  const progressRow = makeElement('div', 'mmp-progress-row');
  _currentTime = makeElement('span', 'mmp-time', '0:00');
  _seekInput = makeElement('input', 'mmp-range mmp-seek');
  _seekInput.type = 'range';
  _seekInput.min = '0';
  _seekInput.max = '1000';
  _seekInput.value = '0';
  _seekInput.setAttribute('aria-label', 'Seek through track');
  _seekInput.addEventListener('input', () => {
    if (Number.isFinite(_audio.duration)) {
      _audio.currentTime = _audio.duration * Number(_seekInput.value) / 1000;
    }
  }, { signal: _events.signal });
  _duration = makeElement('span', 'mmp-time', '0:00');
  progressRow.append(_currentTime, _seekInput, _duration);
  const volumeRow = makeElement('div', 'mmp-volume-row');
  _muteButton = makeElement('button', 'mmp-mute', '🔊');
  _muteButton.type = 'button';
  _muteButton.title = 'Mute';
  _muteButton.setAttribute('aria-label', 'Mute');
  _muteButton.addEventListener('click', () => {
    const shouldUnmute = _audio.muted || _audio.volume === 0;
    _audio.muted = !shouldUnmute;
    if (shouldUnmute && _audio.volume === 0) _audio.volume = 0.8;
    updateAudioControls();
  }, { signal: _events.signal });
  _volumeInput = makeElement('input', 'mmp-range mmp-volume');
  _volumeInput.type = 'range';
  _volumeInput.min = '0';
  _volumeInput.max = '1';
  _volumeInput.step = '0.01';
  _volumeInput.value = '0.8';
  _volumeInput.setAttribute('aria-label', 'Volume');
  _volumeInput.addEventListener('input', () => {
    _audio.volume = Number(_volumeInput.value);
    _audio.muted = false;
    updateAudioControls();
  }, { signal: _events.signal });
  volumeRow.append(_muteButton, _volumeInput);
  _audio.volume = 0.8;
  controls.append(transport, progressRow, volumeRow, _audio);

  const uploadLabel = makeElement('label', 'mmp-upload', '📂 ADD AUDIO FILES');
  const fileInput = makeElement('input', 'mmp-file-input');
  fileInput.type = 'file';
  fileInput.accept = '.mp3,.wav,.ogg,.flac,audio/mpeg,audio/wav,audio/ogg,audio/flac';
  fileInput.multiple = true;
  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  }, { signal: _events.signal });
  uploadLabel.appendChild(fileInput);

  _status = makeElement('p', 'mmp-status', 'Drop MP3, WAV, OGG, or FLAC files here, or use the button.');
  const queueHeading = makeElement('h3', 'mmp-queue-heading', 'THE CHAOS QUEUE');
  _queueList = makeElement('div', 'mmp-queue');

  wrapper.addEventListener('dragenter', event => {
    event.preventDefault();
    panel.classList.add('is-dragging');
  }, { signal: _events.signal });
  wrapper.addEventListener('dragover', event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    panel.classList.add('is-dragging');
  }, { signal: _events.signal });
  wrapper.addEventListener('dragleave', event => {
    if (!wrapper.contains(event.relatedTarget)) panel.classList.remove('is-dragging');
  }, { signal: _events.signal });
  wrapper.addEventListener('drop', event => {
    event.preventDefault();
    panel.classList.remove('is-dragging');
    addFiles(event.dataTransfer.files);
  }, { signal: _events.signal });

  dropArea.append(artFrame, details, controls, uploadLabel, _status, queueHeading, _queueList);
  panel.append(header, miniBar, dropArea);
  wrapper.appendChild(panel);
  container.appendChild(wrapper);
  _wrapper = wrapper;

  _audio.addEventListener('ended', () => {
    updateAudioControls();
    if (_currentIndex + 1 < _files.length) playTrack(_currentIndex + 1);
    else showStatus('End of the queue. The chaos is temporarily over.');
  }, { signal: _events.signal });
  ['play', 'pause', 'timeupdate', 'loadedmetadata', 'durationchange', 'volumechange'].forEach(type => {
    _audio.addEventListener(type, updateAudioControls, { signal: _events.signal });
  });
  _audio.addEventListener('error', () => {
    if (_currentIndex !== -1) {
      _playbackMessageRequest = _trackRequest;
      showStatus('This file could not be played by the browser.');
    }
  }, { signal: _events.signal });
  updateAudioControls();
}

const musicPlayerToy = {
  id: 'meme-music-player',

  mount(container, killCallback) {
    _killSelf = killCallback || null;
    _events = new AbortController();
    _files = [];
    _currentIndex = -1;
    injectCSS();
    buildPlayer(container);
  },

  unmount() {
    _events?.abort();
    _events = null;
    if (_audio) {
      _audio.pause();
      _audio.removeAttribute('src');
      _audio.load();
    }
    releaseAudioUrl();
    setArtwork(null);
    if (_artUrl) URL.revokeObjectURL(_artUrl);
    _artUrl = null;
    _styleEl?.remove();
    _styleEl = null;
    _wrapper?.remove();
    _wrapper = null;
    _playerPanel = null;
    _killSelf = null;
    _audio = null;
    _artwork = null;
    _status = null;
    _title = null;
    _artist = null;
    _album = null;
    _queueList = null;
    _playButton = null;
    _miniPlayButton = null;
    _miniTitle = null;
    _minimizeButton = null;
    _seekInput = null;
    _currentTime = null;
    _duration = null;
    _volumeInput = null;
    _muteButton = null;
    _previousButton = null;
    _nextButton = null;
    _stopButton = null;
    _loopButton = null;
    _files = [];
    _currentIndex = -1;
    _trackRequest++;
    _playbackMessageRequest = -1;
  },
};

export default musicPlayerToy;
