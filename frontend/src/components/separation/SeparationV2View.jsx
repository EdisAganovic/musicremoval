import { ModelInfoBox } from "./ModelInfoBox";
import React, { useEffect, useState } from "react";
import {
  UploadCloud,
  FolderInput,
  FileAudio,
  Loader2,
  PlayCircle,
  AlertCircle,
} from "lucide-react";
import { TIGER_TARGETS, ROFORMER_MODELS } from "./separationConstants";
import { InfoHint } from "../audiostudio/components/InfoHint";
import { SeparationPresets } from "./SeparationPresets";
import { SeparationQueuePanel } from "./SeparationQueuePanel";
import { SeparationTimeCards } from "./SeparationTimeCards";
import { formatSpan, parseDurationText } from "./separationFormat";
import { separationAPI } from "../../api/index.js";
import GpuWorkloadStats from "../GpuWorkloadStats";
import { useLanguage } from "../../i18n/LanguageContext";

export const SeparationV2View = ({
  status,
  batchFiles,
  processingMode,
  setProcessingMode,
  setBatchFiles,
  setBatchId,
  setFile,
  file,
  fileInputRef,
  handleFileChange,
  dragging,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  libraryFilePath,
  metadata,
  handleReset,
  folderPath,
  setFolderPath,
  handleFolderScan,
  isScanning,
  currentStep,
  handleUpload,
  handleStartBatchProcessing,
  progress,
  model,
  setModel,
  roformerModel,
  setRoformerModel,
  tigerTarget,
  setTigerTarget,
  tigerOverlap,
  setTigerOverlap,
  skipDockerImage,
  setSkipDockerImage,
  isAudioOnlyInput,
  skipVideoEncoding,
  setSkipVideoEncoding,
  removeSilence,
  setRemoveSilence,
  superKeyframe,
  setSuperKeyframe,
  resolution,
  setResolution,
  error,
  resultFiles,
  handlePlayVocalsInBrowser,
  instrumentalFile,
  handlePlayInstrumentalInBrowser,
  onSendToStudio,
  onUseFile,
}) => {
  const { t } = useLanguage();
  const isBusy = ["uploading", "processing", "pending"].includes(status);
  const selectedBatchCount = batchFiles.filter((item) => item.selected).length;

  // Presets: everything that defines how a run is done
  const currentSettings = {
    model, roformerModel, tigerTarget, tigerOverlap, skipDockerImage,
    skipVideoEncoding, removeSilence, superKeyframe, resolution,
  };
  const applyPreset = (p) => {
    if (p.model !== undefined) setModel(p.model);
    if (p.roformerModel !== undefined) setRoformerModel(p.roformerModel);
    if (p.tigerTarget !== undefined) setTigerTarget(p.tigerTarget);
    if (p.tigerOverlap !== undefined) setTigerOverlap(p.tigerOverlap);
    if (p.skipDockerImage !== undefined) setSkipDockerImage(p.skipDockerImage);
    if (p.skipVideoEncoding !== undefined) setSkipVideoEncoding(p.skipVideoEncoding);
    if (p.removeSilence !== undefined) setRemoveSilence(p.removeSilence);
    if (p.superKeyframe !== undefined) setSuperKeyframe(p.superKeyframe);
    if (p.resolution !== undefined) setResolution(p.resolution);
  };

  // Time estimate for the chosen file and model, from earlier runs
  const mediaSeconds = metadata?.duration_seconds || parseDurationText(metadata?.duration);
  const [estimate, setEstimate] = useState(null);
  useEffect(() => {
    if (processingMode !== "single" || !file || !mediaSeconds) {
      setEstimate(null);
      return undefined;
    }
    let cancelled = false;
    separationAPI
      .estimate({ model, duration_seconds: mediaSeconds, tiger_target: model === "tiger" ? tigerTarget : undefined })
      .then((res) => !cancelled && setEstimate(res.data?.estimate || null))
      .catch(() => !cancelled && setEstimate(null));
    return () => {
      cancelled = true;
    };
  }, [processingMode, file, mediaSeconds, model, tigerTarget]);

  return (
    <div className="space-y-4 max-w-6xl mx-auto pb-8">
      <div className="grid gap-4 lg:grid-cols-2 lg:items-stretch">
        <section className="order-2 flex w-full flex-col rounded-2xl border border-white/10 bg-dark-900/60 p-3 shadow-xl">
          <p className="mb-2 px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">
            {t("sep.sourceHeader")}
          </p>
          <div className="mb-4 flex rounded-xl bg-dark-800 p-1">
            {[
              { id: "single", label: t("sep.modeSingle"), icon: UploadCloud },
              { id: "folder", label: t("sep.modeFolder"), icon: FolderInput },
            ].map((modeOption) => {
              const Icon = modeOption.icon;
              const { id, label } = modeOption;
              return (
              <button
                key={id}
                onClick={() =>
                  id === "single"
                    ? (setProcessingMode("single"),
                      setBatchFiles([]),
                      setBatchId(null))
                    : (setProcessingMode("folder"), setFile(null))
                }
                className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-bold transition ${
                  processingMode === id
                    ? "bg-primary-600 text-white shadow"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" /> {label}
              </button>
              );
            })}
          </div>

          {processingMode === "single" ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
                dragging
                  ? "border-primary-400 bg-primary-500/10"
                  : file
                    ? "border-emerald-500/40 bg-emerald-500/5"
                    : "border-white/15 bg-dark-800/50"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={handleFileChange}
                accept="audio/*,video/*"
              />
              {file ? (
                <>
                  <FileAudio className="mx-auto mb-2 h-7 w-7 text-emerald-400" />
                  <p
                    className="truncate text-sm font-bold text-white"
                    title={file.name}
                  >
                    {file.name}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-emerald-400">
                    <span>
                      {libraryFilePath
                        ? t("sep.fromLibraryReady")
                        : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}
                    </span>
                    {metadata?.duration && (
                      <>
                        <span className="text-gray-500">•</span>
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 font-mono font-bold text-emerald-300 border border-emerald-500/20">
                          ⏱️{" "}
                          {metadata.duration_minutes
                            ? `${metadata.duration_minutes} min`
                            : metadata.duration}{" "}
                          ({metadata.duration})
                        </span>
                      </>
                    )}
                  </div>
                  {!isBusy && (
                    <button
                      onClick={handleReset}
                      className="mt-3 text-xs font-bold text-gray-400 hover:text-white"
                    >
                      {t("sep.chooseAnother")}
                    </button>
                  )}
                </>
              ) : (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-3"
                >
                  <UploadCloud className="mx-auto mb-2 h-7 w-7 text-primary-400" />
                  <span className="text-sm font-bold text-white">
                    {t("sep.chooseAudioOrVideo")}
                  </span>
                  <span className="mt-1 block text-xs text-gray-500">
                    {t("sep.orDragHere")}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  value={folderPath || ""}
                  onChange={(e) => setFolderPath(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleFolderScan()}
                  placeholder={t("sep.pasteFolderPath")}
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-dark-800 px-3 py-2.5 text-xs text-white outline-none focus:border-primary-500"
                />
                <button
                  onClick={handleFolderScan}
                  disabled={!folderPath || isScanning}
                  className="rounded-xl bg-primary-600 px-4 text-xs font-bold text-white disabled:opacity-50"
                >
                  {isScanning ? t("sep.scanning") : t("sep.scan")}
                </button>
              </div>
              {batchFiles.length > 0 && (
                <p className="text-xs text-gray-400">
                  {t("sep.filesSelectedCount", { selected: selectedBatchCount, total: batchFiles.length })}
                </p>
              )}
            </div>
          )}
          <section className="mt-3 rounded-xl border border-primary-500/25 bg-dark-900/95 p-3 shadow-lg lg:mt-auto">
            <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
              <div className="text-xs text-gray-400">
                {isBusy
                  ? (currentStep && !currentStep.includes("Chunks Done") && !currentStep.startsWith("TIGER-DnR Multi-GPU")
                      ? currentStep
                      : t("sep.separatingStems"))
                  : processingMode === "single"
                  ? file
                    ? estimate
                      ? t("sep.readyWithEstimate", {
                          est: formatSpan(estimate.seconds),
                          low: formatSpan(estimate.low),
                          high: formatSpan(estimate.high),
                          runs: estimate.based_on,
                          plural: estimate.based_on !== 1 ? "s" : "",
                        })
                      : t("sep.readyToSeparate")
                    : t("sep.chooseFileToBegin")
                  : batchFiles.length
                  ? t("sep.filesReady", { count: selectedBatchCount })
                  : t("sep.scanFolderToBegin")}
              </div>
              <button
                onClick={
                  processingMode === "single"
                    ? handleUpload
                    : handleStartBatchProcessing
                }
                disabled={
                  isBusy ||
                  (processingMode === "single" ? !file : !selectedBatchCount)
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary-600 to-accent-600 px-5 py-2.5 text-sm font-black text-white shadow-lg disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
              >
                {isBusy ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <PlayCircle className="h-5 w-5" />
                )}{" "}
                {isBusy
                  ? t("sep.processing")
                  : processingMode === "single"
                  ? t("sep.startSeparation")
                  : t("sep.startBatchCount", { count: selectedBatchCount })}
              </button>
            </div>
            {isBusy || status === "completed" ? (
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-xs text-gray-400">
                  <span>
                    {status === "completed" ? t("sep.complete") : t("sep.progress")}
                  </span>
                  <span>{Math.round(progress)}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-dark-700">
                  <div
                    className="h-full bg-gradient-to-r from-primary-500 to-emerald-400 transition-all"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            ) : null}
          </section>
        </section>

        <section className="order-1 h-full rounded-2xl border border-white/10 bg-dark-900/60 p-4 shadow-xl">
          <SeparationPresets current={currentSettings} onApply={applyPreset} disabled={isBusy} />
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-black uppercase tracking-widest text-gray-500">
              {t("sep.stepChooseModel")}
            </label>
            <span className="text-[10px] text-primary-300">
              {model === "both" ? t("sep.recommended") : t("sep.selected")}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              { id: "both", label: "Spleeter + Demucs" },
              { id: "roformer", label: "Roformer BGM" },
              { id: "tiger", label: "TIGER-DnR" },
              { id: "demucs", label: "Demucs" },
              { id: "spleeter", label: "Spleeter" },
            ].map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setModel(id)}
                className={`rounded-lg border px-2 py-2 text-xs font-bold transition ${
                  model === id
                    ? "border-primary-400 bg-primary-600/25 text-white shadow-sm shadow-primary-500/20"
                    : "border-white/10 bg-dark-800 text-gray-400 hover:border-white/25 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <ModelInfoBox model={model} />

          <div className="mt-3">
            <div className="rounded-xl border border-white/5 bg-dark-800/50 p-3">
              <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
                {t("sep.modelSettings")}
              </p>
              {model === "roformer" ? (
                <select
                  value={roformerModel}
                  onChange={(e) => setRoformerModel(e.target.value)}
                  className="w-full rounded-lg border border-primary-500/30 bg-dark-900 px-3 py-2 text-xs text-white outline-none"
                >
                  {ROFORMER_MODELS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.key ? t(`sep.roformer.${item.key}.name`) : item.name}
                    </option>
                  ))}
                </select>
              ) : model === "tiger" ? (
                <>
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-gray-300">
                    {t("sep.whatToKeep")} <InfoHint topic="tigerTargets" />
                  </div>
                  <select
                    value={tigerTarget}
                    onChange={(e) => setTigerTarget(e.target.value)}
                    className="w-full rounded-lg border border-amber-500/30 bg-dark-900 px-3 py-2 text-xs text-white outline-none"
                  >
                    {TIGER_TARGETS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nameKey ? t(item.nameKey) : item.name}
                      </option>
                    ))}
                  </select>
                  <label className="mt-2 flex items-center justify-between text-xs text-gray-300">
                    <span>{t("sep.qualityOverlap")}</span>
                    <select
                      value={tigerOverlap}
                      onChange={(e) => setTigerOverlap(Number(e.target.value))}
                      className="rounded bg-dark-900 p-1"
                    >
                      <option value={50}>{t("sep.overlap50")}</option>
                      <option value={75}>{t("sep.overlap75")}</option>
                    </select>
                  </label>
                </>
              ) : (
                <p className="py-2 text-xs text-gray-500">
                  {t("sep.noExtraSettings")}
                </p>
              )}
              {["spleeter", "both"].includes(model) && (
                <label className="mt-2 flex cursor-pointer items-center justify-between rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-2 text-xs text-amber-100">
                  <span>
                    <strong className="block">{t("sep.skipDocker")}</strong>
                    <span className="text-[10px] text-amber-200/60">
                      {t("sep.skipDockerDesc")}
                    </span>
                  </span>
                  <input
                    className="h-4 w-4 accent-amber-400"
                    type="checkbox"
                    checked={skipDockerImage}
                    onChange={() => setSkipDockerImage(!skipDockerImage)}
                  />
                </label>
              )}
            </div>

            <div className="mt-3 rounded-xl border border-white/5 bg-dark-800/50 p-3">
              <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
                {t("sep.outputOptions")}
              </p>
              {!isAudioOnlyInput && (
                <p className="mb-2 text-xs text-gray-400">{t("sep.videoExportsNote")}</p>
              )}
              <div className="grid gap-2 sm:grid-cols-2 text-xs text-gray-300">
                {!isAudioOnlyInput && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-dark-900/60 px-2.5 py-2">
                    <span className="flex items-center gap-1.5">{t("sep.copyVideo")}<InfoHint topic="copyVideo" /></span>
                    <input
                      className="h-4 w-4 accent-primary-500"
                      type="checkbox"
                      checked={skipVideoEncoding}
                      onChange={() =>
                        setSkipVideoEncoding(!skipVideoEncoding)
                      }
                    />
                  </label>
                )}
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-dark-900/60 px-2.5 py-2">
                  <span className="flex items-center gap-1.5">{t("sep.removeSilence")}<InfoHint topic="removeSilence" /></span>
                  <input
                    className="h-4 w-4 accent-primary-500"
                    type="checkbox"
                    checked={removeSilence}
                    onChange={() => setRemoveSilence(!removeSilence)}
                  />
                </label>
                {!isAudioOnlyInput && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-dark-900/60 px-2.5 py-2">
                    <span className="flex items-center gap-1">
                      {t("sep.superKeyframe")}{" "}
                      <button
                        type="button"
                        title={t("sep.superKeyframeTitle")}
                        aria-label={t("sep.superKeyframeAria")}
                        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-gray-500 text-[10px] text-gray-400 hover:border-primary-400 hover:text-primary-300"
                      >
                        ?
                      </button>
                    </span>
                    <input
                      className="h-4 w-4 accent-primary-500"
                      type="checkbox"
                      checked={superKeyframe}
                      onChange={() => setSuperKeyframe(!superKeyframe)}
                    />
                  </label>
                )}
                {!isAudioOnlyInput && !skipVideoEncoding && (
                  <label className="flex items-center justify-between gap-2 rounded-lg bg-dark-900/60 px-2.5 py-2">
                    <span>{t("sep.resolution")}</span>
                    <select
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value)}
                      className="rounded bg-dark-800 p-1 text-xs"
                    >
                      <option value="4k">4K</option>
                      <option value="1080p">1080p</option>
                      <option value="720p">720p</option>
                      <option value="original">{t("sep.resOriginal")}</option>
                    </select>
                  </label>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* GPU progress and chunk status moved directly under model selection and file upload */}
      <GpuWorkloadStats />

      <SeparationQueuePanel
        onSendToStudio={onSendToStudio}
        onSeparateAgain={(job, modelId) => {
          onUseFile?.(job.file_path);
          setModel(modelId);
        }}
      />

      <SeparationTimeCards model={model} refreshKey={status} />

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          <AlertCircle className="mr-2 inline h-4 w-4" />
          {error}
        </div>
      )}

      {status === "completed" && resultFiles.length > 0 && (
        <section className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-bold text-white">{t("sep.separationComplete")}</p>
              <p className="text-xs text-emerald-300">{t("sep.resultReady")}</p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handlePlayVocalsInBrowser}
                className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-black text-dark-950"
              >
                {t("sep.playResult")}
              </button>
              {instrumentalFile && (
                <button
                  onClick={handlePlayInstrumentalInBrowser}
                  className="rounded-lg bg-primary-500 hover:bg-primary-400 px-3 py-2 text-xs font-bold text-dark-950 transition-colors"
                >
                  {t("sep.instrumental")}
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
