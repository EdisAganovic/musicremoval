import React from "react";
import { motion } from "framer-motion";
import { Music, Zap } from "lucide-react";
import { TIGER_TARGETS, ROFORMER_MODELS } from "./separationConstants";
import { InfoHint } from "../audiostudio/components/InfoHint";

export const ModelSettingsPanel = ({
  model,
  roformerModel,
  setRoformerModel,
  roformerBatchSize,
  setRoformerBatchSize,
  tigerTarget,
  setTigerTarget,
  tigerOverlap,
  setTigerOverlap,
  tigerBatchSize,
  setTigerBatchSize,
  demucsJobs,
  setDemucsJobs
}) => {
  return (
    <>
      {/* Roformer Architecture Dropdown */}
      {model === "roformer" && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gradient-to-r from-primary-950/40 via-dark-900 to-primary-950/40 p-4 rounded-xl border border-primary-500/30 shadow-lg mb-6 max-w-2xl mx-auto"
        >
          <div className="flex flex-col space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-primary-300 uppercase tracking-wider flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5" />
                <span>Roformer BGM Neural Checkpoint</span>
              </label>
              <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                NVIDIA CUDA Accelerated
              </span>
            </div>

            <div className="relative">
              <select
                value={roformerModel}
                onChange={(e) => setRoformerModel(e.target.value)}
                style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
                className="w-full bg-[#0f172a] border border-primary-500/40 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-medium text-white shadow-inner focus:outline-none focus:border-primary-400 focus:ring-1 focus:ring-primary-400 cursor-pointer appearance-none pr-10"
              >
                {ROFORMER_MODELS.map((item) => (
                  <option key={item.id} value={item.id} style={{ backgroundColor: '#0f172a', color: '#f8fafc' }} className="bg-[#0f172a] text-gray-100 py-2">
                    {item.name} [{item.badge}]
                  </option>
                ))}
              </select>
              <div className="absolute inset-y-0 right-0 flex items-center px-3 pointer-events-none text-primary-400">
                <svg className="w-4 h-4 fill-current" viewBox="0 0 20 20">
                  <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                </svg>
              </div>
            </div>

            <p className="text-xs text-gray-400 italic pt-0.5">
              💡 {ROFORMER_MODELS.find(m => m.id === roformerModel)?.desc}
            </p>

            {/* Roformer Batch Size Selector */}
            <div className="flex items-center justify-between pt-2 border-t border-white/5">
              <div className="flex flex-col">
                <span className="text-xs font-bold text-gray-200">Roformer Batch Size</span>
                <span className="text-[10px] text-gray-400">
                  GPU parallel chunk throughput (Recommended: 4 for 10-16GB VRAM)
                </span>
              </div>
              <div className="flex items-center gap-1.5 bg-dark-950 p-1 rounded-lg border border-white/5">
                {[1, 2, 4, 8].map(bs => (
                  <button
                    key={`roformer-bs-${bs}`}
                    type="button"
                    onClick={() => setRoformerBatchSize(bs)}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${roformerBatchSize === bs ? 'bg-primary-600 text-white shadow-sm shadow-primary-500/30' : 'text-gray-400 hover:text-white'}`}
                  >
                    {bs}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* TIGER-DnR Options Panel */}
      {model === "tiger" && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gradient-to-r from-amber-950/40 via-dark-900 to-amber-950/40 p-4 rounded-xl border border-amber-500/30 shadow-lg mb-6 max-w-2xl mx-auto"
        >
          <div className="flex flex-col space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                <span>🐯 TIGER-DnR 3-Stem Extraction Engine</span>
              </label>
              <span className="text-[10px] font-semibold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                PyTorch CUDA Tensor Cores (FP16)
              </span>
            </div>

            {/* Target Stem Selector */}
            <div className="space-y-1">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-300 uppercase">Target Extraction Track: <InfoHint topic="tigerTargets" /></span>
              <div className="relative">
                <select
                  value={tigerTarget}
                  onChange={(e) => setTigerTarget(e.target.value)}
                  style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
                  className="w-full bg-[#0f172a] border border-amber-500/40 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-medium text-white shadow-inner focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400 cursor-pointer appearance-none pr-10"
                >
                  {TIGER_TARGETS.map((t) => (
                    <option key={t.id} value={t.id} style={{ backgroundColor: '#0f172a', color: '#f8fafc' }} className="bg-[#0f172a] text-gray-100 py-2">
                      {t.name}
                    </option>
                  ))}
                </select>
                <div className="absolute inset-y-0 right-0 flex items-center px-3 pointer-events-none text-amber-400">
                  <svg className="w-4 h-4 fill-current" viewBox="0 0 20 20">
                    <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                  </svg>
                </div>
              </div>
              <p className="text-xs text-gray-400 italic pt-0.5">
                💡 {TIGER_TARGETS.find(t => t.id === tigerTarget)?.desc}
              </p>
            </div>

            {/* Overlap & Quality Selector */}
            <div className="flex items-center justify-between pt-2 border-t border-white/5">
              <div className="flex flex-col">
                <span className="text-xs font-bold text-gray-200">Overlap Precision (Hann Window)</span>
                <span className="text-[10px] text-gray-400">
                  {tigerOverlap >= 75 ? "4-pass smooth crossfade (Best for classical & complex scores)" : "Standard 2-pass crossfade (Fast - 4.8x realtime)"}
                </span>
              </div>
              <div className="flex items-center gap-2 bg-dark-950 p-1 rounded-lg border border-white/5">
                <button
                  type="button"
                  onClick={() => setTigerOverlap(50)}
                  className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${tigerOverlap === 50 ? 'bg-amber-600 text-white' : 'text-gray-400 hover:text-white'}`}
                >
                  50% (Fast)
                </button>
                <button
                  type="button"
                  onClick={() => setTigerOverlap(75)}
                  className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${tigerOverlap === 75 ? 'bg-amber-600 text-white' : 'text-gray-400 hover:text-white'}`}
                >
                  75% (Ultra-HQ)
                </button>
              </div>
            </div>

            {/* TIGER Batch Size Selector */}
            <div className="flex items-center justify-between pt-2 border-t border-white/5">
              <div className="flex flex-col">
                <span className="text-xs font-bold text-gray-200">Inference Batch Size</span>
                <span className="text-[10px] text-gray-400">
                  Parallel audio windows processed on GPU (Default: 8 for 10-16GB VRAM)
                </span>
              </div>
              <div className="flex items-center gap-1.5 bg-dark-950 p-1 rounded-lg border border-white/5">
                {[2, 4, 8, 12, 16].map(bs => (
                  <button
                    key={`tiger-bs-${bs}`}
                    type="button"
                    onClick={() => setTigerBatchSize(bs)}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${tigerBatchSize === bs ? 'bg-amber-600 text-white shadow-sm shadow-amber-500/30' : 'text-gray-400 hover:text-white'}`}
                  >
                    {bs}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* Demucs Multi-GPU Parallel Jobs Panel */}
      {(model === "demucs" || model === "both") && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-dark-900 p-4 rounded-xl border border-primary-400/25 shadow-lg mb-6 max-w-2xl mx-auto"
        >
          <div className="flex flex-col space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-primary-400 uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5" />
                <span>Demucs Multi-GPU Parallel Jobs</span>
              </label>
              <span className="text-[10px] font-semibold text-primary-400 bg-primary-400/10 px-2 py-0.5 rounded-full border border-primary-400/20">
                Multi-GPU CUDA Dispatch
              </span>
            </div>
            <div className="flex items-center justify-between pt-1">
              <div className="flex flex-col">
                <span className="text-xs font-bold text-gray-200">Parallel Segment Jobs</span>
                <span className="text-[10px] text-gray-400">
                  Splits audio across all available GPUs simultaneously
                </span>
              </div>
              <div className="flex items-center gap-1.5 bg-dark-950 p-1 rounded-lg border border-white/5">
                {[1, 2, 4].map(j => (
                  <button
                    key={`demucs-jobs-${j}`}
                    type="button"
                    onClick={() => setDemucsJobs(j)}
                    className={`px-2.5 py-1 rounded text-xs font-bold transition-colors ${demucsJobs === j ? 'bg-primary-500 text-dark-950 shadow-sm' : 'text-gray-400 hover:text-white'}`}
                  >
                    {j} {j === 1 ? 'Job' : 'Jobs'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </>
  );
};
