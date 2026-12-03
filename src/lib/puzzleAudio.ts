/**
 * パズル用の心地よい Web Audio API 効果音エンジン（世界地図・日本地図共通）
 * - 正解配置時：心地よいスナップ音＋コンボに応じて上昇するペンタトニック和音チャイム
 * - 5コンボごと・マイルストーン時：キラキラしたハーモニー和音
 * - モバイル対応端末では軽いハプティクス振動も連動
 */

let sharedAudioCtx: AudioContext | null = null;
let unlockListenersAttached = false;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * iPad / iOS Safari の自動再生制限を解除するため、最初のユーザー操作で
 * AudioContext を resume し、1サンプルの無音バッファを再生して確実にアンロックする
 */
export function unlockPuzzleAudio(): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore unlock errors
  }
}

function attachGlobalAudioUnlock() {
  if (unlockListenersAttached || typeof window === "undefined") return;
  unlockListenersAttached = true;

  const onFirstGesture = () => {
    unlockPuzzleAudio();
    if (sharedAudioCtx && sharedAudioCtx.state === "running") {
      window.removeEventListener("touchstart", onFirstGesture, true);
      window.removeEventListener("pointerdown", onFirstGesture, true);
      window.removeEventListener("click", onFirstGesture, true);
    }
  };

  window.addEventListener("touchstart", onFirstGesture, { capture: true, passive: true });
  window.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
  window.addEventListener("click", onFirstGesture, { capture: true, passive: true });
}

if (typeof window !== "undefined") {
  attachGlobalAudioUnlock();
}

// Cメジャースケール・ペンタトニック（連続正解するほど心地よく上昇）
const COMBO_SCALE = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
];

export type PuzzleSoundType = "snap" | "wrong" | "hint" | "clear";

export function playPuzzleFeedbackSound(
  type: PuzzleSoundType,
  enabled: boolean,
  options?: { combo?: number; isMilestone?: boolean },
) {
  // 軽いハプティクス（対応モバイル端末のみ・サウンドOFFでも控えめに反応しないようサウンドONまたは正解時のみ）
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      if (type === "snap") {
        const combo = options?.combo ?? 1;
        navigator.vibrate(combo >= 5 || options?.isMilestone ? [14, 24, 20] : 12);
      } else if (type === "clear") {
        navigator.vibrate([20, 40, 20, 40, 45]);
      } else if (type === "wrong") {
        navigator.vibrate([24, 30, 24]);
      }
    } catch {
      // ignore vibration errors
    }
  }

  if (!enabled) return;

  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const scheduleSound = () => {
      const now = ctx.currentTime;

      if (type === "snap") {
        const combo = Math.max(1, options?.combo ?? 1);
        const isMilestone = !!options?.isMilestone || combo % 5 === 0;
        const rootFreq = COMBO_SCALE[Math.min(combo - 1, COMBO_SCALE.length - 1)]!;

        // 1) ピースがカチッとハマる心地よいポップ・クリック音
        const popOsc = ctx.createOscillator();
        const popGain = ctx.createGain();
        popOsc.type = "triangle";
        popOsc.frequency.setValueAtTime(240, now);
        popOsc.frequency.exponentialRampToValueAtTime(620, now + 0.035);
        popGain.gain.setValueAtTime(0.16, now);
        popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
        popOsc.connect(popGain);
        popGain.connect(ctx.destination);
        popOsc.start(now);
        popOsc.stop(now + 0.06);

        // 2) メインの透明感あるチャイム音（コンボで音階上昇）
        const mainOsc = ctx.createOscillator();
        const mainGain = ctx.createGain();
        mainOsc.type = "sine";
        mainOsc.frequency.setValueAtTime(rootFreq, now + 0.015);
        mainOsc.frequency.exponentialRampToValueAtTime(rootFreq * 1.25, now + 0.09);
        mainGain.gain.setValueAtTime(0.001, now);
        mainGain.gain.linearRampToValueAtTime(0.18, now + 0.025);
        mainGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        mainOsc.connect(mainGain);
        mainGain.connect(ctx.destination);
        mainOsc.start(now + 0.01);
        mainOsc.stop(now + 0.25);

        // 3) 3コンボ以上はキラキラした倍音ハーモニーを追加
        if (combo >= 3) {
          const harmOsc = ctx.createOscillator();
          const harmGain = ctx.createGain();
          harmOsc.type = "triangle";
          harmOsc.frequency.setValueAtTime(rootFreq * 1.5, now + 0.055);
          harmGain.gain.setValueAtTime(0.1, now + 0.055);
          harmGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
          harmOsc.connect(harmGain);
          harmGain.connect(ctx.destination);
          harmOsc.start(now + 0.055);
          harmOsc.stop(now + 0.31);
        }

        // 4) マイルストーン（5コンボごと / 折り返し等）は華やかな3音アルペジオ
        if (isMilestone) {
          const chord = [rootFreq, rootFreq * 1.25, rootFreq * 1.5];
          chord.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            const t = now + 0.04 + idx * 0.045;
            osc.frequency.setValueAtTime(freq, t);
            gain.gain.setValueAtTime(0.11, t);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 0.34);
          });
        }
      } else if (type === "wrong") {
        // 優しめの低音ダブルタップ（不快感のないミス通知）
        [210, 160].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const t = now + idx * 0.075;
          osc.type = "triangle";
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.12, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.12);
        });
      } else if (type === "hint") {
        [659.25, 880].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const t = now + idx * 0.07;
          osc.type = "sine";
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.1, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.22);
        });
      } else if (type === "clear") {
        // クリア時の華やかなファンファーレ和音
        const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
        notes.forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const t = now + i * 0.085;
          osc.type = i === notes.length - 1 ? "triangle" : "sine";
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.16, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + (i === notes.length - 1 ? 0.65 : 0.34));
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + (i === notes.length - 1 ? 0.68 : 0.36));
        });
      }
    };

    // iPad / iOS Safari では suspended のまま start すると無音になるため、resume 完了後に再生する
    if (ctx.state === "suspended") {
      ctx.resume().then(scheduleSound).catch(() => {});
    } else {
      scheduleSound();
    }
  } catch {
    // ignore audio errors
  }
}
