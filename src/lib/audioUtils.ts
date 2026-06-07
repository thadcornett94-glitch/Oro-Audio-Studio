/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AudioTrack, MasterSettings } from '../types';
import * as lamejs from 'lamejs';

/**
 * Creates a 3-band EQ (Low, Mid, High) for the given AudioContext.
 */
export function createEQ(audioContext: AudioContext | OfflineAudioContext) {
  const low = audioContext.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = 320;

  const mid = audioContext.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1000;
  mid.Q.value = 1;

  const high = audioContext.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = 3200;

  return { low, mid, high };
}

/**
 * Creates a simple algorithmic reverb using a ConvolverNode.
 */
export async function createReverb(
  audioContext: AudioContext,
  duration: number = 2,
  decay: number = 2
): Promise<ConvolverNode> {
  const sampleRate = audioContext.sampleRate;
  const length = sampleRate * duration;
  const impulse = audioContext.createBuffer(2, length, sampleRate);
  
  const left = impulse.getChannelData(0);
  const right = impulse.getChannelData(1);

  for (let i = 0; i < length; i++) {
    const n = i / length;
    const d = Math.pow(1 - n, decay);
    left[i] = (Math.random() * 2 - 1) * d;
    right[i] = (Math.random() * 2 - 1) * d;
  }

  const convolver = audioContext.createConvolver();
  convolver.buffer = impulse;
  return convolver;
}

/**
 * Mixes multiple AudioTracks into a single AudioBuffer, including master bus processing.
 */
export async function mixTracks(
  tracks: AudioTrack[], 
  masterSettings: MasterSettings,
  sampleRate: number
): Promise<AudioBuffer> {
  // Use a temporary context to decode all blobs first
  const decodeCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate });
  
  let maxDuration = 0;
  const decodedBuffers: AudioBuffer[] = [];

  for (const track of tracks) {
    const arrayBuffer = await track.blob.arrayBuffer();
    const decodedBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
    decodedBuffers.push(decodedBuffer);
    if (decodedBuffer.duration > maxDuration) {
      maxDuration = decodedBuffer.duration;
    }
  }
  await decodeCtx.close();

  const offlineContext = new OfflineAudioContext(2, Math.ceil(maxDuration * sampleRate), sampleRate);

  // Master Bus Nodes
  const masterEq = createEQ(offlineContext);
  masterEq.low.gain.value = masterSettings.eq.low;
  masterEq.mid.gain.value = masterSettings.eq.mid;
  masterEq.high.gain.value = masterSettings.eq.high;

  const masterComp = offlineContext.createDynamicsCompressor();
  masterComp.threshold.value = -24 * masterSettings.compression;
  masterComp.ratio.value = 4;

  const masterReverb = await createReverb(offlineContext as any, 1.5, 2);
  const masterReverbGain = offlineContext.createGain();
  masterReverbGain.gain.value = masterSettings.reverb;

  const masterDryGain = offlineContext.createGain();
  masterDryGain.gain.value = 1 - masterSettings.reverb;

  const masterVolumeNode = offlineContext.createGain();
  masterVolumeNode.gain.value = masterSettings.volume;

  // Connect Master Bus
  masterEq.low.connect(masterEq.mid);
  masterEq.mid.connect(masterEq.high);
  masterEq.high.connect(masterComp);
  
  masterComp.connect(masterDryGain);
  masterComp.connect(masterReverb);
  masterReverb.connect(masterReverbGain);
  
  masterDryGain.connect(masterVolumeNode);
  masterReverbGain.connect(masterVolumeNode);
  masterVolumeNode.connect(offlineContext.destination);

  // Process each track
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (track.isMuted) continue;

    const buffer = decodedBuffers[i];
    const source = offlineContext.createBufferSource();
    source.buffer = buffer;

    const gainNode = offlineContext.createGain();
    gainNode.gain.value = track.volume;

    const panner = offlineContext.createStereoPanner();
    panner.pan.value = track.pan;

    // Track EQ
    const { low, mid, high } = createEQ(offlineContext);
    low.gain.value = track.eq.low;
    mid.gain.value = track.eq.mid;
    high.gain.value = track.eq.high;

    // HPF
    const hpf = offlineContext.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = track.hpf;

    // Routing
    source.connect(hpf);
    hpf.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(panner);
    panner.connect(gainNode);
    
    // Connect to Master Bus entry
    gainNode.connect(masterEq.low);

    source.start(0);
  }

  return await offlineContext.startRendering();
}

/**
 * Encodes an AudioBuffer to a WAV Blob.
 */
export function encodeWAV(buffer: AudioBuffer): Blob {
  const numOfChan = buffer.numberOfChannels;
  const length = buffer.length * numOfChan * 2 + 44;
  const bufferArr = new ArrayBuffer(length);
  const view = new DataView(bufferArr);
  const channels = [];
  let i;
  let sample;
  let offset = 0;
  let pos = 0;

  // write WAVE header
  setUint32(0x46464952); // "RIFF"
  setUint32(length - 8); // file length - 8
  setUint32(0x45564157); // "WAVE"

  setUint32(0x20746d66); // "fmt " chunk
  setUint32(16); // length = 16
  setUint16(1); // PCM (uncompressed)
  setUint16(numOfChan);
  setUint32(buffer.sampleRate);
  setUint32(buffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
  setUint16(numOfChan * 2); // block-align
  setUint16(16); // 16-bit (hardcoded)

  setUint32(0x61746164); // "data" - chunk
  setUint32(length - pos - 4); // chunk length

  // write interleaved data
  for (i = 0; i < buffer.numberOfChannels; i++) {
    channels.push(buffer.getChannelData(i));
  }

  while (pos < length) {
    for (i = 0; i < numOfChan; i++) {
      // interleave channels
      sample = Math.max(-1, Math.min(1, channels[i][offset])); // clamp
      sample = (sample < 0 ? sample * 0x8000 : sample * 0x7fff) | 0; // scale to 16-bit signed int
      view.setInt16(pos, sample, true); // write 16-bit sample
      pos += 2;
    }
    offset++; // next source sample
  }

  return new Blob([bufferArr], { type: 'audio/wav' });

  function setUint16(data: number) {
    view.setUint16(pos, data, true);
    pos += 2;
  }

  function setUint32(data: number) {
    view.setUint32(pos, data, true);
    pos += 4;
  }
}

/**
 * Encodes an AudioBuffer to an MP3 Blob using lamejs.
 */
export function encodeMP3(buffer: AudioBuffer, kbps: number = 128): Blob {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const mp3encoder = new (lamejs as any).Mp3Encoder(channels, sampleRate, kbps);
  const mp3Data: any[] = [];

  const left = buffer.getChannelData(0);
  const right = channels > 1 ? buffer.getChannelData(1) : left;

  // Convert to Int16
  const leftInt16 = new Int16Array(left.length);
  const rightInt16 = new Int16Array(right.length);

  for (let i = 0; i < left.length; i++) {
    leftInt16[i] = left[i] < 0 ? left[i] * 0x8000 : left[i] * 0x7FFF;
    rightInt16[i] = right[i] < 0 ? right[i] * 0x8000 : right[i] * 0x7FFF;
  }

  const sampleBlockSize = 1152;
  for (let i = 0; i < leftInt16.length; i += sampleBlockSize) {
    const leftChunk = leftInt16.subarray(i, i + sampleBlockSize);
    const rightChunk = rightInt16.subarray(i, i + sampleBlockSize);
    const mp3buf = mp3encoder.encodeBuffer(leftChunk, rightChunk);
    if (mp3buf.length > 0) {
      mp3Data.push(mp3buf);
    }
  }

  const mp3buf = mp3encoder.flush();
  if (mp3buf.length > 0) {
    mp3Data.push(mp3buf);
  }

  return new Blob(mp3Data, { type: 'audio/mp3' });
}
