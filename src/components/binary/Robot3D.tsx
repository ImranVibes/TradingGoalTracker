"use client";

import React, { useEffect, useRef, useState } from "react";
import Script from "next/script";

/**
 * Real 3D robot intro.
 *
 * The model is a normal glTF file at /public/models/robot.glb. To use your own
 * Spline robot: open the scene in Spline and export as glTF/GLB, then replace
 * that file. The loader, camera and animation below need no changes.
 */
const MODEL_URL = "/models/robot.glb";

const STYLES = `
.bxr-scene { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.bxr-glow {
  position: absolute; left: 50%; top: 56%; width: min(680px, 96vw); height: min(680px, 96vw);
  transform: translate(-50%, -50%); border-radius: 9999px;
  background: radial-gradient(circle, rgba(14,165,233,0.20) 0%, rgba(14,165,233,0.06) 42%, transparent 68%);
  animation: bxrGlow 3.4s ease-in-out forwards;
}
.bxr-robot {
  position: absolute; left: 50%; bottom: 8vh; width: min(460px, 86vw); height: min(460px, 60vh);
  transform: translate(-50%, 78vh);
  animation: bxrRise 3.6s cubic-bezier(.22,.9,.28,1) forwards;
  will-change: transform, opacity;
}
.bxr-robot model-viewer { width: 100%; height: 100%; background: transparent; --poster-color: transparent; }
@keyframes bxrRise {
  0%   { transform: translate(-50%, 78vh) scale(.9); opacity: 0; }
  14%  { opacity: 1; }
  44%  { transform: translate(-50%, 0) scale(1); opacity: 1; }
  60%  { transform: translate(-50%, 0) scale(1); opacity: 1; }
  80%  { transform: translate(-50%, -2vh) scale(1.03); opacity: .45; }
  100% { transform: translate(-50%, -5vh) scale(1.05); opacity: 0; }
}
@keyframes bxrGlow { 0% { opacity: 0; } 45% { opacity: 1; } 100% { opacity: .25; } }
@media (prefers-reduced-motion: reduce) {
  .bxr-robot, .bxr-glow { animation-duration: .01s; }
}
`;

export function Robot3D() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);

  // model-viewer is a custom element; wait for it to upgrade before showing the
  // stage so the intro never plays over an empty box.
  useEffect(() => {
    let cancelled = false;
    const mark = () => {
      if (!cancelled) setReady(true);
    };
    if (typeof window !== "undefined" && customElements.get("model-viewer")) {
      mark();
      return;
    }
    customElements
      .whenDefined("model-viewer")
      .then(mark)
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const el = ref.current?.querySelector("model-viewer") as any;
    if (!el) return;
    const onLoad = () => setReady(true);
    el.addEventListener("load", onLoad);
    return () => el.removeEventListener("load", onLoad);
  }, []);

  return (
    <>
      <Script type="module" src="/vendor/model-viewer.min.js" strategy="afterInteractive" />
      <style>{STYLES}</style>
      <div className="bxr-scene" aria-hidden="true">
        <div className="bxr-glow" />
        <div className="bxr-robot" ref={ref} style={{ opacity: ready ? undefined : 0 }}>
          {React.createElement("model-viewer", {
            src: MODEL_URL,
            alt: "3D trading robot",
            autoplay: true,
            "animation-name": "Idle",
            "camera-orbit": "0deg 80deg 10m",
            "camera-target": "auto",
            "field-of-view": "35deg",
            "min-camera-orbit": "auto 70deg 4m",
            "max-camera-orbit": "auto 95deg 12m",
            "shadow-intensity": "1",
            "shadow-softness": "0.8",
            exposure: "1.1",
            "environment-image": "neutral",
            "interaction-prompt": "none",
            "disable-zoom": true,
            "disable-pan": true,
            "disable-tap": true,
            "touch-action": "none",
          })}
        </div>
      </div>
    </>
  );
}
