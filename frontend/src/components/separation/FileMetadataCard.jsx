import React from "react";
import { motion, AnimatePresence } from "framer-motion";

export const FileMetadataCard = ({ metadata }) => {
  if (!metadata) return null;

  const items = [
    { label: "Duration", value: metadata.duration, icon: "🕒" },
    {
      label: "Resolution",
      value: metadata.resolution,
      icon: "📺",
      hidden: !metadata.is_video,
    },
    { label: "Audio Codec", value: metadata.audio_codec, icon: "🎵" },
    {
      label: "Video Codec",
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
                  {item.value || "Unknown"}
                </div>
              </div>
            )
        )}
      </motion.div>
    </AnimatePresence>
  );
};
