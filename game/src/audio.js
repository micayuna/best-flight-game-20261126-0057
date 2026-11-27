// Procedural sound, all WebAudio, no files: an engine hum that follows the
// throttle, wind that follows speed, a chime for each ring, a thud for a crash
// and a little arpeggio for a landing. Created on the first user gesture.

export function createAudio() {
  let ctx = null;
  let engineOsc = null;
  let engineOsc2 = null;
  let engineGain = null;
  let windGain = null;
  let windFilter = null;
  let muted = false;

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      // Engine: two detuned saws through a lowpass.
      engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 62;
      engineOsc2 = ctx.createOscillator();
      engineOsc2.type = 'sawtooth';
      engineOsc2.frequency.value = 93;
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineOsc.connect(engineFilter);
      engineOsc2.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(ctx.destination);
      engineOsc.start();
      engineOsc2.start();
      // Wind: looped noise through a bandpass.
      const length = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 700;
      windFilter.Q.value = 0.6;
      windGain = ctx.createGain();
      windGain.gain.value = 0;
      noise.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(ctx.destination);
      noise.start();
      return true;
    } catch {
      ctx = null;
      return false;
    }
  }

  function blip(freq, when, dur, type, vol) {
    const osc = ctx.createOscillator();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(vol, when + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(when);
    osc.stop(when + dur + 0.05);
  }

  return {
    /** Call on any gesture; safe to call repeatedly. */
    unlock() {
      ensure();
    },
    /** Continuous engine + wind, driven by throttle (0..1) and speed (0..1). */
    setFlight(throttle, speedNorm, flying) {
      if (!ctx || muted) return;
      const t = ctx.currentTime;
      const target = flying ? 0.045 + throttle * 0.05 : 0;
      engineGain.gain.setTargetAtTime(target, t, 0.15);
      engineOsc.frequency.setTargetAtTime(58 + throttle * 46, t, 0.15);
      engineOsc2.frequency.setTargetAtTime(87 + throttle * 69, t, 0.15);
      windGain.gain.setTargetAtTime(flying ? speedNorm * 0.05 : 0, t, 0.2);
      windFilter.frequency.setTargetAtTime(500 + speedNorm * 900, t, 0.2);
    },
    ring() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      blip(880, t, 0.35, 'sine', 0.16);
      blip(1318.5, t + 0.07, 0.4, 'sine', 0.12);
    },
    crash() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      const length = ctx.sampleRate * 0.35;
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 0.5;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(t);
      blip(55, t, 0.5, 'sine', 0.4);
    },
    land() {
      if (!ensure() || muted) return;
      const t = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => blip(f, t + i * 0.09, 0.5, 'triangle', 0.14));
    },
    click() {
      if (!ensure() || muted) return;
      blip(660, ctx.currentTime, 0.08, 'square', 0.05);
    },
    toggleMute() {
      muted = !muted;
      if (ctx && engineGain) {
        engineGain.gain.value = 0;
        windGain.gain.value = 0;
      }
      return muted;
    },
  };
}
