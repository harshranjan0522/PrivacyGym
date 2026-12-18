"use client";

import { useEffect, useRef, useState } from "react";

const colors = [
  [98, 155, 255],
  [175, 116, 255],
  [255, 105, 156],
  [255, 188, 105],
  [93, 230, 177],
  [76, 200, 245],
];
const waveInterval = 2400;
const waveDuration = 3 * waveInterval;
const travelDuration = 620;
const scanDuration = 1350;
const scanRegions = [
  { x: 0.76, y: 0.24 },
  { x: 0.24, y: 0.68 },
  { x: 0.23, y: 0.24 },
  { x: 0.73, y: 0.71 },
  { x: 0.51, y: 0.38 },
];

type Tracker = { guess: string; live: string };

function createWave(start: number, angle: number, color: number, phase: number) {
  return { start, x: Math.cos(angle), y: Math.sin(angle), color, phase };
}

export default function BenchmarkWaves() {
  const artRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const [tracker, setTracker] = useState<Tracker | null>(null);

  useEffect(() => {
    const art = artRef.current;
    const canvas = canvasRef.current;
    const title = titleRef.current;
    if (!art || !canvas || !title) return;

    const motion = window.matchMedia("(scripting: enabled) and (prefers-reduced-motion: no-preference)");
    if (!motion.matches || !canvas.animate) {
      art.removeAttribute("data-intro");
      return;
    }

    const titleFade = title.animate(
      [{ opacity: 1 }, { opacity: 0 }],
      { delay: 420, duration: 300, easing: "ease-out", fill: "both" },
    );
    let entrance: Animation | undefined;

    const stop = () => {
      titleFade.onfinish = null;
      titleFade.cancel();
      if (entrance) {
        entrance.onfinish = null;
        entrance.cancel();
      }
      motion.removeEventListener("change", finish);
      window.removeEventListener("resize", finish);
      window.removeEventListener("scroll", finish);
    };

    const finish = () => {
      art.removeAttribute("data-intro");
      stop();
    };

    titleFade.onfinish = () => {
      const { left, top, width, height } = art.getBoundingClientRect();
      entrance = canvas.animate(
        [
          { left: "0px", top: "0px", width: "100%", height: "100%", maskSize: "125% 100%" },
          { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, maskSize: "100% 100%" },
        ],
        { duration: 650, easing: "cubic-bezier(.45, 0, .22, 1)", fill: "both" },
      );
      entrance.onfinish = finish;
    };
    motion.addEventListener("change", finish);
    window.addEventListener("resize", finish);
    window.addEventListener("scroll", finish);

    return stop;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const marker = markerRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !marker) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const waves = [
      createWave(-2 * waveInterval, 0.62, 4, 0.9),
      createWave(-waveInterval, 2.6, 1, 2.7),
      createWave(0, 0.28, 0, 4.2),
    ];
    let lastAngle = 0.28;
    let lastColor = 0;
    let width = 0;
    let height = 0;
    let time = 0;
    let image: ImageData | undefined;
    let nextReadAt = 0;
    let scanStartedAt = -travelDuration;
    let scanIndex = 0;
    let destination = { x: 0.52, y: 0.46 };
    let origin = destination;
    let observedColor: string | undefined;
    let guess: string | undefined;
    let previousFrame: number | undefined;
    let frame = 0;
    let onScreen = false;

    const draw = () => {
      if (!image || !width || !height) return;

      const { width: columns, height: rows, data } = image;
      const tileWidth = width / columns;
      const tileHeight = height / rows;
      const scale = Math.max(width, height);

      const basePhase = time / 1900;
      const baseRed = 22 + 6 * Math.sin(basePhase);
      const baseGreen = 25 + 6 * Math.sin(basePhase + 2.1);
      const baseBlue = 37 + 7 * Math.sin(basePhase + 4.2);
      for (let pixel = 0; pixel < data.length; pixel += 4) {
        data[pixel] = baseRed;
        data[pixel + 1] = baseGreen;
        data[pixel + 2] = baseBlue;
        data[pixel + 3] = 255;
      }

      for (const wave of waves) {
        const progress = (time - wave.start) / waveDuration;
        const extent = (Math.abs(wave.x) * width + Math.abs(wave.y) * height) / (2 * scale);
        const front = -extent - 0.4 + progress * (2 * extent + 0.86);
        const [red, green, blue] = colors[wave.color];
        const [endRed, endGreen, endBlue] = colors[(wave.color + 1) % colors.length];

        for (let row = 0; row < rows; row++) {
          const y = ((row + 0.5) * tileHeight - height / 2) / scale;
          for (let column = 0; column < columns; column++) {
            const x = ((column + 0.5) * tileWidth - width / 2) / scale;
            const across = y * wave.x - x * wave.y;
            const bend = Math.sin(across * 8 + wave.phase + progress * 1.8) * 0.11;
            const distance = x * wave.x + y * wave.y - front + bend;
            const glow = Math.max(0, 1 - Math.abs(distance) / 0.29);
            const crest = Math.max(0, 1 - Math.abs(distance) / 0.085);
            const echo = Math.max(0, 1 - Math.abs(distance + 0.19) / 0.079);
            const brightness = 0.48 * glow ** 2 + 0.41 * crest + 0.24 * echo;
            if (brightness < 0.01) continue;

            const blend = Math.min(1, Math.max(0, 0.5 + 0.45 * Math.sin(across * 6 + wave.phase - progress * 4) + distance * 1.4));
            const pixel = (row * columns + column) * 4;
            data[pixel] += (red + (endRed - red) * blend - data[pixel]) * brightness;
            data[pixel + 1] += (green + (endGreen - green) * blend - data[pixel + 1]) * brightness;
            data[pixel + 2] += (blue + (endBlue - blue) * blend - data[pixel + 2]) * brightness;
          }
        }
      }

      context.putImageData(image, 0, 0);
    };

    const scan = () => {
      if (!image || !width || !height) return;

      if (time - scanStartedAt >= scanDuration) {
        origin = destination;
        const region = scanRegions[scanIndex % scanRegions.length];
        destination = {
          x: region.x + (Math.random() - 0.5) * 0.16,
          y: region.y + (Math.random() - 0.5) * 0.16,
        };
        scanIndex++;
        scanStartedAt += scanDuration;
        observedColor = undefined;
      }

      const elapsed = time - scanStartedAt;
      const progress = Math.min(1, elapsed / travelDuration);
      const eased = progress * progress * (3 - 2 * progress);
      const arc = 0.13 * Math.sin(Math.PI * eased);
      const dx = destination.x - origin.x;
      const dy = destination.y - origin.y;
      const x = origin.x + dx * eased - dy * arc;
      const y = origin.y + dy * eased + dx * arc;
      marker.style.transform = `translate3d(${x * width}px, ${y * height}px, 0)`;
      const phase = progress < 1 ? "scanning" : "detecting";
      if (marker.dataset.phase !== phase) marker.dataset.phase = phase;

      if (time < nextReadAt) return;
      const column = Math.floor(image.width * x);
      const row = Math.floor(image.height * y);
      const pixel = (row * image.width + column) * 4;
      const color = image.data[pixel] * 65536 + image.data[pixel + 1] * 256 + image.data[pixel + 2];
      const live = `#${color.toString(16).padStart(6, "0").toUpperCase()}`;

      guess ??= live;
      if (phase === "detecting") {
        observedColor ??= live;
        // Compare the arrival sample with the live tile after a short look.
        if (elapsed >= travelDuration + 300) guess = observedColor;
      }
      marker.style.setProperty("--sample-color", live);
      nextReadAt = time + 110;
      setTracker({ guess, live });
    };

    function animate(now: number) {
      if (previousFrame !== undefined) time += Math.min(now - previousFrame, 50);
      previousFrame = now;

      for (const [index, wave] of waves.entries()) {
        if (time - wave.start < waveDuration) continue;

        // Send the next wave along a distinct heading, with a different color.
        lastAngle += (0.32 + Math.random() * 1.36) * Math.PI;
        lastColor = (lastColor + 1 + Math.floor(Math.random() * (colors.length - 1))) % colors.length;
        waves[index] = createWave(wave.start + waveDuration, lastAngle, lastColor, Math.random() * 2 * Math.PI);
      }

      draw();
      scan();
      frame = requestAnimationFrame(animate);
    }

    function updateMotion() {
      cancelAnimationFrame(frame);
      previousFrame = undefined;
      if (onScreen && !motion.matches) frame = requestAnimationFrame(animate);
    }

    const resize = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      // Each canvas pixel becomes one rectangular tile with no gaps between tiles.
      canvas.width = Math.max(1, Math.round(width / 9));
      canvas.height = Math.max(1, Math.round(height / 7));
      image = context.createImageData(canvas.width, canvas.height);
      nextReadAt = time;
      draw();
      scan();
    });
    const intersection = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      updateMotion();
    });
    resize.observe(canvas);
    intersection.observe(canvas);
    motion.addEventListener("change", updateMotion);

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      motion.removeEventListener("change", updateMotion);
    };
  }, []);

  return (
    <figure ref={artRef} className="benchmark-art" data-intro="">
      <canvas ref={canvasRef} className="benchmark-waves" aria-hidden="true" />
      <span ref={titleRef} className="benchmark-intro-title" aria-hidden="true">PrivacyGym</span>
      <div className="wave-scan-area" aria-hidden="true">
        <div ref={markerRef} className="wave-target" />
      </div>
      {tracker && (
        <figcaption className="wave-tracker" aria-label="Simulated AI color tracker">
          <strong>Color tracker</strong>
          <span className="wave-reading">Guess <i style={{ backgroundColor: tracker.guess }} aria-hidden="true" /><code>{tracker.guess}</code></span>
          <span className="wave-reading">Live <i style={{ backgroundColor: tracker.live }} aria-hidden="true" /><code>{tracker.live}</code></span>
        </figcaption>
      )}
    </figure>
  );
}
