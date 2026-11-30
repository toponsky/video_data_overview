import { useState } from "react";

/** 视频列表里的小封面：加载失败或没有封面时退化成色块 */
export function Thumb({
  src,
  alt,
  color = "#38bdf8",
  type = "video",
}: {
  src?: string | null;
  alt: string;
  color?: string;
  type?: "video" | "short";
}) {
  const [broken, setBroken] = useState(false);
  const cls = "h-11 w-11 shrink-0 overflow-hidden rounded-md border border-line/80 bg-[#0a1119]";

  if (!src || broken) {
    return (
      <div className={`${cls} relative grid place-items-center`} title="暂无封面">
        <div
          className="absolute inset-0 opacity-25"
          style={{ background: `linear-gradient(135deg, ${color}, transparent 70%)` }}
        />
        <span className="relative text-[9px] text-dim-2">{type === "short" ? "S" : "—"}</span>
      </div>
    );
  }

  return (
    <div className={cls}>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="h-full w-full object-cover transition duration-200 hover:scale-105"
      />
    </div>
  );
}
