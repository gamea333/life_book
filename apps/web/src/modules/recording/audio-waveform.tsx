'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/class-names';

interface AudioWaveformProps {
  stream: MediaStream;
  /** Draw a flat line while paused. */
  active: boolean;
  className?: string;
}

/** Live waveform of the microphone, drawn on a canvas in the current text colour. */
export function AudioWaveform({ stream, active, className }: AudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || stream.getAudioTracks().length === 0) return;
    const audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    const source = audio.createMediaStreamSource(stream);
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;

    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = canvas.clientWidth * ratio;
      const height = canvas.clientHeight * ratio;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.clearRect(0, 0, width, height);
      context.lineWidth = 2 * ratio;
      context.strokeStyle = getComputedStyle(canvas).color;
      context.beginPath();
      if (active) analyser.getByteTimeDomainData(samples);
      const step = width / samples.length;
      for (let i = 0; i < samples.length; i++) {
        const value = active ? (samples[i] ?? 128) / 128 - 1 : 0;
        const y = height / 2 + value * (height / 2) * 0.9;
        if (i === 0) context.moveTo(0, y);
        else context.lineTo(i * step, y);
      }
      context.stroke();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void audio.close();
    };
  }, [stream, active]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn('text-primary h-16 w-full rounded-md', className)}
    />
  );
}
