import { createModel, type Model } from 'vosk-browser';
import type { VoiceLanguage } from '../types';

type VoiceField = HTMLInputElement | HTMLTextAreaElement;
type VoiceState = 'idle' | 'preparing' | 'recording' | 'transcribing';

const MAX_RECORDING_MS = 120_000;
const MODEL_URLS: Record<VoiceLanguage, string> = {
  en: 'voice-model://en/model.tar.gz',
  ru: 'voice-model://ru/model.tar.gz',
};

let loadedModel: { language: VoiceLanguage; model: Model } | null = null;

async function loadVoskModel(language: VoiceLanguage): Promise<Model> {
  if (loadedModel?.language === language) return loadedModel.model;
  const result = await window.voice.prepareModel(language);
  if (!result.ok) throw new Error(result.error);

  loadedModel?.model.terminate();
  loadedModel = null;
  const model = await createModel(MODEL_URLS[language], -1);
  loadedModel = { language, model };
  return model;
}

async function transcribeWithVosk(
  samples: Float32Array,
  language: VoiceLanguage
): Promise<string> {
  const model = await loadVoskModel(language);
  const recognizer = new model.KaldiRecognizer(16_000);
  type Update =
    | { kind: 'result'; text: string }
    | { kind: 'partial' }
    | { kind: 'error'; error: string };
  const updates: Update[] = [];
  const waiters: Array<(update: Update) => void> = [];
  const publish = (update: Update): void => {
    const waiter = waiters.shift();
    if (waiter) waiter(update);
    else updates.push(update);
  };
  const nextUpdate = (): Promise<Update> => {
    const update = updates.shift();
    if (update) {
      return update.kind === 'error'
        ? Promise.reject(new Error(update.error))
        : Promise.resolve(update);
    }
    return new Promise((resolve, reject) => {
      let timeout: number;
      const waiter = (next: Update): void => {
        window.clearTimeout(timeout);
        if (next.kind === 'error') reject(new Error(next.error));
        else resolve(next);
      };
      timeout = window.setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error('Vosk transcription timed out. Try a shorter recording.'));
      }, 30_000);
      waiters.push(waiter);
    });
  };
  recognizer.on('result', (message) => {
    if (message.event === 'result') publish({ kind: 'result', text: message.result.text });
  });
  recognizer.on('partialresult', (message) => {
    if (message.event === 'partialresult') publish({ kind: 'partial' });
  });
  recognizer.on('error', (message) => {
    if (message.event === 'error') publish({ kind: 'error', error: message.error });
  });

  const segments: string[] = [];
  try {
    const chunkSize = 16_000;
    for (let offset = 0; offset < samples.length; offset += chunkSize) {
      const response = nextUpdate();
      recognizer.acceptWaveformFloat(samples.subarray(offset, offset + chunkSize), 16_000);
      const update = await response;
      if (update.kind === 'result' && update.text.trim()) segments.push(update.text.trim());
    }

    const finalResponse = nextUpdate();
    recognizer.retrieveFinalResult();
    const finalUpdate = await finalResponse;
    if (finalUpdate.kind === 'result' && finalUpdate.text.trim()) {
      segments.push(finalUpdate.text.trim());
    }
  } finally {
    recognizer.remove();
  }

  const transcript = segments.join(' ').replace(/\s+/g, ' ').trim();
  if (!transcript || !/[\p{L}\p{N}]/u.test(transcript)) {
    throw new Error('No speech was recognized. Check microphone input and try again.');
  }
  return transcript;
}

function isVoiceField(element: EventTarget | null): element is VoiceField {
  if (element instanceof HTMLTextAreaElement) {
    return !element.disabled && !element.readOnly;
  }
  if (!(element instanceof HTMLInputElement) || element.disabled || element.readOnly) {
    return false;
  }
  return ['text', 'search', 'url', 'email', 'tel'].includes(element.type);
}

function microphoneErrorMessage(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'SecurityError': {
        const reason = err.message.trim().slice(0, 200);
        return `Microphone access was denied${reason ? `: ${reason}` : ''}. Check the app permission and try again.`;
      }
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'No microphone was found. Connect a microphone and try again.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'The microphone is unavailable or in use by another app. Check your microphone and try again.';
      case 'OverconstrainedError':
        return 'The microphone does not support the requested audio settings.';
    }
  }
  return err instanceof Error ? err.message : 'Could not start voice input.';
}

function createMicIcon(recording: boolean, busy: boolean): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  if (busy) {
    const spinner = document.createElementNS(namespace, 'circle');
    spinner.setAttribute('cx', '12');
    spinner.setAttribute('cy', '12');
    spinner.setAttribute('r', '9');
    spinner.setAttribute('stroke-dasharray', '36 24');
    spinner.classList.add('animate-spin');
    svg.append(spinner);
  } else if (recording) {
    const stop = document.createElementNS(namespace, 'rect');
    stop.setAttribute('x', '6');
    stop.setAttribute('y', '6');
    stop.setAttribute('width', '12');
    stop.setAttribute('height', '12');
    stop.setAttribute('rx', '2');
    svg.append(stop);
  } else {
    const mic = document.createElementNS(namespace, 'rect');
    mic.setAttribute('x', '9');
    mic.setAttribute('y', '2');
    mic.setAttribute('width', '6');
    mic.setAttribute('height', '12');
    mic.setAttribute('rx', '3');
    const stand = document.createElementNS(namespace, 'path');
    stand.setAttribute('d', 'M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8');
    svg.append(mic, stand);
  }
  return svg;
}

async function decodeRecording(blob: Blob): Promise<Float32Array> {
  const audioContext = new AudioContext();
  try {
    const audio = await audioContext.decodeAudioData(await blob.arrayBuffer());
    const outputLength = Math.ceil((audio.length * 16_000) / audio.sampleRate);
    if (outputLength === 0) throw new Error('The recording contains no audio.');

    const offlineContext = new OfflineAudioContext(1, outputLength, 16_000);
    const source = offlineContext.createBufferSource();
    source.buffer = audio;
    source.connect(offlineContext.destination);
    source.start();
    const result = await offlineContext.startRendering();
    return result.getChannelData(0).slice();
  } finally {
    await audioContext.close();
  }
}

function insertTranscript(field: VoiceField, text: string): void {
  if (!field.isConnected || field.disabled || field.readOnly) {
    throw new Error('The original text field is no longer available.');
  }

  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  field.value = `${field.value.slice(0, start)}${text}${field.value.slice(end)}`;
  if (field.type !== 'email') {
    const cursor = start + text.length;
    field.setSelectionRange(cursor, cursor);
  }
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
}

export function initializeVoiceInput(): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className =
    'fixed z-[80] hidden h-7 w-7 items-center justify-center rounded-full border border-base-600 bg-base-800 text-brand-light shadow-lg transition hover:bg-base-700 focus:outline-none focus:ring-2 focus:ring-brand';
  button.setAttribute('aria-label', 'Start voice input');

  const languageSelect = document.createElement('select');
  languageSelect.className =
    'fixed z-[80] hidden h-7 w-9 rounded-full border border-base-600 bg-base-800 px-1 text-[10px] font-semibold text-slate-200 shadow-lg focus:outline-none focus:ring-2 focus:ring-brand';
  languageSelect.setAttribute('aria-label', 'Voice input language');
  languageSelect.title = 'Voice input language';
  languageSelect.add(new Option('EN', 'en'));
  languageSelect.add(new Option('RU', 'ru'));
  const savedLanguage = localStorage.getItem('voice-input-language');
  let selectedLanguage: VoiceLanguage = savedLanguage === 'ru' ? 'ru' : 'en';
  languageSelect.value = selectedLanguage;

  const status = document.createElement('div');
  status.className =
    'fixed z-[81] hidden max-w-[320px] items-center gap-3 rounded-lg border border-base-600 bg-base-800 px-3 py-2 text-xs text-slate-200 shadow-xl';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const statusMessage = document.createElement('span');
  statusMessage.className = 'min-w-0 flex-1';
  const waveform = document.createElement('canvas');
  waveform.width = 112;
  waveform.height = 28;
  waveform.className = 'hidden h-7 w-28 shrink-0';
  waveform.setAttribute('role', 'img');
  waveform.setAttribute('aria-label', 'Live microphone input level');
  const waveformContext = waveform.getContext('2d');
  status.append(statusMessage, waveform);
  document.body.append(languageSelect, button, status);

  let target: VoiceField | null = null;
  let state: VoiceState = 'idle';
  let recorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let waveformFrame: number | null = null;
  let chunks: BlobPart[] = [];
  let stopTimer: number | null = null;
  let recordingFailed = false;
  let modelReadyLanguage: VoiceLanguage | null = null;
  const originalPadding = new WeakMap<VoiceField, string>();
  const searchClearButton = document.getElementById('search-clear') as HTMLButtonElement | null;

  const restoreTargetStyle = (field: VoiceField): void => {
    field.style.paddingRight = originalPadding.get(field) ?? '';
    if (field.id === 'search-input' && searchClearButton) {
      searchClearButton.style.right = '';
    }
  };

  const setTarget = (field: VoiceField | null): void => {
    if (target && target !== field) restoreTargetStyle(target);
    target = field;
    if (field) {
      if (!originalPadding.has(field)) originalPadding.set(field, field.style.paddingRight);
      field.style.paddingRight = '6rem';
      if (field.id === 'search-input' && searchClearButton) {
        searchClearButton.style.right = '4.75rem';
      }
    }
  };

  const render = (): void => {
    const busy = state === 'preparing' || state === 'transcribing';
    const visible = Boolean(target?.isConnected);
    button.classList.toggle('hidden', !visible);
    button.classList.toggle('flex', visible);
    button.classList.toggle('text-red-400', state === 'recording');
    button.classList.toggle('text-brand-light', state !== 'recording');
    button.disabled = busy || !visible;
    languageSelect.classList.toggle('hidden', !visible);
    languageSelect.classList.toggle('flex', visible);
    languageSelect.disabled = busy || state === 'recording';
    button.title =
      state === 'recording'
        ? 'Stop recording'
        : state === 'preparing'
        ? 'Preparing Vosk model'
        : state === 'transcribing'
        ? 'Transcribing locally…'
        : 'Start voice input';
    button.setAttribute('aria-label', button.title);
    button.replaceChildren(createMicIcon(state === 'recording', busy));
    waveform.classList.toggle('hidden', state !== 'recording' || !analyser);
    if (!visible) status.classList.add('hidden');
    position();
  };

  const position = (): void => {
    if (!target?.isConnected) return;
    const rect = target.getBoundingClientRect();
    const top =
      target instanceof HTMLTextAreaElement
        ? rect.bottom - 30
        : rect.top + (rect.height - 28) / 2;
    languageSelect.style.left = `${Math.max(4, Math.min(window.innerWidth - 44, rect.right - 72))}px`;
    languageSelect.style.top = `${Math.max(4, Math.min(window.innerHeight - 32, top))}px`;
    button.style.left = `${Math.max(4, Math.min(window.innerWidth - 32, rect.right - 30))}px`;
    button.style.top = `${Math.max(4, Math.min(window.innerHeight - 32, top))}px`;
    status.style.left = `${Math.max(8, Math.min(window.innerWidth - 328, rect.left))}px`;
    status.style.top = `${rect.top >= 42 ? rect.top - 38 : rect.bottom + 4}px`;
  };

  const setStatus = (message: string, isError = false): void => {
    statusMessage.textContent = message;
    status.classList.toggle('hidden', !message);
    status.classList.toggle('flex', Boolean(message));
    status.classList.toggle('text-red-300', isError);
    status.classList.toggle('text-slate-200', !isError);
    position();
  };

  const drawWaveform = (): void => {
    if (!analyser || !waveformContext || state !== 'recording') return;
    const samples = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(samples);
    waveformContext.clearRect(0, 0, waveform.width, waveform.height);
    waveformContext.beginPath();
    waveformContext.lineWidth = 1.5;
    waveformContext.strokeStyle = '#a78bfa';
    for (let i = 0; i < samples.length; i += 1) {
      const x = (i / (samples.length - 1)) * waveform.width;
      const y =
        waveform.height / 2 +
        ((samples[i] - 128) / 128) * waveform.height * 1.8;
      if (i === 0) waveformContext.moveTo(x, y);
      else waveformContext.lineTo(x, y);
    }
    waveformContext.stroke();
    waveformFrame = window.requestAnimationFrame(drawWaveform);
  };

  const prepareWaveformContext = (): void => {
    if (!waveformContext || audioContext) return;
    try {
      audioContext = new AudioContext();
      void audioContext.resume().catch((err: unknown) => {
        console.error('Could not resume the microphone waveform audio context:', err);
      });
    } catch (err) {
      console.error('Could not create the microphone waveform audio context:', err);
    }
  };

  const startWaveform = (stream: MediaStream): boolean => {
    if (!waveformContext || !audioContext) return false;
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    const silentOutput = audioContext.createGain();
    silentOutput.gain.value = 0;
    analyser.connect(silentOutput);
    silentOutput.connect(audioContext.destination);
    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch((err: unknown) => {
        console.error('Could not resume the microphone waveform audio context:', err);
      });
    }
    return true;
  };

  const releaseMicrophone = (): void => {
    if (stopTimer !== null) {
      window.clearTimeout(stopTimer);
      stopTimer = null;
    }
    if (waveformFrame !== null) {
      window.cancelAnimationFrame(waveformFrame);
      waveformFrame = null;
    }
    analyser = null;
    if (audioContext) {
      const context = audioContext;
      audioContext = null;
      void context.close().catch((err: unknown) => {
        console.error('Could not close the microphone waveform audio context:', err);
      });
    }
    mediaStream?.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  };

  const transcribeRecording = async (
    blob: Blob,
    destination: VoiceField,
    language: VoiceLanguage
  ): Promise<void> => {
    state = 'transcribing';
    setStatus(`Transcribing ${language === 'en' ? 'English' : 'Russian'} locally…`);
    render();
    try {
      const samples = await decodeRecording(blob);
      const transcript = await transcribeWithVosk(samples, language);
      insertTranscript(destination, transcript);
      setStatus('');
    } catch (err) {
      console.error('Voice transcription failed:', err);
      setStatus(err instanceof Error ? err.message : 'Voice transcription failed.', true);
    } finally {
      state = 'idle';
      recorder = null;
      chunks = [];
      if (isVoiceField(document.activeElement)) {
        setTarget(document.activeElement);
      } else if (document.activeElement !== button) {
        setTarget(null);
      }
      render();
    }
  };

  const stopRecording = (): void => {
    if (!recorder || recorder.state === 'inactive') return;
    if (stopTimer !== null) {
      window.clearTimeout(stopTimer);
      stopTimer = null;
    }
    setStatus('Finishing recording…');
    recorder.stop();
  };

  const startRecording = async (): Promise<void> => {
    if (!target || state !== 'idle') return;
    const destination = target;
    const language = selectedLanguage;
    state = 'preparing';
    setStatus(
      modelReadyLanguage === language
        ? 'Requesting microphone access…'
        : `Preparing local ${language === 'en' ? 'English' : 'Russian'} Vosk model…`
    );
    render();

    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('This system does not support microphone recording in the app.');
      }
      prepareWaveformContext();
      await loadVoskModel(language);
      modelReadyLanguage = language;
      if (target !== destination || !destination.isConnected) {
        state = 'idle';
        setStatus('');
        render();
        return;
      }

      setStatus('Requesting microphone access…');
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (target !== destination || !destination.isConnected) {
        releaseMicrophone();
        state = 'idle';
        setStatus('');
        render();
        return;
      }

      const audioTracks = mediaStream.getAudioTracks();
      if (audioTracks.length === 0 || audioTracks.every((track) => track.readyState !== 'live')) {
        throw new Error('No active microphone input was found. Check your microphone connection and permissions.');
      }

      let waveformReady = false;
      try {
        waveformReady = startWaveform(mediaStream);
      } catch (err) {
        analyser = null;
        console.error('Could not initialize the microphone waveform:', err);
      }
      const activeRecorder = new MediaRecorder(mediaStream);
      recorder = activeRecorder;
      chunks = [];
      recordingFailed = false;
      activeRecorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      });
      activeRecorder.addEventListener(
        'stop',
        () => {
          releaseMicrophone();
          if (recordingFailed) return;
          const blob = new Blob(chunks, { type: activeRecorder.mimeType });
          void transcribeRecording(blob, destination, language);
        },
        { once: true }
      );
      activeRecorder.addEventListener(
        'error',
        () => {
          recordingFailed = true;
          releaseMicrophone();
          state = 'idle';
          recorder = null;
          setStatus('Microphone recording failed. Check your microphone and try again.', true);
          render();
        },
        { once: true }
      );
      activeRecorder.start();
      state = 'recording';
      setStatus(
        waveformReady
          ? 'Recording… click the microphone again to stop.'
          : 'Recording… live waveform is unavailable.'
      );
      waveformFrame = window.requestAnimationFrame(drawWaveform);
      stopTimer = window.setTimeout(stopRecording, MAX_RECORDING_MS);
      render();
    } catch (err) {
      releaseMicrophone();
      state = 'idle';
      recorder = null;
      console.error('Could not start voice input:', err);
      setStatus(microphoneErrorMessage(err), true);
      render();
    }
  };

  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    if (state === 'recording') stopRecording();
    else void startRecording();
  });

  languageSelect.addEventListener('change', () => {
    if (languageSelect.value !== 'en' && languageSelect.value !== 'ru') return;
    selectedLanguage = languageSelect.value;
    localStorage.setItem('voice-input-language', selectedLanguage);
    modelReadyLanguage = null;
  });

  document.addEventListener('focusin', (event) => {
    const field = isVoiceField(event.target) ? event.target : null;
    if (!field) {
      if (event.target !== button && event.target !== languageSelect) {
        if (state === 'recording') stopRecording();
        if (state === 'idle' || state === 'preparing') setTarget(null);
      }
      render();
      return;
    }
    if (state === 'recording' && target !== field) stopRecording();
    setTarget(field);
    render();
  });

  document.addEventListener('focusout', () => {
    window.requestAnimationFrame(() => {
      if (
        document.activeElement === button ||
        document.activeElement === languageSelect ||
        isVoiceField(document.activeElement)
      ) return;
      if (state === 'recording') stopRecording();
      if (state === 'idle' || state === 'preparing') setTarget(null);
      render();
    });
  });

  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  window.addEventListener(
    'beforeunload',
    () => {
      releaseMicrophone();
      loadedModel?.model.terminate();
      loadedModel = null;
    },
    { once: true }
  );

  window.voice.onModelDownloadProgress(({ language, received, total }) => {
    if (state !== 'preparing' || language !== selectedLanguage) return;
    const percent = total ? Math.floor((received / total) * 100) : null;
    const languageName = language === 'en' ? 'English' : 'Russian';
    setStatus(
      percent === null
        ? `Downloading ${languageName} Vosk model (${Math.floor(received / 1_000_000)} MB)…`
        : `Downloading ${languageName} Vosk model… ${percent}%`
    );
  });
}
