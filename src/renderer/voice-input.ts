type VoiceField = HTMLInputElement | HTMLTextAreaElement;
type VoiceState = 'idle' | 'preparing' | 'recording' | 'transcribing';

const MAX_RECORDING_MS = 120_000;

function isVoiceField(element: EventTarget | null): element is VoiceField {
  if (element instanceof HTMLTextAreaElement) {
    return !element.disabled && !element.readOnly;
  }
  if (!(element instanceof HTMLInputElement) || element.disabled || element.readOnly) {
    return false;
  }
  return ['text', 'search', 'url', 'email', 'tel'].includes(element.type);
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

  const status = document.createElement('div');
  status.className =
    'fixed z-[81] hidden max-w-[320px] rounded-lg border border-base-600 bg-base-800 px-3 py-2 text-xs text-slate-200 shadow-xl';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  document.body.append(button, status);

  let target: VoiceField | null = null;
  let state: VoiceState = 'idle';
  let recorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let chunks: BlobPart[] = [];
  let stopTimer: number | null = null;
  let recordingFailed = false;
  let modelReady = false;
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
      field.style.paddingRight = '2.75rem';
      if (field.id === 'search-input' && searchClearButton) {
        searchClearButton.style.right = '2.5rem';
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
    button.title =
      state === 'recording'
        ? 'Stop recording'
        : state === 'preparing'
        ? 'Preparing local Whisper model'
        : state === 'transcribing'
        ? 'Transcribing locally…'
        : 'Start voice input';
    button.setAttribute('aria-label', button.title);
    button.replaceChildren(createMicIcon(state === 'recording', busy));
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
    button.style.left = `${Math.max(4, Math.min(window.innerWidth - 32, rect.right - 30))}px`;
    button.style.top = `${Math.max(4, Math.min(window.innerHeight - 32, top))}px`;
    status.style.left = `${Math.max(8, Math.min(window.innerWidth - 328, rect.left))}px`;
    status.style.top = `${rect.top >= 42 ? rect.top - 38 : rect.bottom + 4}px`;
  };

  const setStatus = (message: string, isError = false): void => {
    status.textContent = message;
    status.classList.toggle('hidden', !message);
    status.classList.toggle('text-red-300', isError);
    status.classList.toggle('text-slate-200', !isError);
    position();
  };

  const releaseMicrophone = (): void => {
    if (stopTimer !== null) {
      window.clearTimeout(stopTimer);
      stopTimer = null;
    }
    mediaStream?.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  };

  const transcribeRecording = async (blob: Blob, destination: VoiceField): Promise<void> => {
    state = 'transcribing';
    setStatus('Transcribing locally…');
    render();
    try {
      const samples = await decodeRecording(blob);
      const result = await window.voice.transcribe(samples);
      if (!result.ok) throw new Error(result.error);
      insertTranscript(destination, result.text);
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
    state = 'preparing';
    setStatus(
      modelReady
        ? 'Requesting microphone access…'
        : 'Preparing local Whisper model…'
    );
    render();

    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('This system does not support microphone recording in the app.');
      }
      if (!modelReady) {
        const modelResult = await window.voice.prepareModel();
        if (!modelResult.ok) throw new Error(modelResult.error);
        modelReady = true;
      }
      if (target !== destination || !destination.isConnected) {
        state = 'idle';
        setStatus('');
        render();
        return;
      }

      setStatus('Requesting microphone access…');
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (target !== destination || !destination.isConnected) {
        releaseMicrophone();
        state = 'idle';
        setStatus('');
        render();
        return;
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
          void transcribeRecording(blob, destination);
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
      setStatus('Recording… click the microphone again to stop.');
      stopTimer = window.setTimeout(stopRecording, MAX_RECORDING_MS);
      render();
    } catch (err) {
      releaseMicrophone();
      state = 'idle';
      recorder = null;
      console.error('Could not start voice input:', err);
      setStatus(err instanceof Error ? err.message : 'Could not start voice input.', true);
      render();
    }
  };

  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    if (state === 'recording') stopRecording();
    else void startRecording();
  });

  document.addEventListener('focusin', (event) => {
    const field = isVoiceField(event.target) ? event.target : null;
    if (!field) {
      if (event.target !== button) {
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
      if (document.activeElement === button || isVoiceField(document.activeElement)) return;
      if (state === 'recording') stopRecording();
      if (state === 'idle' || state === 'preparing') setTarget(null);
      render();
    });
  });

  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  window.addEventListener('beforeunload', releaseMicrophone, { once: true });

  window.voice.onModelDownloadProgress(({ received, total }) => {
    if (state !== 'preparing') return;
    const percent = total ? Math.floor((received / total) * 100) : null;
    setStatus(
      percent === null
        ? `Downloading Whisper model (${Math.floor(received / 1_000_000)} MB)…`
        : `Downloading Whisper model… ${percent}%`
    );
  });
}
