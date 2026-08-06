// Define waveforms
const waveForms = [
    // 1. Gaussian pulses modulated by sine
    (x, t) => Math.exp(-Math.pow((x - 50) / 20, 2)) * Math.sin(t * 2),

    // 2. High-frequency noise overlay
    (x, t) => 0.4 * Math.sin(x * 0.12 + t) + 0.1 * Math.sin(x * 1.5 + t * 5),

    // 3. Spiked sine with decaying envelope
    (x, t) => Math.sin(x * 0.2 + t) * Math.exp(-((x % 100 - 50) ** 2) / 800),

    // 4. Glitchy bitwise style
    (x, t) => (((x + t * 40) & 15) < 8 ? 1 : -1) * 0.8,

    // 5. Layered harmonics
    (x, t) =>
        Math.sin(x * 0.05 + t) * 0.5 +
        Math.sin(x * 0.1 + t * 1.5) * 0.3 +
        Math.sin(x * 0.15 - t * 0.5) * 0.2,

    // 6. Interference pattern
    (x, t) => Math.sin(x * 0.1 + t) * Math.sin(x * 0.03 - t * 2),

    // 7. Smooth triangle modulation
    (x, t) => (2 / Math.PI) * Math.asin(Math.sin(x * 0.1 + t)),

    // 8. Organic flowing noise-like wave
    (x, t) =>
        Math.sin(x * 0.05 + t) +
        Math.sin(x * 0.08 - t * 0.5) * 0.5 +
        Math.sin(x * 0.15 + t * 2) * 0.2,

    // 9. Amplitude-modulated pulse
    (x, t) => Math.abs(Math.sin(x * 0.1)) * Math.sin(x * 0.05 + t),

    // 10. Noisy bumps
    (x, t) => 0.5 * Math.sin(x * 0.1 + t) + 0.4 * Math.random() - 0.2
];

// Create animated canvas waveform
function createCanvasWave(waveFn) {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 200;
    canvas.className = 'wave-canvas';

    const ctx = canvas.getContext('2d');
    let t = 0;
    const offset = Math.random() * 1000;
    let isActive = false;

    const secondaryFn = waveForms[(waveForms.indexOf(waveFn) + 3) % waveForms.length];
    const tertiaryFn = waveForms[(waveForms.indexOf(waveFn) + 5) % waveForms.length];

    const styles = getComputedStyle(document.documentElement);
    const tokenColor = (name, fallback) => (styles.getPropertyValue(name).trim() || fallback);
    const colors = {
        primary:   tokenColor('--color-primary',    '#1a1a1a'),
        mute:      tokenColor('--color-text-mute',  '#666'),
        faint:     tokenColor('--color-text-faint', '#777'),
        secondary: tokenColor('--color-secondary',  '#c9c9c9'),
    };

    function drawWave() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        t += 0.2;
        const time = isActive ? t + offset : 0;

        const allWaves = [
            { fn: waveFn,       color: colors.primary },
            { fn: secondaryFn,  color: colors.mute },
            { fn: tertiaryFn,   color: colors.faint }
        ];

        allWaves.forEach(({ fn, color }, layerIndex) => {
            ctx.beginPath();
            const points = [];

            for (let i = 0; i <= canvas.width; i++) {
                const waveY = fn(i, time);
                const posY = canvas.height / 2 + waveY * (canvas.height / 3.2);
                const posX = i;
                points.push({ x: posX, y: posY });

                if (i === 0) ctx.moveTo(posX, posY);
                else ctx.lineTo(posX, posY);
            }

            ctx.strokeStyle = isActive ? color : colors.secondary;
            ctx.lineWidth = 2 + (layerIndex === 0 ? 0.5 : -0.5);
            ctx.stroke();

            ctx.fillStyle = isActive ? color : colors.faint;
            points.forEach(pt => {
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 1, 0, Math.PI * 2);
                ctx.fill();
            });
        });

        requestAnimationFrame(drawWave);
    }

    drawWave();

    return {
        canvas,
        activate() {
            isActive = true;
        },
        deactivate() {
            isActive = false;
        }
    };
}
