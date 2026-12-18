import { apiClient } from './apiClient';

let mediaRecorder = null;
// Fragmentos que todavia no se han escrito en disco. La captura arranca antes de que exista la
// sesion (para pedir permisos primero), asi que los primeros fragmentos esperan aqui hasta que se
// llama a attachCaptureSession(); desde ahi cada fragmento se envia al proceso principal, que lo
// anexa al archivo de audio de la sesion.
let pendingChunks = [];
let sinkSessionId = null;
let flushPromise = Promise.resolve();
let flushError = null;
let sourceStreams = [];
let meterAudioContext = null;
let mixAudioContext = null;
let mixDestination = null;
let micGainNode = null;
let systemGainNode = null;
let micSourceNode = null;
let systemSourceNode = null;
let micConnected = false;
let systemConnected = false;
let analyser = null;
let levelTimer = null;
let currentLevel = 0;
let mimeType = 'audio/webm';
let captureMode = '';
let micInputStream = null;
let systemInputStream = null;
let systemDisplayStream = null;
let micMuted = false;
let systemMuted = false;
let isPaused = false;

function stopTracks() {
  sourceStreams.forEach((stream) => {
    stream.getTracks().forEach((track) => track.stop());
  });
  sourceStreams = [];
}

function stopLevelMeter() {
  if (levelTimer) {
    window.clearInterval(levelTimer);
    levelTimer = null;
  }
}

function startLevelMeter(sourceStream) {
  if (typeof window.AudioContext === 'undefined') {
    return;
  }
  const ctx = new window.AudioContext();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(sourceStream);
  const a = ctx.createAnalyser();
  a.fftSize = 1024;
  source.connect(a);
  meterAudioContext = ctx;
  analyser = a;

  const data = new Uint8Array(a.fftSize);
  levelTimer = window.setInterval(() => {
    a.getByteTimeDomainData(data);
    let sumSquares = 0;
    for (let i = 0; i < data.length; i += 1) {
      const normalized = (data[i] - 128) / 128;
      sumSquares += normalized * normalized;
    }
    const rms = Math.sqrt(sumSquares / data.length);
    currentLevel = Math.min(1, rms * 4);
  }, 60);
}

async function combineStreams(mic, systemAudioOnly) {
  const ctx = new window.AudioContext();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  const destination = ctx.createMediaStreamDestination();
  const micSource = ctx.createMediaStreamSource(mic);
  const systemSource = ctx.createMediaStreamSource(systemAudioOnly);
  const micGain = ctx.createGain();
  const systemGain = ctx.createGain();

  micSource.connect(micGain);
  micGain.connect(destination);
  const micIsConnected = true;
  systemSource.connect(systemGain);
  systemGain.connect(destination);
  const systemIsConnected = true;

  return {
    stream: destination.stream,
    context: ctx,
    destination,
    micGain,
    systemGain,
    micSource,
    systemSource,
    micIsConnected,
    systemIsConnected,
  };
}

function createSingleSourcePipeline(sourceStream, kind) {
  const ctx = new window.AudioContext();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  const destination = ctx.createMediaStreamDestination();
  const source = ctx.createMediaStreamSource(sourceStream);
  const gain = ctx.createGain();
  source.connect(gain);
  gain.connect(destination);

  return {
    stream: destination.stream,
    context: ctx,
    destination,
    micGain: kind === 'mic' ? gain : null,
    systemGain: kind === 'system' ? gain : null,
    micSource: kind === 'mic' ? source : null,
    systemSource: kind === 'system' ? source : null,
    micIsConnected: kind === 'mic',
    systemIsConnected: kind === 'system',
  };
}

function connectMicPath() {
  if (!micSourceNode || !micGainNode || !mixDestination || micConnected) return;
  micSourceNode.connect(micGainNode);
  micGainNode.connect(mixDestination);
  micConnected = true;
}

function disconnectMicPath() {
  if (!micSourceNode || !micGainNode || !micConnected) return;
  try {
    micSourceNode.disconnect(micGainNode);
  } catch {
    // ya estaba desconectado
  }
  try {
    micGainNode.disconnect(mixDestination || undefined);
  } catch {
    // ya estaba desconectado
  }
  micConnected = false;
}

function connectSystemPath() {
  if (!systemSourceNode || !systemGainNode || !mixDestination || systemConnected) return;
  systemSourceNode.connect(systemGainNode);
  systemGainNode.connect(mixDestination);
  systemConnected = true;
}

function disconnectSystemPath() {
  if (!systemSourceNode || !systemGainNode || !systemConnected) return;
  try {
    systemSourceNode.disconnect(systemGainNode);
  } catch {
    // ya estaba desconectado
  }
  try {
    systemGainNode.disconnect(mixDestination || undefined);
  } catch {
    // ya estaba desconectado
  }
  systemConnected = false;
}

function resetSink() {
  pendingChunks = [];
  sinkSessionId = null;
  flushPromise = Promise.resolve();
  flushError = null;
}

// Envia los fragmentos pendientes en orden, uno a la vez (el archivo se arma por concatenacion, asi
// que el orden importa). Si un envio falla, el fragmento se queda en la cola y se reintenta con el
// siguiente fragmento o al detener la grabacion, sin perder audio.
function scheduleFlush() {
  flushPromise = flushPromise.then(async () => {
    while (sinkSessionId && pendingChunks.length) {
      const blob = pendingChunks[0];
      try {
        const data = new Uint8Array(await blob.arrayBuffer());
        await apiClient.appendSessionAudioChunk({ sessionId: sinkSessionId, data, mimeType });
        pendingChunks.shift();
        flushError = null;
      } catch (error) {
        flushError = error;
        return;
      }
    }
  });
  return flushPromise;
}

export function attachCaptureSession(sessionId) {
  sinkSessionId = sessionId;
  return scheduleFlush();
}

function getRecorderOptions() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  for (const type of candidates) {
    if (window.MediaRecorder.isTypeSupported(type)) {
      return { mimeType: type };
    }
  }
  return null;
}

export async function startCapture(options) {
  const audioMode = options?.audioMode || 'mic';
  const micDeviceId = options?.micDeviceId || '';
  resetSink();
  currentLevel = 0;
  captureMode = audioMode;
  micInputStream = null;
  systemInputStream = null;
  systemDisplayStream = null;
  micMuted = false;
  systemMuted = false;
  isPaused = false;

  let stream;
  let levelStream;
  mixAudioContext = null;
  mixDestination = null;
  micGainNode = null;
  systemGainNode = null;
  micSourceNode = null;
  systemSourceNode = null;
  micConnected = false;
  systemConnected = false;

  const micConstraints = {
    audio: {
      ...(micDeviceId ? { deviceId: { exact: micDeviceId } } : {}),
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  };

  if (audioMode === 'mic') {
    const mic = await navigator.mediaDevices.getUserMedia(micConstraints);
    sourceStreams = [mic];
    micInputStream = mic;
    const pipeline = createSingleSourcePipeline(mic, 'mic');
    mixAudioContext = pipeline.context;
    mixDestination = pipeline.destination;
    micGainNode = pipeline.micGain;
    micSourceNode = pipeline.micSource;
    micConnected = pipeline.micIsConnected;
    stream = pipeline.stream;
    levelStream = pipeline.stream;
  } else if (audioMode === 'system') {
    const system = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    const tracks = system.getAudioTracks();
    if (!tracks.length) {
      system.getTracks().forEach((t) => t.stop());
      throw new Error('No se capturo audio del sistema. Marca compartir audio.');
    }
    const audioOnly = new MediaStream(tracks);
    sourceStreams = [system];
    systemDisplayStream = system;
    systemInputStream = audioOnly;
    const pipeline = createSingleSourcePipeline(audioOnly, 'system');
    mixAudioContext = pipeline.context;
    mixDestination = pipeline.destination;
    systemGainNode = pipeline.systemGain;
    systemSourceNode = pipeline.systemSource;
    systemConnected = pipeline.systemIsConnected;
    stream = pipeline.stream;
    levelStream = pipeline.stream;
  } else {
    const mic = await navigator.mediaDevices.getUserMedia(micConstraints);
    const system = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    const tracks = system.getAudioTracks();
    if (!tracks.length) {
      mic.getTracks().forEach((t) => t.stop());
      system.getTracks().forEach((t) => t.stop());
      throw new Error('No se capturo audio del sistema. Marca compartir audio.');
    }
    const audioOnly = new MediaStream(tracks);
    const combined = await combineStreams(mic, audioOnly);
    mixAudioContext = combined.context;
    mixDestination = combined.destination;
    micGainNode = combined.micGain;
    systemGainNode = combined.systemGain;
    micSourceNode = combined.micSource;
    systemSourceNode = combined.systemSource;
    micConnected = combined.micIsConnected;
    systemConnected = combined.systemIsConnected;
    sourceStreams = [mic, system];
    micInputStream = mic;
    systemDisplayStream = system;
    systemInputStream = audioOnly;
    stream = combined.stream;
    levelStream = combined.stream;
  }

  const recorderOptions = getRecorderOptions();
  mediaRecorder = recorderOptions ? new MediaRecorder(stream, recorderOptions) : new MediaRecorder(stream);
  mimeType = mediaRecorder.mimeType || recorderOptions?.mimeType || 'audio/webm';
  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      pendingChunks.push(event.data);
      scheduleFlush();
    }
  };
  mediaRecorder.start(1000);
  isPaused = false;

  startLevelMeter(levelStream);
}

export function pauseCapture() {
  if (!mediaRecorder) {
    throw new Error('No hay captura activa');
  }
  if (mediaRecorder.state === 'recording') {
    mediaRecorder.pause();
    isPaused = true;
    currentLevel = 0;
  }
  return isPaused;
}

export function resumeCapture() {
  if (!mediaRecorder) {
    throw new Error('No hay captura activa');
  }
  if (mediaRecorder.state === 'paused') {
    mediaRecorder.resume();
    isPaused = false;
  }
  return !isPaused;
}

export function getCaptureState() {
  return {
    hasRecorder: Boolean(mediaRecorder),
    recorderState: mediaRecorder?.state || 'inactive',
    isPaused,
  };
}

export function getAudioLevel() {
  if (analyser) {
    return currentLevel;
  }
  return currentLevel;
}

function setStreamMuted(stream, muted) {
  if (!stream) return;
  stream.getAudioTracks().forEach((track) => {
    track.enabled = !muted;
  });
}

export function setMicMuted(muted) {
  micMuted = Boolean(muted);
  if (micGainNode) {
    micGainNode.gain.value = micMuted ? 0 : 1;
    if (micMuted) {
      disconnectMicPath();
    } else {
      connectMicPath();
    }
  } else {
    setStreamMuted(micInputStream, micMuted);
  }
  return micMuted;
}

export function setSystemMuted(muted) {
  systemMuted = Boolean(muted);
  if (systemGainNode) {
    systemGainNode.gain.value = systemMuted ? 0 : 1;
    if (systemMuted) {
      disconnectSystemPath();
    } else {
      connectSystemPath();
    }
  }

  // Extra safety for renderer/electron stream behavior differences.
  setStreamMuted(systemInputStream, systemMuted);
  setStreamMuted(systemDisplayStream, systemMuted);

  return systemMuted;
}

export function toggleMicMuted() {
  return setMicMuted(!micMuted);
}

export function toggleSystemMuted() {
  return setSystemMuted(!systemMuted);
}

export function getMuteState() {
  return {
    mode: captureMode,
    micAvailable: Boolean(micInputStream),
    systemAvailable: Boolean(systemInputStream),
    micMuted,
    systemMuted,
    isPaused,
  };
}

export async function stopCaptureAndGetPayload() {
  // Si un intento anterior detuvo el grabador pero no pudo terminar de escribir el audio, se vuelve
  // a llamar a esta funcion solo para reintentar el envio de lo pendiente.
  const hasPendingAudio = Boolean(sinkSessionId) && pendingChunks.length > 0;
  if (!mediaRecorder && !hasPendingAudio) {
    return null;
  }

  if (mediaRecorder) {
    await new Promise((resolve) => {
      mediaRecorder.onstop = () => resolve();
      mediaRecorder.stop();
    });

    stopTracks();
    stopLevelMeter();
    if (meterAudioContext) {
      await meterAudioContext.close();
      meterAudioContext = null;
    }
    if (mixAudioContext) {
      await mixAudioContext.close();
      mixAudioContext = null;
    }
    mixDestination = null;
    micGainNode = null;
    systemGainNode = null;
    micSourceNode = null;
    systemSourceNode = null;
    micConnected = false;
    systemConnected = false;
    analyser = null;
    currentLevel = 0;
    captureMode = '';
    micInputStream = null;
    systemInputStream = null;
    systemDisplayStream = null;
    micMuted = false;
    systemMuted = false;
    isPaused = false;

    mediaRecorder = null;
  }

  // Esperar a que todo lo grabado llegue a disco; un ultimo reintento cubre fallos transitorios.
  await scheduleFlush();
  if (pendingChunks.length) {
    await scheduleFlush();
  }
  if (pendingChunks.length) {
    const reason = flushError?.message || 'error desconocido';
    throw new Error(`No se pudo guardar el final de la grabacion (${reason}). Intenta detener de nuevo.`);
  }

  const result = { mimeType };
  resetSink();
  return result;
}

export async function cancelCapture() {
  try {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }
  } catch {
    // el grabador ya estaba detenido
  }
  stopTracks();
  stopLevelMeter();
  if (meterAudioContext) {
    await meterAudioContext.close();
    meterAudioContext = null;
  }
  if (mixAudioContext) {
    await mixAudioContext.close();
    mixAudioContext = null;
  }
  mixDestination = null;
  micGainNode = null;
  systemGainNode = null;
  micSourceNode = null;
  systemSourceNode = null;
  micConnected = false;
  systemConnected = false;
  analyser = null;
  mediaRecorder = null;
  resetSink();
  currentLevel = 0;
  captureMode = '';
  micInputStream = null;
  systemInputStream = null;
  systemDisplayStream = null;
  micMuted = false;
  systemMuted = false;
  isPaused = false;
}
