export interface AudioTrack {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  duration: number;
  volume: number;
  pan: number;
  reverb: number;
  compression: number;
  gate: number;
  hpf: number;
  isMuted: boolean;
  color?: string;
  eq: {
    low: number;
    mid: number;
    high: number;
  };
  createdAt: number;
}

export interface MasterSettings {
  volume: number;
  compression: number;
  reverb: number;
  eq: {
    low: number;
    mid: number;
    high: number;
  };
}

export type ThemeColor = 'indigo' | 'emerald' | 'rose' | 'amber' | 'cyan';

export interface RecordingState {
  isRecording: boolean;
  duration: number;
  analyser: AnalyserNode | null;
}
