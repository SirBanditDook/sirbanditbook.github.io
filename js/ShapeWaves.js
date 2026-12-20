(() => {
  const root = document.querySelector('[data-shape-waves]');
  if (!root) return;

  const canvas = root.querySelector('canvas');
  const context = canvas?.getContext('2d', { alpha: false });
  if (!canvas || !context) {
    console.error('ShapeWaves could not create a 2D canvas context.');
    return;
  }

  const options = {
    text: '</>',
    fontFamily: 'monospace',
    fontWeight: 700,
    textSize: 0.35,
    cellSize: 12,
    dotSize: 0.75,
    color: '#7c3aed',
    hoverColor: '#ffffff',
    backgroundColor: '#000000',
    speed: 1,
    scale: 0.4,
    contrast: 1,
    brightness: 0.4,
    flow: 0,
    direction: 0,
    fade: 0.25,
    splashRadius: 20,
    splashStrength: 0.4,
    glow: 0.35,
    introDuration: 1.6
  };

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const maskCanvas = document.createElement('canvas');
  const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true });
  const pointer = { x: 0, y: 0, inside: false, lastX: 0, lastY: 0, lastTime: 0 };
  let width = 1;
  let height = 1;
  let dpr = 1;
  let cols = 1;
  let rows = 1;
  let cell = options.cellSize;
  let originY = 0;
  let charges = new Float32Array(1);
  let heights = new Float32Array(1);
  let previousHeights = new Float32Array(1);
  let maskPixels;
  let startTime = performance.now();
  let lastFrameTime = 0;
  let elapsedTime = 0;
  let driftX = 0;
  let driftY = 0;
  let frameId = 0;
  let ripplesActive = false;
  let visible = true;
  let disposed = false;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const fract = value => value - Math.floor(value);

  const colorToRgb = value => {
    const hex = value.replace('#', '');
    const normalized = hex.length === 3 ? [...hex].map(char => char + char).join('') : hex;
    const number = Number.parseInt(normalized, 16);
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
  };

  const rgbToCss = ([r, g, b]) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  const baseColor = colorToRgb(options.color);
  const highlightColor = colorToRgb(options.hoverColor);
  const backgroundColor = colorToRgb(options.backgroundColor);

  const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
  const smooth = value => value * value * (3 - 2 * value);

  const valueNoise = (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = smooth(x - x0);
    const ty = smooth(y - y0);
    const top = hash(x0, y0) * (1 - tx) + hash(x0 + 1, y0) * tx;
    const bottom = hash(x0, y0 + 1) * (1 - tx) + hash(x0 + 1, y0 + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };

  const fieldNoise = (x, y, time) => (
    valueNoise(x + time * 0.025, y - time * 0.018) * 0.67
    + valueNoise(x * 2.03 - time * 0.013 + 19, y * 2.03 + time * 0.021 - 7) * 0.33
  );

  const drawShape = (x, y, kind, size) => {
    const radius = cell * size * 0.5;
    context.beginPath();

    if (kind === 'circle') {
      context.arc(x, y, radius, 0, Math.PI * 2);
    } else if (kind === 'triangle') {
      context.moveTo(x, y - radius);
      context.lineTo(x + radius, y + radius);
      context.lineTo(x - radius, y + radius);
      context.closePath();
    } else {
      context.rect(x - radius, y - radius, radius * 2, radius * 2);
    }

    context.fill();
  };

  const makeMask = () => {
    const maskWidth = Math.max(1, Math.ceil(width / dpr));
    const maskHeight = Math.max(1, Math.ceil(height / dpr));
    maskCanvas.width = maskWidth;
    maskCanvas.height = maskHeight;
    maskContext.clearRect(0, 0, maskWidth, maskHeight);
    maskContext.fillStyle = '#fff';

    let fontSize = maskHeight * options.textSize;
    maskContext.font = `${options.fontWeight} ${fontSize}px ${options.fontFamily}`;
    const maxWidth = maskWidth * 0.9;
    const measuredWidth = maskContext.measureText(options.text).width;
    if (measuredWidth > maxWidth) {
      fontSize *= maxWidth / measuredWidth;
      maskContext.font = `${options.fontWeight} ${fontSize}px ${options.fontFamily}`;
    }
    maskContext.textAlign = 'center';
    maskContext.textBaseline = 'middle';
    maskContext.fillText(options.text, maskWidth / 2, maskHeight / 2, maxWidth);
    maskPixels = maskContext.getImageData(0, 0, maskWidth, maskHeight).data;
  };

  const resetRipples = () => {
    charges = new Float32Array(cols * rows);
    heights = new Float32Array(cols * rows);
    previousHeights = new Float32Array(cols * rows);
    ripplesActive = false;
  };

  const resize = () => {
    const bounds = root.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, Math.round(bounds.width * dpr));
    height = Math.max(1, Math.round(bounds.height * dpr));
    canvas.width = width;
    canvas.height = height;
    cols = Math.max(1, Math.round(width / (options.cellSize * dpr)));
    cell = width / cols;
    rows = Math.max(1, Math.floor(height / cell));
    originY = (height - rows * cell) / 2;
    resetRipples();
    makeMask();
    scheduleFrame();
  };

  const addSplash = (x, y, strength) => {
    const sigma = Math.max(0.5, (options.splashRadius * dpr / cell) * 0.5);
    const centerCol = (x * dpr) / cell - 0.5;
    const centerRow = (y * dpr - originY) / cell - 0.5;
    const reach = Math.ceil(sigma * 2.5);

    for (let row = Math.max(0, Math.floor(centerRow - reach)); row <= Math.min(rows - 1, Math.ceil(centerRow + reach)); row++) {
      for (let col = Math.max(0, Math.floor(centerCol - reach)); col <= Math.min(cols - 1, Math.ceil(centerCol + reach)); col++) {
        const dx = col - centerCol;
        const dy = row - centerRow;
        const index = row * cols + col;
        heights[index] = Math.min(1.2, heights[index] + strength * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma)));
      }
    }
    ripplesActive = true;
  };

  const updateRipples = delta => {
    let peak = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const index = row * cols + col;
        const left = row * cols + Math.max(0, col - 1);
        const right = row * cols + Math.min(cols - 1, col + 1);
        const up = Math.max(0, row - 1) * cols + col;
        const down = Math.min(rows - 1, row + 1) * cols + col;
        const value = heights[index];
        const laplacian = heights[left] + heights[right] + heights[up] + heights[down] - 4 * value;
        const velocity = (value - previousHeights[index]) * 0.94;
        const next = (value + velocity + 0.42 * laplacian) * Math.pow(0.972, delta * 60);
        previousHeights[index] = next;
        charges[index] = clamp(next, 0, 1);
        peak = Math.max(peak, charges[index]);
      }
    }

    [heights, previousHeights] = [previousHeights, heights];
    if (peak < 0.01) {
      heights.fill(0);
      previousHeights.fill(0);
      charges.fill(0);
      ripplesActive = false;
      return false;
    }
    return true;
  };

  const render = now => {
    frameId = 0;
    if (disposed || !visible || document.hidden) return;

    const delta = lastFrameTime ? Math.min(0.1, (now - lastFrameTime) / 1000) : 0;
    lastFrameTime = now;
    const animate = !reducedMotion.matches && options.speed > 0;
    if (animate) {
      elapsedTime += delta * options.speed;
      const direction = options.direction * Math.PI / 180;
      const travel = options.flow * cell * delta;
      driftX += Math.cos(direction) * travel;
      driftY += Math.sin(direction) * travel;
    }

    const hasRipples = ripplesActive ? updateRipples(delta) : false;
    const intro = reducedMotion.matches ? 1.66 : clamp((now - startTime) / (options.introDuration * 1000), 0, 1.66);
    const cssBackground = rgbToCss(backgroundColor);
    context.fillStyle = cssBackground;
    context.fillRect(0, 0, width, height);

    const scale = Math.max(0.05, 32 * cell * options.scale);
    const threshold = 0.5 + (0.5 - options.brightness) * 0.2;
    const cutoff = 2.8 * options.contrast;
    const maxMaskX = maskCanvas.width;
    const maxMaskY = maskCanvas.height;
    const introDone = intro >= 1.66;

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = (col + 0.5) * cell;
        const y = originY + (row + 0.5) * cell;
        const maskX = Math.floor(x / dpr);
        const maskY = Math.floor(y / dpr);
        const maskIndex = (maskY * maxMaskX + maskX) * 4 + 3;
        if (maskPixels && maskX < maxMaskX && maskY < maxMaskY && maskPixels[maskIndex] > 127) continue;

        const noise = fieldNoise((x + driftX) / scale, (y + driftY) / scale, elapsedTime);
        const tone = clamp((noise - threshold) * cutoff + 0.5, 0, 0.999);
        const band = Math.floor(tone * 3);
        const charge = charges[row * cols + col];
        const steppedBand = (band + Math.floor(charge * 3)) % 3;
        const shape = ['triangle', 'circle', 'square'][steppedBand];

        let reveal = 1;
        if (!introDone) {
          const radial = Math.hypot((x - width / 2) / (width / 2), (y - height / 2) / (height / 2)) * 0.707;
          const stagger = hash(col, row) * 0.16;
          reveal = clamp((intro - radial - stagger - 0.3) / 0.2, 0, 1);
          if (reveal <= 0) continue;
        }

        const fadeX = (x / width) * 2 - 1;
        const fadeY = (y / height) * 2 - 1;
        const edge = Math.pow((Math.pow(Math.abs(fadeX), 2.5) + Math.pow(Math.abs(fadeY), 2.5)) / 2, 1 / 2.5);
        const edgeAlpha = options.fade > 0 ? 1 - clamp((edge - (1 - options.fade * 2.2)) / (options.fade * 2.2), 0, 1) : 1;
        const brightnessFactor = edgeAlpha * reveal;
        if (brightnessFactor <= 0.02) continue;

        const blend = Math.max(clamp((charge - 0.15) / 0.7, 0, 1), reveal * 0.2);
        const tint = baseColor.map((component, index) => component + (highlightColor[index] - component) * blend);
        context.globalAlpha = brightnessFactor;
        context.fillStyle = rgbToCss(tint);
        if (options.glow > 0 && (charge > 0.2 || reveal < 1)) {
          context.shadowColor = rgbToCss(tint);
          context.shadowBlur = options.glow * 5 * dpr;
        } else {
          context.shadowBlur = 0;
        }
        drawShape(x, y, shape, options.dotSize);
      }
    }

    context.globalAlpha = 1;
    context.shadowBlur = 0;
    root.dataset.ready = 'true';
    if (animate || hasRipples || !introDone) scheduleFrame();
    else lastFrameTime = 0;
  };

  function scheduleFrame() {
    if (!frameId && !disposed) frameId = requestAnimationFrame(render);
  }

  const handlePointerMove = event => {
    const bounds = root.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const inside = x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height;
    if (inside) {
      const now = performance.now();
      const elapsed = pointer.inside ? Math.max(8, now - pointer.lastTime) : 16;
      const distance = pointer.inside ? Math.hypot(x - pointer.lastX, y - pointer.lastY) : 0;
      const speed = distance / elapsed * 1000;
      addSplash(x, y, Math.min(1, 0.22 + speed * 0.0006) * options.splashStrength);
      scheduleFrame();
      pointer.lastTime = now;
      pointer.lastX = x;
      pointer.lastY = y;
    }
    pointer.x = x;
    pointer.y = y;
    pointer.inside = inside;
  };

  const visibilityObserver = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting);
    if (visible) scheduleFrame();
  });
  const resizeObserver = new ResizeObserver(resize);
  visibilityObserver.observe(root);
  resizeObserver.observe(root);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  document.addEventListener('visibilitychange', scheduleFrame);
  reducedMotion.addEventListener('change', scheduleFrame);

  resize();

  window.addEventListener('pagehide', () => {
    disposed = true;
    if (frameId) cancelAnimationFrame(frameId);
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
    window.removeEventListener('pointermove', handlePointerMove);
    document.removeEventListener('visibilitychange', scheduleFrame);
    reducedMotion.removeEventListener('change', scheduleFrame);
  }, { once: true });
})();
