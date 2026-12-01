import React from "react";

/** The shell in an iframe of a true device size, scaled to fit the page. */
export function Frame({ src, w, h, scale = 1, label }: { src: string; w: number; h: number; scale?: number; label: string }) {
  return (
    <figure className="a2-lab__frame">
      <div style={{ width: w * scale, height: h * scale }}>
        <iframe src={src} title={label} width={w} height={h} loading="lazy"
                style={{ transform: scale === 1 ? undefined : `scale(${scale})` }} />
      </div>
      <figcaption>{label} <a href={src} target="_blank" rel="noreferrer">open</a></figcaption>
    </figure>
  );
}

export function shellUrl(p: Record<string, string | number | null | undefined>) {
  const q = new URLSearchParams({ lab: "shell" });
  for (const [k, v] of Object.entries(p)) if (v != null && v !== "") q.set(k, String(v));
  return `/?${q.toString()}`;
}

