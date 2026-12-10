import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useLanguage } from "../../i18n/LanguageContext";

export const FileMetadataCard = ({ metadata }) => {
  const { t } = useLanguage();
  if (!metadata) return null;

  const items = [
    { label: t("sep.v1.duration"), value: metadata.duration, icon: "🕒" },
    {
      label: t("sep.v1.resolution"),
      value: metadata.resolution,
      icon: "📺",
      hidden: !metadata.is_video,
    },
    { label: t("sep.v1.audioCodec"), value: metadata.audio_codec, icon: "🎵" },
    {
      label: t("sep.v1.videoCodec"),
      value: metadata.video_codec,
      icon: "🎞️",
      hidden: !metadata.is_video,
    },
  ];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="grid grid-cols-2 md:grid-cols-4 gap-3"
      >
        {items.map(
          (item, idx) =>
            !item.hidden && (
              <div
                key={idx}
                className="bg-dark-800/50 border border-white/5 p-3 rounded-xl backdrop-blur-sm shadow-lg"
              >
                <div className="text-[9px] uppercase tracking-widest text-gray-500 font-bold mb-1 flex items-center space-x-2">
                  <span>{item.icon}</span>
                  <span>{item.label}</span>
                </div>
                <div className="text-xs font-black text-white truncate">
                  {item.value || t("sep.v1.unknown")}
                </div>
              </div>
            )
        )}
      </motion.div>
    </AnimatePresence>
  );
};
