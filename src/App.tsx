/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  Mic, 
  Square, 
  Play, 
  Pause, 
  Trash2, 
  Volume2, 
  Waves, 
  Settings2, 
  Guitar, 
  User, 
  Download,
  Music,
  Wind,
  Activity,
  Sliders,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Pencil,
  Check
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import WaveSurfer from 'wavesurfer.js';
import { AudioTrack, RecordingState, MasterSettings, ThemeColor } from './types';
import { createReverb, createEQ, mixTracks, encodeWAV, encodeMP3 } from './lib/audioUtils';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const Knob = ({ value, min, max, onChange, label, unit = "" }: { value: number, min: number, max: number, onChange: (val: number) => void, label: string, unit?: string }) => {
  const angle = ((value - min) / (max - min)) * 270 - 135;
  
  return (
    <div className="flex flex-col items-center gap-2">
      <div 
        className="knob-base cursor-pointer active:scale-95 transition-transform"
        onMouseDown={(e) => {
          const startY = e.clientY;
          const startValue = value;
          const onMouseMove = (moveEvent: MouseEvent) => {
            const delta = startY - moveEvent.clientY;
            const newValue = Math.min(max, Math.max(min, startValue + (delta / 100) * (max - min)));
            onChange(newValue);
          };
          const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
          };
          document.addEventListener('mousemove', onMouseMove);
          document.addEventListener('mouseup', onMouseUp);
        }}
      >
        <div 
          className="knob-indicator" 
          style={{ transform: `translate(-50%, 0) rotate(${angle}deg)` }}
        />
      </div>
      <div className="embossed-label transform -rotate-1 shadow-md">
        {label}
      </div>
      <div className="lcd-screen text-[9px] px-1 py-0.5 rounded border border-white/5 min-w-[40px] text-center">
        {typeof value === 'number' ? value.toFixed(1) : value}{unit}
      </div>
    </div>
  );
};

const VUMeter = ({ analyser, className, vertical = true }: { analyser: AnalyserNode | null, className?: string, vertical?: boolean }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  useEffect(() => {
    if (!analyser || !canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d')!;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    
    let animationId: number;
    
    const draw = () => {
      animationId = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(dataArray);
      
      const average = dataArray.reduce((a, b) => a + b, 0) / bufferLength;
      const level = Math.min(1, average / 140); // Normalize
      
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      
      // Background
      ctx.fillStyle = '#050505';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      
      if (vertical) {
        const gradient = ctx.createLinearGradient(0, canvas.height, 0, 0);
        gradient.addColorStop(0, '#10b981'); // Green
        gradient.addColorStop(0.7, '#f59e0b'); // Amber
        gradient.addColorStop(0.9, '#ef4444'); // Red
        
        ctx.fillStyle = gradient;
        const h = level * canvas.height;
        ctx.fillRect(0, canvas.height - h, canvas.width, h);
        
        // Segments
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 1;
        for (let i = 0; i < canvas.height; i += 3) {
          ctx.beginPath();
          ctx.moveTo(0, i);
          ctx.lineTo(canvas.width, i);
          ctx.stroke();
        }
      } else {
        const gradient = ctx.createLinearGradient(0, 0, canvas.width, 0);
        gradient.addColorStop(0, '#10b981');
        gradient.addColorStop(0.7, '#f59e0b');
        gradient.addColorStop(0.9, '#ef4444');
        
        ctx.fillStyle = gradient;
        const w = level * canvas.width;
        ctx.fillRect(0, 0, w, canvas.height);
        
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 1;
        for (let i = 0; i < canvas.width; i += 3) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i, canvas.height);
          ctx.stroke();
        }
      }
    };
    
    draw();
    return () => cancelAnimationFrame(animationId);
  }, [analyser, vertical]);
  
  return (
    <canvas 
      ref={canvasRef} 
      width={vertical ? 12 : 120} 
      height={vertical ? 120 : 12} 
      className={cn("rounded-sm border border-black shadow-[inset_0_0_5px_rgba(0,0,0,1)]", className)}
    />
  );
};

export default function App() {
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [recording, setRecording] = useState<RecordingState>({
    isRecording: false,
    duration: 0,
    analyser: null,
  });
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [preset, setPreset] = useState<'vocal' | 'guitar' | 'neutral'>('neutral');
  const [showMixer, setShowMixer] = useState(false);
  const [showMasterBus, setShowMasterBus] = useState(false);
  const [smartProcessing, setSmartProcessing] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [showExportModal, setShowExportModal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportConfig, setExportConfig] = useState({
    format: 'wav' as 'wav' | 'mp3',
    sampleRate: 44100,
    bitrate: 128,
    includeStems: false
  });

  const [masterSettings, setMasterSettings] = useState<MasterSettings>({
    volume: 1,
    compression: 0.2,
    reverb: 0.1,
    eq: { low: 0, mid: 0, high: 0 }
  });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const waveformRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const wavesurfers = useRef<{ [key: string]: WaveSurfer }>({});
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const masterNodesRef = useRef<{
    eq: { low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode };
    compressor: DynamicsCompressorNode;
    reverb: ConvolverNode;
    reverbGain: GainNode;
    dryGain: GainNode;
    volume: GainNode;
    analyser: AnalyserNode;
  } | null>(null);
  const trackAnalysersRef = useRef<Record<string, AnalyserNode>>({});
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const [masterVolume, setMasterVolume] = useState(1);
  const [themeColor, setThemeColor] = useState<ThemeColor>('indigo');
  const [masterAnalyser, setMasterAnalyser] = useState<AnalyserNode | null>(null);

  const theme = {
    indigo: { primary: 'indigo-500', bg: 'bg-indigo-600', text: 'text-indigo-400', border: 'border-indigo-500/50', ring: 'ring-indigo-500/20', shadow: 'shadow-indigo-500/20' },
    emerald: { primary: 'emerald-500', bg: 'bg-emerald-600', text: 'text-emerald-400', border: 'border-emerald-500/50', ring: 'ring-emerald-500/20', shadow: 'shadow-emerald-500/20' },
    rose: { primary: 'rose-500', bg: 'bg-rose-600', text: 'text-rose-400', border: 'border-rose-500/50', ring: 'ring-rose-500/20', shadow: 'shadow-rose-500/20' },
    amber: { primary: 'amber-500', bg: 'bg-amber-600', text: 'text-amber-400', border: 'border-amber-500/50', ring: 'ring-amber-500/20', shadow: 'shadow-amber-500/20' },
    cyan: { primary: 'cyan-500', bg: 'bg-cyan-600', text: 'text-cyan-400', border: 'border-cyan-500/50', ring: 'ring-cyan-500/20', shadow: 'shadow-cyan-500/20' },
  }[themeColor];

  // Initialize Audio Context
  useEffect(() => {
    const initAudio = async () => {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioContextRef.current = ctx;

      // Initialize Master Bus Nodes
      const eq = createEQ(ctx);
      const compressor = ctx.createDynamicsCompressor();
      const reverb = await createReverb(ctx, 1.5, 2);
      const reverbGain = ctx.createGain();
      const dryGain = ctx.createGain();
      const volumeNode = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      masterNodesRef.current = { eq, compressor, reverb, reverbGain, dryGain, volume: volumeNode, analyser };
      setMasterAnalyser(analyser);

      // Connect Master Bus
      eq.low.connect(eq.mid);
      eq.mid.connect(eq.high);
      eq.high.connect(compressor);
      
      compressor.connect(dryGain);
      compressor.connect(reverb);
      reverb.connect(reverbGain);
      
      dryGain.connect(volumeNode);
      reverbGain.connect(volumeNode);
      volumeNode.connect(analyser);
      analyser.connect(ctx.destination);
    };

    initAudio();
    
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setInstallPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      audioContextRef.current?.close();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  // Update Master Bus Nodes in real-time
  useEffect(() => {
    if (!masterNodesRef.current || !audioContextRef.current) return;
    const ctx = audioContextRef.current;
    const { eq, compressor, reverbGain, dryGain, volume } = masterNodesRef.current;

    eq.low.gain.setTargetAtTime(masterSettings.eq.low, ctx.currentTime, 0.05);
    eq.mid.gain.setTargetAtTime(masterSettings.eq.mid, ctx.currentTime, 0.05);
    eq.high.gain.setTargetAtTime(masterSettings.eq.high, ctx.currentTime, 0.05);

    compressor.threshold.setTargetAtTime(-24 * masterSettings.compression, ctx.currentTime, 0.05);
    compressor.ratio.setTargetAtTime(4, ctx.currentTime, 0.05);

    reverbGain.gain.setTargetAtTime(masterSettings.reverb, ctx.currentTime, 0.05);
    dryGain.gain.setTargetAtTime(1 - masterSettings.reverb, ctx.currentTime, 0.05);
    volume.gain.setTargetAtTime(masterSettings.volume, ctx.currentTime, 0.05);
  }, [masterSettings]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleExport = async () => {
    if (tracks.length === 0) return;
    setIsExporting(true);
    try {
      const sampleRate = exportConfig.sampleRate;
      
      // 1. Export Mixdown
      const mixedBuffer = await mixTracks(tracks, masterSettings, sampleRate);
      const mixBlob = exportConfig.format === 'wav' 
        ? encodeWAV(mixedBuffer) 
        : encodeMP3(mixedBuffer, exportConfig.bitrate);
      
      const mixUrl = URL.createObjectURL(mixBlob);
      const mixLink = document.createElement('a');
      mixLink.href = mixUrl;
      mixLink.download = `StudioOne_Mixdown_${new Date().getTime()}.${exportConfig.format}`;
      mixLink.click();
      URL.revokeObjectURL(mixUrl);

      // 2. Export Stems if requested
      if (exportConfig.includeStems) {
        for (const track of tracks) {
          // For stems, we render each track individually through the master bus? 
          // Usually stems are dry or with track processing but without master bus.
          // Let's render them with track processing but dry master bus for flexibility.
          const stemBuffer = await mixTracks([track], { ...masterSettings, volume: 1, compression: 0, reverb: 0, eq: { low: 0, mid: 0, high: 0 } }, sampleRate);
          const stemBlob = exportConfig.format === 'wav' 
            ? encodeWAV(stemBuffer) 
            : encodeMP3(stemBuffer, exportConfig.bitrate);
          
          const stemUrl = URL.createObjectURL(stemBlob);
          const stemLink = document.createElement('a');
          stemLink.href = stemUrl;
          stemLink.download = `StudioOne_Stem_${track.name.replace(/\s+/g, '_')}.${exportConfig.format}`;
          stemLink.click();
          URL.revokeObjectURL(stemUrl);
        }
      }
      
      setShowExportModal(false);
    } catch (error) {
      console.error("Export failed:", error);
    } finally {
      setIsExporting(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: smartProcessing,
          noiseSuppression: smartProcessing,
          autoGainControl: smartProcessing,
        } 
      });
      streamRef.current = stream;

      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: mediaRecorder.mimeType || 'audio/webm' });
        const audioUrl = URL.createObjectURL(audioBlob);
        const colors = ['#6366f1', '#10b981', '#f43f5e', '#f59e0b', '#06b6d4'];
        const newTrack: AudioTrack = {
          id: crypto.randomUUID(),
          name: `${preset.charAt(0).toUpperCase() + preset.slice(1)} Take ${tracks.length + 1}`,
          blob: audioBlob,
          url: audioUrl,
          duration: recording.duration,
          volume: 0.8,
          pan: 0,
          reverb: preset === 'vocal' ? 0.3 : preset === 'guitar' ? 0.15 : 0.05,
          compression: preset === 'vocal' ? 0.4 : preset === 'guitar' ? 0.2 : 0,
          gate: 0.2,
          hpf: preset === 'vocal' ? 80 : preset === 'guitar' ? 100 : 0,
          isMuted: false,
          color: colors[tracks.length % colors.length],
          eq: preset === 'guitar' ? { low: -3, mid: 4, high: 6 } : 
              preset === 'vocal' ? { low: 2, mid: 2, high: 4 } : 
              { low: 0, mid: 0, high: 0 },
          createdAt: Date.now(),
        };
        setTracks(prev => [...prev, newTrack]);
        setRecording({ isRecording: false, duration: 0, analyser: null });
      };

      // Setup Visualizer
      if (audioContextRef.current) {
        const source = audioContextRef.current.createMediaStreamSource(stream);
        const analyser = audioContextRef.current.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        setRecording(prev => ({ ...prev, isRecording: true, analyser }));
      }

      mediaRecorder.start();
      timerRef.current = window.setInterval(() => {
        setRecording(prev => ({ ...prev, duration: prev.duration + 1 }));
      }, 1000);

    } catch (err) {
      console.error("Error accessing microphone:", err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
    }
  };

  const deleteTrack = (id: string) => {
    setTracks(prev => prev.filter(t => t.id !== id));
    if (wavesurfers.current[id]) {
      wavesurfers.current[id].destroy();
      delete wavesurfers.current[id];
    }
    if (selectedTrackId === id) setSelectedTrackId(null);
  };

  const renameTrack = (id: string, newName: string) => {
    if (!newName.trim()) {
      setEditingTrackId(null);
      return;
    }
    setTracks(prev => prev.map(t => t.id === id ? { ...t, name: newName } : t));
    setEditingTrackId(null);
  };

  const initWaveform = useCallback((track: AudioTrack) => {
    const { id, url, color } = track;
    if (waveformRefs.current[id] && !wavesurfers.current[id]) {
      const ws = WaveSurfer.create({
        container: waveformRefs.current[id]!,
        waveColor: color || theme.hex,
        progressColor: color ? `${color}88` : `${theme.hex}88`,
        cursorColor: color || theme.hex,
        barWidth: 2,
        barRadius: 3,
        height: 60,
        normalize: true,
      });
      ws.load(url);
      wavesurfers.current[id] = ws;
    }
  }, [theme.hex]);

  const playTrack = async (track: AudioTrack) => {
    try {
      if (track.isMuted) return;

      // Stop current playback
      if (currentSourceRef.current) {
        currentSourceRef.current.stop();
        currentSourceRef.current = null;
      }
      
      if (playingTrackId) {
        wavesurfers.current[playingTrackId]?.stop();
      }

      if (playingTrackId === track.id) {
        setPlayingTrackId(null);
        return;
      }

      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      
      if (audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume();
      }

      const response = await fetch(track.url);
      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await audioContextRef.current.decodeAudioData(arrayBuffer);

      const source = audioContextRef.current.createBufferSource();
      source.buffer = audioBuffer;
      currentSourceRef.current = source;

      // EQ
      const { low, mid, high } = createEQ(audioContextRef.current);
      low.gain.value = track.eq.low;
      mid.gain.value = track.eq.mid;
      high.gain.value = track.eq.high;

      // High-Pass Filter (Rumble/Hum removal)
      const hpf = audioContextRef.current.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = track.hpf;

      // Noise Gate (Silence background noise)
      // We use a compressor with a very high ratio to act as a gate/expander
      const gate = audioContextRef.current.createDynamicsCompressor();
      gate.threshold.setValueAtTime(-60 + (track.gate * 40), audioContextRef.current.currentTime);
      gate.knee.setValueAtTime(0, audioContextRef.current.currentTime);
      gate.ratio.setValueAtTime(20, audioContextRef.current.currentTime);
      gate.attack.setValueAtTime(0.001, audioContextRef.current.currentTime);
      gate.release.setValueAtTime(0.1, audioContextRef.current.currentTime);

      // Compression
      const compressor = audioContextRef.current.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-24 * track.compression, audioContextRef.current.currentTime);
      compressor.knee.setValueAtTime(30, audioContextRef.current.currentTime);
      compressor.ratio.setValueAtTime(12, audioContextRef.current.currentTime);
      compressor.attack.setValueAtTime(0.003, audioContextRef.current.currentTime);
      compressor.release.setValueAtTime(0.25, audioContextRef.current.currentTime);

      // Reverb
      const reverb = await createReverb(audioContextRef.current, 2.5, 3);
      const reverbGain = audioContextRef.current.createGain();
      reverbGain.gain.value = track.reverb;

      // Pan
      const panner = audioContextRef.current.createStereoPanner();
      panner.pan.value = track.pan;

      // Volume
      const gainNode = audioContextRef.current.createGain();
      gainNode.gain.value = track.volume * masterVolume;

      // Routing
      source.connect(gate);
      gate.connect(hpf);
      hpf.connect(compressor);
      compressor.connect(low);
      low.connect(mid);
      mid.connect(high);
      
      const dryGain = audioContextRef.current.createGain();
      dryGain.gain.value = 1 - track.reverb;
      
      high.connect(dryGain);
      dryGain.connect(panner);
      
      high.connect(reverb);
      reverb.connect(reverbGain);
      reverbGain.connect(panner);

      panner.connect(gainNode);
      
      const trackAnalyser = audioContextRef.current.createAnalyser();
      trackAnalyser.fftSize = 256;
      gainNode.connect(trackAnalyser);
      trackAnalysersRef.current[track.id] = trackAnalyser;
      
      // Connect to Master Bus
      if (masterNodesRef.current) {
        gainNode.connect(masterNodesRef.current.eq.low);
      } else {
        gainNode.connect(audioContextRef.current.destination);
      }

      source.start();
      setPlayingTrackId(track.id);
      
      // Sync WaveSurfer (visual only)
      const ws = wavesurfers.current[track.id];
      if (ws) {
        ws.setMuted(true); // Prevent double play
        ws.play();
      }

      source.onended = () => {
        if (currentSourceRef.current === source) {
          currentSourceRef.current = null;
          setPlayingTrackId(null);
          ws?.stop();
        }
      };
    } catch (err) {
      console.error("Playback error:", err);
      setPlayingTrackId(null);
    }
  };

  const formatTime = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className={cn("min-h-screen text-slate-100 font-sans selection:bg-indigo-500/30 vintage-panel transition-colors duration-700", theme.bg, `selection:bg-${theme.primary}/30`)}>
      {/* Header / Console Top */}
      <header className="p-8 flex justify-between items-center border-b border-black/60 bg-stone-900/60 backdrop-blur-xl sticky top-0 z-50 shadow-2xl overflow-hidden">
        <div className="absolute inset-0 brushed-metal opacity-20 pointer-events-none" />
        <div className="flex items-center gap-6 relative z-10">
          <div className={cn("w-16 h-16 rounded-2xl flex items-center justify-center shadow-2xl transition-all duration-500 border-2 border-white/20 bakelite-black", theme.shadow)}>
            <Activity className={cn("w-10 h-10 transition-colors", theme.text)} />
          </div>
          <div>
            <h1 className="text-4xl font-serif font-bold tracking-tight text-stone-100 italic amber-text-glow">
              Studio One
            </h1>
            <div className="flex items-center gap-3 mt-1">
              <div className="flex gap-1">
                <div className="w-1.5 h-1.5 rounded-full bg-red-500 lamp-on" />
                <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 opacity-50" />
                <div className="w-1.5 h-1.5 rounded-full bg-amber-500 opacity-50" />
              </div>
              <p className={cn("text-[9px] font-mono uppercase tracking-[0.5em] transition-colors duration-500", theme.text)}>Precision Audio Console</p>
            </div>
          </div>
        </div>
        
        <div className="flex items-center gap-8 relative z-10">
          <div className="flex items-center gap-1 bg-black/60 p-2 rounded-lg border border-white/5 shadow-inner">
            <span className="text-[8px] font-black text-slate-500 uppercase mr-2 tracking-widest">Aura Select</span>
            {(['indigo', 'emerald', 'rose', 'amber', 'cyan'] as ThemeColor[]).map((color) => (
              <button
                key={color}
                onClick={() => setThemeColor(color)}
                className={cn(
                  "w-4 h-4 rounded-full transition-all duration-300 hover:scale-110",
                  color === 'indigo' ? "bg-indigo-700" :
                  color === 'emerald' ? "bg-emerald-700" :
                  color === 'rose' ? "bg-rose-700" :
                  color === 'amber' ? "bg-amber-700" :
                  "bg-cyan-700",
                  themeColor === color ? "ring-2 ring-white ring-offset-2 ring-offset-black scale-125 shadow-[0_0_10px_rgba(255,255,255,0.5)]" : "opacity-40 hover:opacity-100"
                )}
                title={`Switch to ${color} theme`}
              />
            ))}
          </div>

          {installPrompt && (
            <button 
              onClick={handleInstall}
              className="hidden lg:flex items-center gap-2 bg-emerald-600/10 border border-emerald-500/50 text-emerald-400 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest hover:bg-emerald-600/20 transition-all"
            >
              <Download size={14} />
              Install Studio
            </button>
          )}

          <div className="hidden md:flex items-center gap-3 bg-slate-900/80 px-4 py-2 rounded-xl border border-slate-800">
            <Volume2 size={16} className="text-slate-500" />
            <input 
              type="range" min="0" max="1.5" step="0.01"
              value={masterVolume}
              onChange={(e) => setMasterVolume(parseFloat(e.target.value))}
              className="w-24 h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-indigo-500"
            />
            <span className="text-[10px] font-mono text-slate-500 w-8">{Math.round(masterVolume * 100)}%</span>
          </div>

          <div className="flex bg-slate-900/80 p-1 rounded-xl border border-slate-800">
            <button 
              onClick={() => setPreset('vocal')}
              className={cn(
                "px-4 py-2 rounded-lg transition-all flex items-center gap-2 text-sm font-medium",
                preset === 'vocal' ? "bg-indigo-600 text-white shadow-lg" : "text-slate-400 hover:text-slate-200"
              )}
            >
              <User size={16} />
              <span className="hidden sm:inline">Vocal</span>
            </button>
            <button 
              onClick={() => setPreset('guitar')}
              className={cn(
                "px-4 py-2 rounded-lg transition-all flex items-center gap-2 text-sm font-medium",
                preset === 'guitar' ? "bg-indigo-600 text-white shadow-lg" : "text-slate-400 hover:text-slate-200"
              )}
            >
              <Guitar size={16} />
              <span className="hidden sm:inline">Guitar</span>
            </button>
            <button 
              onClick={() => setPreset('neutral')}
              className={cn(
                "px-4 py-2 rounded-lg transition-all flex items-center gap-2 text-sm font-medium",
                preset === 'neutral' ? "bg-indigo-600 text-white shadow-lg" : "text-slate-400 hover:text-slate-200"
              )}
            >
              <Wind size={16} />
              <span className="hidden sm:inline">Neutral</span>
            </button>
          </div>

          <button 
            onClick={() => setShowExportModal(true)}
            disabled={tracks.length === 0}
            className={cn(
              "flex items-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-black uppercase tracking-widest transition-all shadow-2xl border",
              tracks.length > 0 
                ? `${theme.bg} border-white/20 text-white hover:scale-105 active:scale-95` 
                : "bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed"
            )}
          >
            <Download size={16} />
            Export
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6 space-y-10">
        {/* Main Recording Deck */}
        <section className="relative group mx-4">
          <div className="rack-unit rounded-2xl p-12 flex flex-col items-center justify-center overflow-hidden shadow-2xl border border-white/5">
            {/* Rack Screws */}
            <div className="absolute top-4 left-4 rack-screw" />
            <div className="absolute top-4 right-4 rack-screw" />
            <div className="absolute bottom-4 left-4 rack-screw" />
            <div className="absolute bottom-4 right-4 rack-screw" />

            <div className="mb-10 text-center">
              <div className="lcd-screen px-8 py-4 rounded-xl mb-6 shadow-inner border-2 border-white/5">
                <motion.div 
                  key={recording.duration}
                  initial={{ opacity: 0.8 }}
                  animate={{ opacity: 1 }}
                  className="text-7xl font-mono font-black tracking-tighter text-emerald-500 tabular-nums amber-text-glow"
                >
                  {formatTime(recording.duration)}
                </motion.div>
              </div>
              <div className="flex items-center justify-center gap-3">
                <div className={cn(
                  "w-3 h-3 rounded-full shadow-[0_0_15px_rgba(239,68,68,0.5)]",
                  recording.isRecording ? "bg-red-500 animate-pulse" : "bg-slate-800"
                )} />
                <span className="text-[10px] font-black uppercase tracking-[0.3em] text-slate-500">
                  {recording.isRecording ? 'RECORDING ACTIVE' : 'SYSTEM READY'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-16">
              {!recording.isRecording ? (
                <div className="flex flex-col items-center gap-4">
                  <div className="embossed-label transform rotate-1">RECORD</div>
                  <motion.button
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={startRecording}
                    className="w-24 h-24 bakelite-red rounded-full flex items-center justify-center shadow-[0_15px_30px_rgba(0,0,0,0.6),inset_0_2px_5px_rgba(255,255,255,0.3)] hover:brightness-110 active:shadow-inner transition-all group relative border-2 border-black/40"
                  >
                    <div className="absolute inset-2 rounded-full border border-white/5 opacity-20" />
                    <Mic className="text-white w-10 h-10 group-hover:scale-110 transition-transform drop-shadow-[0_2px_10px_rgba(255,100,100,0.5)]" />
                  </motion.button>
                  <div className={cn("analog-lamp", recording.isRecording ? "bg-red-500 lamp-on" : "bg-red-900/30")} />
                </div>
              ) : (
                <div className="flex flex-col items-center gap-4">
                  <div className="embossed-label transform -rotate-1">STOP</div>
                  <motion.button
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={stopRecording}
                    className="w-24 h-24 bakelite-black rounded-full flex items-center justify-center shadow-[0_15px_30px_rgba(0,0,0,0.6),inset_0_2px_5px_rgba(255,255,255,0.1)] hover:brightness-110 active:shadow-inner transition-all group relative border-2 border-black/40"
                  >
                    <div className="absolute inset-2 rounded-full border border-white/5 opacity-10" />
                    <Square className="text-white w-8 h-8 fill-current drop-shadow-[0_2px_10px_rgba(0,0,0,0.5)]" />
                  </motion.button>
                  <div className="analog-lamp bg-white/20" />
                </div>
              )}
            </div>

            {/* Smart Processing Toggle */}
            <div className="mt-12 flex items-center gap-4 bg-black/40 px-6 py-3 rounded-xl border border-white/5 shadow-inner">
              <button 
                onClick={() => setSmartProcessing(!smartProcessing)}
                className="flex items-center gap-3 group"
              >
                <div className={cn(
                  "w-10 h-5 rounded-full relative transition-colors duration-300 p-1",
                  smartProcessing ? "bg-emerald-600" : "bg-stone-800"
                )}>
                  <motion.div 
                    animate={{ x: smartProcessing ? 20 : 0 }}
                    className="w-3 h-3 bg-white rounded-full shadow-sm"
                  />
                </div>
                <span className={cn(
                  "text-[10px] font-black uppercase tracking-widest transition-colors",
                  smartProcessing ? "text-emerald-400" : "text-slate-500"
                )}>
                  NOISE REDUCTION
                </span>
              </button>
              <div className="w-px h-4 bg-white/10" />
              <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
                <div className="w-2 h-2 rounded-full bg-emerald-500/50 animate-pulse" />
                {preset} MODE
              </div>
            </div>

            {/* Real-time Wave Visualizer */}
            <div className="mt-16 w-full h-20 flex items-center justify-center gap-[4px] px-12">
              {Array.from({ length: 48 }).map((_, i) => (
                <motion.div
                  key={i}
                  animate={{ 
                    height: recording.isRecording ? [4, Math.random() * 60 + 4, 4] : 2,
                    opacity: recording.isRecording ? 1 : 0.2
                  }}
                  transition={{ 
                    repeat: Infinity, 
                    duration: 0.3, 
                    delay: i * 0.01 
                  }}
                  className={cn("w-2 rounded-full", recording.isRecording ? "bg-emerald-500" : "bg-slate-700")}
                />
              ))}
            </div>
          </div>
        </section>

        {/* Tracks Management */}
        <section className="space-y-6">
          <div className="flex justify-between items-end px-4">
            <div>
              <h2 className="text-2xl font-bold flex items-center gap-3 text-white">
                <Waves size={24} className="text-indigo-500" />
                Audio Library
              </h2>
              <p className="text-sm text-slate-500">Manage and mix your recorded sessions</p>
            </div>
            <div className="flex gap-3">
              <button 
                onClick={() => setShowMasterBus(!showMasterBus)}
                className={cn(
                  "px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition-all border",
                  showMasterBus 
                    ? cn(theme.bg, "text-white border-transparent shadow-lg") 
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                )}
              >
                <Activity size={18} />
                {showMasterBus ? 'Close Master' : 'Master Bus'}
              </button>
              <button 
                onClick={() => setShowMixer(!showMixer)}
                className={cn(
                  "px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 transition-all border",
                  showMixer 
                    ? cn(theme.bg, "text-white border-transparent shadow-lg") 
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                )}
              >
                <Sliders size={18} />
                {showMixer ? 'Close Mixer' : 'Open Mixer'}
              </button>
            </div>
          </div>

          <AnimatePresence>
            {showMasterBus && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="rack-unit rounded-xl p-8 mb-8 mx-4 shadow-2xl relative">
                  {/* Rack Screws */}
                  <div className="absolute top-4 left-4 rack-screw" />
                  <div className="absolute top-4 right-4 rack-screw" />
                  <div className="absolute bottom-4 left-4 rack-screw" />
                  <div className="absolute bottom-4 right-4 rack-screw" />

                  <div className="flex items-center justify-between mb-8 px-6">
                    <div className="flex items-center gap-4">
                      <div className={cn("w-10 h-10 rounded-lg flex items-center justify-center shadow-lg border border-white/10", theme.bg)}>
                        <Activity className="text-white w-6 h-6" />
                      </div>
                      <div>
                        <h3 className="text-lg font-black text-white tracking-tighter uppercase amber-text-glow">MASTER CONSOLE</h3>
                        <p className="text-[9px] font-bold uppercase tracking-[0.4em] text-slate-500">Stereo Out / Final Processing</p>
                      </div>
                    </div>
                    
                    <div className="flex items-center gap-4 bg-black/40 p-3 rounded-xl border border-white/5 shadow-inner">
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-[8px] font-black text-slate-600 uppercase">L</span>
                        <VUMeter analyser={masterAnalyser} className="h-24 w-2" />
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-[8px] font-black text-slate-600 uppercase">R</span>
                        <VUMeter analyser={masterAnalyser} className="h-24 w-2" />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-12 px-6">
                    {/* Master Volume */}
                    <div className="flex justify-center flex-col items-center">
                      <Knob 
                        label="Output Gain"
                        value={masterSettings.volume}
                        min={0}
                        max={2}
                        unit="x"
                        onChange={(val) => setMasterSettings(prev => ({ ...prev, volume: val }))}
                      />
                    </div>

                    {/* Master Dynamics */}
                    <div className="flex justify-center flex-col items-center">
                      <Knob 
                        label="Master Comp"
                        value={masterSettings.compression * 100}
                        min={0}
                        max={100}
                        unit="%"
                        onChange={(val) => setMasterSettings(prev => ({ ...prev, compression: val / 100 }))}
                      />
                    </div>

                    {/* Master Space */}
                    <div className="flex justify-center flex-col items-center">
                      <Knob 
                        label="Master Reverb"
                        value={masterSettings.reverb * 100}
                        min={0}
                        max={100}
                        unit="%"
                        onChange={(val) => setMasterSettings(prev => ({ ...prev, reverb: val / 100 }))}
                      />
                    </div>

                    {/* Master EQ */}
                    <div className="bg-black/20 p-4 rounded-2xl border border-white/5 shadow-inner">
                      <div className="mb-4 text-center">
                        <span className="embossed-label">Final EQ</span>
                      </div>
                      <div className="grid grid-cols-3 gap-3">
                        {(['low', 'mid', 'high'] as const).map((band) => (
                          <div key={band} className="flex flex-col items-center gap-2">
                             <div 
                              className="w-10 h-10 knob-base active:scale-95 transition-transform cursor-pointer relative"
                              onMouseDown={(e) => {
                                const startY = e.clientY;
                                const startVal = masterSettings.eq[band];
                                const onMouseMove = (me: MouseEvent) => {
                                  const delta = (startY - me.clientY) / 10;
                                  const newVal = Math.min(12, Math.max(-12, startVal + delta));
                                  setMasterSettings(prev => ({ ...prev, eq: { ...prev.eq, [band]: newVal } }));
                                };
                                const onMouseUp = () => {
                                  document.removeEventListener('mousemove', onMouseMove);
                                  document.removeEventListener('mouseup', onMouseUp);
                                };
                                document.addEventListener('mousemove', onMouseMove);
                                document.addEventListener('mouseup', onMouseUp);
                              }}
                            >
                              <div 
                                className="absolute top-1 left-1/2 -translate-x-1/2 w-0.5 h-3 bg-white/80 rounded-full"
                                style={{ 
                                  transformOrigin: '50% 500%', 
                                  transform: `translateX(-50%) rotate(${((masterSettings.eq[band] + 12) / 24) * 270 - 135}deg)` 
                                }}
                              />
                            </div>
                            <span className="text-[7px] font-black text-slate-500 uppercase">{band}</span>
                            <div className="lcd-screen text-[8px] px-1 rounded">{masterSettings.eq[band].toFixed(0)}dB</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="grid gap-4">
            <AnimatePresence mode="popLayout">
              {tracks.length === 0 ? (
                <motion.div 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-center py-20 border-2 border-dashed border-slate-800 rounded-[2rem] bg-slate-900/20"
                >
                  <div className="w-16 h-16 bg-slate-800/50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Mic className="text-slate-600 w-8 h-8" />
                  </div>
                  <h3 className="text-slate-400 font-medium">No recordings found</h3>
                  <p className="text-sm text-slate-600">Your studio is ready for its first take.</p>
                </motion.div>
              ) : (
                tracks.map((track) => (
                  <motion.div
                    key={track.id}
                    layout
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className={cn(
                      "group rack-unit rounded-2xl p-6 transition-all duration-300 relative border border-white/5 shadow-xl",
                      selectedTrackId === track.id 
                        ? "ring-2 ring-indigo-500/50 scale-[1.01]" 
                        : "hover:border-white/10"
                    )}
                    onClick={() => setSelectedTrackId(track.id)}
                  >
                    {/* Channel Strip Screws */}
                    <div className="absolute top-2 left-2 rack-screw scale-75 opacity-50" />
                    <div className="absolute top-2 right-2 rack-screw scale-75 opacity-50" />
                    <div className="absolute bottom-2 left-2 rack-screw scale-75 opacity-50" />
                    <div className="absolute bottom-2 right-2 rack-screw scale-75 opacity-50" />

                    <div className="flex items-center gap-6 px-4">
                      <div className="flex flex-col items-center gap-3">
                        <motion.button 
                          whileHover={{ scale: 1.1 }}
                          whileTap={{ scale: 0.9 }}
                          onClick={(e) => { e.stopPropagation(); playTrack(track); }}
                          className={cn(
                            "w-14 h-14 rounded-full flex items-center justify-center text-white shadow-xl transition-all border-2 border-black/20",
                            playingTrackId === track.id 
                              ? "bg-red-600 shadow-red-500/20" 
                              : "bg-stone-700 shadow-black/40 hover:bg-stone-600"
                          )}
                        >
                          {playingTrackId === track.id ? (
                            <Square size={20} fill="currentColor" />
                          ) : (
                            <Play size={24} fill="currentColor" className="ml-1" />
                          )}
                        </motion.button>
                        <VUMeter analyser={trackAnalysersRef.current[track.id] || null} className="h-16 w-1.5" />
                      </div>
                      
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-center mb-4">
                          <div className="flex-1 min-w-0">
                            {editingTrackId === track.id ? (
                              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="text"
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') renameTrack(track.id, editName);
                                    if (e.key === 'Escape') setEditingTrackId(null);
                                  }}
                                  autoFocus
                                  className="lcd-screen text-emerald-500 text-lg font-bold px-3 py-1 rounded-lg outline-none w-full border border-white/10"
                                />
                                <button 
                                  onClick={() => renameTrack(track.id, editName)}
                                  className="p-2 text-emerald-400 hover:bg-emerald-400/10 rounded-lg"
                                >
                                  <Check size={18} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2 group/title">
                                <h3 className="text-lg font-black truncate text-white tracking-tight uppercase amber-text-glow">{track.name}</h3>
                                <button 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingTrackId(track.id);
                                    setEditName(track.name);
                                  }}
                                  className="opacity-0 group-hover/title:opacity-100 p-1 text-slate-500 hover:text-indigo-400 transition-all"
                                >
                                  <Pencil size={14} />
                                </button>
                              </div>
                            )}
                            <div className="flex items-center gap-3 mt-1">
                              <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest">
                                {new Date(track.createdAt).toLocaleDateString()}
                              </span>
                              <div className="w-1 h-1 rounded-full bg-slate-700" />
                              <span className="text-[9px] font-black text-emerald-500/70 font-mono uppercase">
                                {formatTime(track.duration)}
                              </span>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button 
                              onClick={(e) => { e.stopPropagation(); deleteTrack(track.id); }}
                              className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-all border border-transparent hover:border-red-400/20"
                            >
                              <Trash2 size={18} />
                            </button>
                            <a 
                              href={track.url} 
                              download={`${track.name}.wav`}
                              onClick={(e) => e.stopPropagation()}
                              className="p-2 text-slate-500 hover:text-indigo-400 hover:bg-indigo-400/10 rounded-lg transition-all border border-transparent hover:border-indigo-400/20"
                            >
                              <Download size={18} />
                            </a>
                          </div>
                        </div>
                        
                        <div className="bg-black/40 p-3 rounded-xl border border-white/5 shadow-inner">
                          <div 
                            ref={(el) => {
                              waveformRefs.current[track.id] = el;
                              if (el) initWaveform(track);
                            }}
                            className="w-full opacity-60 group-hover:opacity-100 transition-opacity"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Mixer Controls Panel */}
                    <AnimatePresence>
                      {showMixer && selectedTrackId === track.id && (
                        <motion.div 
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="mt-8 pt-8 border-t border-white/5 px-4"
                        >
                          <div className="grid grid-cols-1 lg:grid-cols-4 gap-10">
                            {/* Gain & Pan */}
                            <div className="flex flex-col items-center justify-center gap-8 bg-black/20 rounded-2xl p-4 border border-white/5 shadow-inner">
                              <Knob 
                                label="Gain"
                                value={track.volume}
                                min={0}
                                max={1.5}
                                unit="x"
                                onChange={(val) => {
                                  setTracks(prev => prev.map(t => t.id === track.id ? { ...t, volume: val } : t));
                                }}
                              />
                              <Knob 
                                label="Pan"
                                value={track.pan}
                                min={-1}
                                max={1}
                                unit=""
                                onChange={(val) => {
                                  setTracks(prev => prev.map(t => t.id === track.id ? { ...t, pan: val } : t));
                                }}
                              />
                            </div>

                            {/* Dynamics & Space */}
                            <div className="space-y-6">
                              <div className="space-y-4">
                                <div className="flex justify-between items-center">
                                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                    <Activity size={14} className={theme.text} /> Compression
                                  </label>
                                  <div className="lcd-screen px-2 py-0.5 rounded text-emerald-500 text-[9px] font-mono">
                                    {Math.round(track.compression * 100)}%
                                  </div>
                                </div>
                                <input 
                                  type="range" min="0" max="1" step="0.01"
                                  value={track.compression}
                                  onChange={(e) => {
                                    const newVal = parseFloat(e.target.value);
                                    setTracks(prev => prev.map(t => t.id === track.id ? { ...t, compression: newVal } : t));
                                  }}
                                  className={cn("w-full h-1.5 bg-black rounded-full appearance-none cursor-pointer border border-white/5", `accent-${theme.primary}`)}
                                />
                              </div>

                              <div className="space-y-4">
                                <div className="flex justify-between items-center">
                                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                    <Wind size={14} className={theme.text} /> Reverb
                                  </label>
                                  <div className="lcd-screen px-2 py-0.5 rounded text-emerald-500 text-[9px] font-mono">
                                    {Math.round(track.reverb * 100)}%
                                  </div>
                                </div>
                                <input 
                                  type="range" min="0" max="1" step="0.01"
                                  value={track.reverb}
                                  onChange={(e) => {
                                    const newRev = parseFloat(e.target.value);
                                    setTracks(prev => prev.map(t => t.id === track.id ? { ...t, reverb: newRev } : t));
                                  }}
                                  className={cn("w-full h-1.5 bg-black rounded-full appearance-none cursor-pointer border border-white/5", `accent-${theme.primary}`)}
                                />
                              </div>
                            </div>

                            {/* Noise Reduction & Customization */}
                            <div className="space-y-6">
                              <div className="space-y-4">
                                <div className="flex justify-between items-center">
                                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                    <Mic size={14} className={theme.text} /> Noise Gate
                                  </label>
                                  <div className="lcd-screen px-2 py-0.5 rounded text-emerald-500 text-[9px] font-mono">
                                    {Math.round(track.gate * 100)}%
                                  </div>
                                </div>
                                <input 
                                  type="range" min="0" max="1" step="0.01"
                                  value={track.gate}
                                  onChange={(e) => {
                                    const newVal = parseFloat(e.target.value);
                                    setTracks(prev => prev.map(t => t.id === track.id ? { ...t, gate: newVal } : t));
                                  }}
                                  className={cn("w-full h-1.5 bg-black rounded-full appearance-none cursor-pointer border border-white/5", `accent-${theme.primary}`)}
                                />
                              </div>

                              <div className="space-y-4">
                                <div className="flex justify-between items-center">
                                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                    <Activity size={14} className={theme.text} /> High-Pass (HPF)
                                  </label>
                                  <div className="lcd-screen px-2 py-0.5 rounded text-emerald-500 text-[9px] font-mono">
                                    {Math.round(track.hpf)}Hz
                                  </div>
                                </div>
                                <input 
                                  type="range" min="0" max="500" step="10"
                                  value={track.hpf}
                                  onChange={(e) => {
                                    const newVal = parseInt(e.target.value);
                                    setTracks(prev => prev.map(t => t.id === track.id ? { ...t, hpf: newVal } : t));
                                  }}
                                  className={cn("w-full h-1.5 bg-black rounded-full appearance-none cursor-pointer border border-white/5", `accent-${theme.primary}`)}
                                />
                              </div>

                              <div className="space-y-4">
                                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                  <Settings2 size={14} className={theme.text} /> Track Color
                                </label>
                                <div className="flex flex-wrap gap-2">
                                  {['#6366f1', '#10b981', '#f43f5e', '#f59e0b', '#06b6d4', '#8b5cf6', '#ec4899', '#f97316'].map((color) => (
                                    <button
                                      key={color}
                                      onClick={() => {
                                        setTracks(prev => prev.map(t => t.id === track.id ? { ...t, color } : t));
                                        if (wavesurfers.current[track.id]) {
                                          wavesurfers.current[track.id].setOptions({
                                            waveColor: color,
                                            progressColor: `${color}88`,
                                            cursorColor: color
                                          });
                                        }
                                      }}
                                      className={cn(
                                        "w-5 h-5 rounded-lg transition-all border border-black/20",
                                        track.color === color ? "ring-2 ring-white ring-offset-2 ring-offset-slate-950 scale-110" : "opacity-40 hover:opacity-100"
                                      )}
                                      style={{ backgroundColor: color }}
                                    />
                                  ))}
                                </div>
                              </div>
                            </div>

                            {/* EQ */}
                            <div className="lg:col-span-1 space-y-4">
                              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                <Activity size={14} className={theme.text} /> 3-Band EQ
                              </label>
                              <div className="grid grid-cols-3 gap-3 bg-black/40 p-3 rounded-xl border border-white/5 shadow-inner">
                                {(['low', 'mid', 'high'] as const).map((band) => (
                                  <div key={band} className="space-y-2">
                                    <div className="flex justify-between items-center">
                                      <span className="text-[7px] text-slate-600 font-bold uppercase">{band}</span>
                                      <span className={cn("text-[7px] font-mono", theme.text)}>{track.eq[band]}dB</span>
                                    </div>
                                    <div className="h-24 bg-black/60 rounded flex items-end justify-center p-1.5 relative group">
                                      <input 
                                        type="range" min="-12" max="12" step="0.5"
                                        value={track.eq[band]}
                                        onChange={(e) => {
                                          const newVal = parseFloat(e.target.value);
                                          setTracks(prev => prev.map(t => t.id === track.id ? { ...t, eq: { ...t.eq, [band]: newVal } } : t));
                                        }}
                                        className="absolute inset-0 opacity-0 cursor-ns-resize"
                                        style={{ transform: 'rotate(-90deg)' }}
                                      />
                                      <div 
                                        className={cn("w-1.5 rounded-full transition-all", theme.bg)}
                                        style={{ height: `${((track.eq[band] + 12) / 24) * 100}%` }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>

                          {/* Channel Strip Footer */}
                          <div className="mt-8 flex justify-between items-center bg-slate-800/20 p-3 rounded-xl border border-slate-800/50">
                            <div className="flex gap-2">
                              <button 
                                onClick={() => {
                                  setTracks(prev => prev.map(t => t.id === track.id ? { ...t, isMuted: !t.isMuted } : t));
                                }}
                                className={cn(
                                  "px-4 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all border",
                                  track.isMuted 
                                    ? "bg-red-500 border-red-400 text-white" 
                                    : "bg-slate-800 border-slate-700 text-slate-400 hover:text-white"
                                )}
                              >
                                Mute
                              </button>
                            </div>
                            <div className="text-[9px] font-bold text-slate-600 uppercase tracking-widest">
                              Channel Strip: {track.name}
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ))
              )}
            </AnimatePresence>
          </div>
        </section>
      </main>

      <footer className="p-12 text-center border-t border-slate-900 mt-20">
        <div className="flex items-center justify-center gap-2 mb-4">
          <Activity size={16} className="text-indigo-500" />
          <span className="text-xs font-black uppercase tracking-widest text-slate-500">Studio One Engine v1.0</span>
        </div>
        <p className="text-[10px] text-slate-700 font-medium uppercase tracking-widest mb-2">
          High-Fidelity Audio Capture & Processing • No Data Leaves Your Device
        </p>
        <p className="text-[9px] text-slate-800 font-bold uppercase tracking-[0.4em] mb-6">
          Designed By Thad J Cornett
        </p>
        
        <div className="max-w-xs mx-auto p-4 bg-slate-900/50 border border-slate-800 rounded-2xl text-left">
          <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-2">
            <Settings2 size={12} className="text-indigo-500" /> Permanent Installation
          </h4>
          <p className="text-[9px] text-slate-600 leading-relaxed">
            To keep Studio One permanently on your laptop, use the <span className="text-slate-400 font-bold">Settings Gear</span> in the top-right of the AI Studio interface and select <span className="text-slate-400 font-bold">"Export to ZIP"</span>.
          </p>
        </div>
      </footer>

      {/* Export Modal */}
      <AnimatePresence>
        {showExportModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isExporting && setShowExportModal(false)}
              className="absolute inset-0 bg-slate-950/80 backdrop-blur-md"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden"
            >
              <div className={cn("p-6 border-b border-slate-800 flex justify-between items-center", theme.bg)}>
                <h3 className="text-lg font-black uppercase tracking-widest text-white flex items-center gap-3">
                  <Download size={20} /> Export Mix
                </h3>
                {!isExporting && (
                  <button onClick={() => setShowExportModal(false)} className="text-white/60 hover:text-white">
                    <XCircle size={24} />
                  </button>
                )}
              </div>

              <div className="p-8 space-y-8">
                {/* Format Selection */}
                <div className="space-y-4">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] block">Output Format</label>
                  <div className="grid grid-cols-2 gap-4">
                    {(['wav', 'mp3'] as const).map(f => (
                      <button
                        key={f}
                        onClick={() => setExportConfig(prev => ({ ...prev, format: f }))}
                        className={cn(
                          "py-4 rounded-2xl border-2 transition-all font-black uppercase tracking-widest text-xs",
                          exportConfig.format === f 
                            ? `${theme.border} ${theme.text} bg-slate-800/50` 
                            : "border-slate-800 text-slate-500 hover:border-slate-700"
                        )}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sample Rate Selection */}
                <div className="space-y-4">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] block">Sample Rate</label>
                  <div className="grid grid-cols-2 gap-4">
                    {[44100, 48000].map(sr => (
                      <button
                        key={sr}
                        onClick={() => setExportConfig(prev => ({ ...prev, sampleRate: sr }))}
                        className={cn(
                          "py-3 rounded-xl border transition-all font-mono text-xs",
                          exportConfig.sampleRate === sr 
                            ? `${theme.border} ${theme.text} bg-slate-800/50` 
                            : "border-slate-800 text-slate-500 hover:border-slate-700"
                        )}
                      >
                        {sr / 1000} kHz
                      </button>
                    ))}
                  </div>
                </div>

                {/* Bitrate for MP3 */}
                {exportConfig.format === 'mp3' && (
                  <div className="space-y-4">
                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] block">MP3 Bitrate</label>
                    <div className="grid grid-cols-3 gap-3">
                      {[128, 192, 320].map(br => (
                        <button
                          key={br}
                          onClick={() => setExportConfig(prev => ({ ...prev, bitrate: br }))}
                          className={cn(
                            "py-2 rounded-lg border transition-all font-mono text-[10px]",
                            exportConfig.bitrate === br 
                              ? `${theme.border} ${theme.text} bg-slate-800/50` 
                              : "border-slate-800 text-slate-500 hover:border-slate-700"
                          )}
                        >
                          {br} kbps
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Stems Option */}
                <div className="flex items-center justify-between p-4 bg-slate-950/50 rounded-2xl border border-slate-800">
                  <div>
                    <h4 className="text-xs font-black text-slate-300 uppercase tracking-widest mb-1">Export Stems</h4>
                    <p className="text-[9px] text-slate-500 uppercase font-bold tracking-wider">Individual tracks as separate files</p>
                  </div>
                  <button 
                    onClick={() => setExportConfig(prev => ({ ...prev, includeStems: !prev.includeStems }))}
                    className={cn(
                      "w-12 h-6 rounded-full transition-all relative p-1",
                      exportConfig.includeStems ? theme.bg : "bg-slate-800"
                    )}
                  >
                    <div className={cn(
                      "w-4 h-4 bg-white rounded-full transition-all shadow-lg",
                      exportConfig.includeStems ? "translate-x-6" : "translate-x-0"
                    )} />
                  </button>
                </div>

                {/* Export Action */}
                <button
                  onClick={handleExport}
                  disabled={isExporting}
                  className={cn(
                    "w-full py-5 rounded-2xl font-black uppercase tracking-[0.2em] text-sm transition-all shadow-2xl flex items-center justify-center gap-3",
                    isExporting ? "bg-slate-800 text-slate-500 cursor-wait" : `${theme.bg} text-white hover:scale-[1.02] active:scale-[0.98]`
                  )}
                >
                  {isExporting ? (
                    <>
                      <Activity className="animate-spin" size={20} />
                      Rendering...
                    </>
                  ) : (
                    <>
                      <Download size={20} />
                      Start Export
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
