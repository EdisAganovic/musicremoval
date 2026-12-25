// Isolated manual UI fixture: generated tones and in-memory saves, no backend.
import React from 'react';
import { createRoot } from 'react-dom/client';
import axios from 'axios';
import AudioStudioTab from '../../src/components/AudioStudioTab';
import { LanguageProvider } from '../../src/i18n/LanguageContext';
import '../../src/index.css';

const flatPeaks = level => ({ min: Array(600).fill(-level), max: Array(600).fill(level) });
const project = { id: 'clip-qa', name: 'Clip editing QA', duration: 12, tracks: [
  { id: 'voice', name: 'Voice — 440 Hz', color: '#60a5fa', model: 'source' },
  { id: 'music', name: 'Music — 220 Hz', color: '#34d399', model: 'source' },
].map(t => ({ ...t, audio_url: `/qa/${t.id}.wav`, peaks: flatPeaks(.12), volume: .4, pan: 0, muted: false, solo: false, cuts: [] })) };
function tone(frequency, level) {
  const count = 44100 * 12;
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const str = (offset, text) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  str(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 44100, true); view.setUint32(28, 88200, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.sin(2 * Math.PI * frequency * i / 44100) * level, true);
  return buffer;
}
axios.defaults.adapter = async config => {
  const path = new URL(config.url, location.origin).pathname;
  let data;
  if (path.endsWith('.wav')) data = tone(path.includes('voice') ? 440 : 220, path.includes('_loud') ? 30000 : 4000);
  else if (path === '/api/project') data = { projects: [project] };
  else if (path === '/api/library') data = { files: [] };
  else if (path.endsWith('/save-state')) {
    const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    project.tracks = structuredClone(body.tracks);
    data = { status: 'saved', project: structuredClone(project) };
  } else if (path.endsWith('/normalize')) {
    const id = path.split('/').at(-2);
    project.tracks = project.tracks.map(t => t.id === id ? { ...t, audio_url: `/qa/${id}_loud.wav`, audio_version: 'peak', peaks: flatPeaks(.9) } : t);
    data = { status: 'normalized', project: structuredClone(project) };
  } else if (path === '/api/project/clip-qa') data = { project: structuredClone(project) };
  else throw new Error(`Unexpected fixture request: ${path}`);
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};
createRoot(document.getElementById('root')).render(<LanguageProvider><div style={{ height: '100vh', display: 'flex' }}>
  <AudioStudioTab />
</div></LanguageProvider>);
