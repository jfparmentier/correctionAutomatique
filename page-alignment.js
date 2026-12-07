/* Local registration of printed PDF content. No OCR, network, or dependency.
   A one-way distance-to-ink score tolerates added handwriting on the scan. */
(() => {
  'use strict';
  const WIDTH = 600;
  function inkImage(canvas, width, height) {
    const sample = document.createElement('canvas'); sample.width = width; sample.height = height;
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); ctx.drawImage(canvas, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data, mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      mask[i] = (r + g + b) / 3 < 175 && Math.max(r, g, b) - Math.min(r, g, b) < 85 ? 1 : 0;
    }
    return mask;
  }
  function features(mask, width, height) {
    const cells = new Map(), cellSize = 32;
    for (let y = Math.ceil(height * .04); y < height * .96; y++) {
      for (let x = Math.ceil(width * .04); x < width * .96; x++) {
        const i = y * width + x;
        if (!mask[i] || (mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width])) continue;
        const key = `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push([x / width - .5, y / height - .5]);
      }
    }
    const points = [];
    for (const cell of cells.values()) {
      const count = Math.min(12, cell.length);
      for (let i = 0; i < count; i++) points.push(cell[Math.floor((i + .5) * cell.length / count)]);
    }
    return points;
  }
  function distanceMap(mask, width, height) {
    const distance = new Float32Array(mask.length);
    for (let i = 0; i < mask.length; i++) distance[i] = mask[i] ? 0 : width + height;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x && distance[i - 1] + 1 < distance[i]) distance[i] = distance[i - 1] + 1;
      if (y && distance[i - width] + 1 < distance[i]) distance[i] = distance[i - width] + 1;
    }
    for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      if (x < width - 1 && distance[i + 1] + 1 < distance[i]) distance[i] = distance[i + 1] + 1;
      if (y < height - 1 && distance[i + width] + 1 < distance[i]) distance[i] = distance[i + width] + 1;
    }
    return distance;
  }
  function subset(points, count) {
    if (points.length <= count) return points;
    return Array.from({ length: count }, (_, i) => points[Math.floor((i + .5) * points.length / count)]);
  }
  function evaluator(scan, points, width, height) {
    const mask = inkImage(scan, width, height);
    const distances = distanceMap(mask, width, height);
    const cutoff = width / 100;
    const evaluate = p => {
      const angle = p.angle * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
      let total = 0, inliers = 0;
      for (const [px, py] of points) {
        const x = width * .5 + p.scale * (cos * px * width - sin * py * height) + p.dx * width;
        const y = height * .5 + p.scale * (sin * px * width + cos * py * height) + p.dy * height;
        let d = cutoff;
        if (x >= 0 && y >= 0 && x < width - 1 && y < height - 1) {
          const x0 = Math.floor(x), y0 = Math.floor(y), a = x - x0, b = y - y0, i = y0 * width + x0;
          d = (1 - b) * ((1 - a) * distances[i] + a * distances[i + 1]) + b * ((1 - a) * distances[i + width] + a * distances[i + width + 1]);
        }
        total += Math.min(cutoff, d);
        if (d <= width / 300) inliers++;
      }
      return { score: total / points.length, inliers: inliers / points.length };
    };
    evaluate.density = mask.reduce((sum, value) => sum + value, 0) / mask.length;
    return evaluate;
  }
  function candidates(center, radius, step) {
    const result = [];
    for (let i = -Math.round(radius / step); i <= Math.round(radius / step); i++) result.push(center + i * step);
    return result;
  }
  function optimize(evaluate, initial, ranges) {
    let best = { ...initial, ...evaluate(initial) };
    for (const scale of ranges.scale) for (const angle of ranges.angle) {
      for (const dx of ranges.dx) for (const dy of ranges.dy) {
        const p = { scale, angle, dx, dy }, value = evaluate(p);
        if (value.score < best.score) best = { ...p, ...value };
      }
    }
    return best;
  }
  function prepareReference(reference) {
    const ratio = reference.height / reference.width, height = Math.round(WIDTH * ratio);
    return { ratio, points: features(inkImage(reference, WIDTH, height), WIDTH, height) };
  }
  async function estimate(reference, scan) {
    const prepared = reference.points ? reference : prepareReference(reference);
    const { ratio, points } = prepared;
    if (Math.abs(scan.height / scan.width / ratio - 1) > .06) return { matched: false, reason: 'Orientation ou proportions différentes du gabarit.' };
    const height = Math.round(WIDTH * ratio);
    if (points.length < 150) return { matched: false, reason: 'Pas assez de repères imprimés dans le gabarit.' };
    const identity = { scale: 1, angle: 0, dx: 0, dy: 0 };
    const fine = evaluator(scan, subset(points, 1600), WIDTH, height), before = fine(identity);
    if (fine.density < .001 || fine.density > .35) return { matched: false, reason: 'Pas assez de repères imprimés exploitables sur la copie.' };
    if (before.score < .18 && before.inliers > .97) return { matched: true, ...identity, score: before.score, before: before.score, inliers: before.inliers };
    await new Promise(resolve => setTimeout(resolve, 0));
    const smallWidth = 240, smallHeight = Math.round(smallWidth * ratio);
    const coarse = evaluator(scan, subset(points, 500), smallWidth, smallHeight);
    let best = optimize(coarse, identity, {
      scale: candidates(.975, .125, .025), angle: candidates(0, 3, 1), dx: candidates(0, .05, .0125), dy: candidates(0, .05, .0125)
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    best = optimize(fine, best, {
      scale: candidates(best.scale, .015, .005), angle: candidates(best.angle, .75, .25), dx: candidates(best.dx, .01, .0025), dy: candidates(best.dy, .01, .0025)
    });
    // Smooth distance interpolation makes a small final coordinate search useful.
    for (const step of [1, .5, .25]) {
      for (let iteration = 0; iteration < 3; iteration++) {
        for (const [key, delta] of [['scale', .002 * step], ['angle', .12 * step], ['dx', .001 * step], ['dy', .001 * step]]) {
          for (const sign of [-1, 1]) {
            const p = { ...best, [key]: best[key] + delta * sign }, value = fine(p);
            if (value.score < best.score) best = { ...p, ...value };
          }
        }
      }
    }
    if (best.score > 1.65 || best.inliers < .74 || best.scale < .85 || best.scale > 1.12 || Math.abs(best.angle) > 3.5 || Math.abs(best.dx) > .065 || Math.abs(best.dy) > .065 || best.score > before.score * .9) {
      return { matched: false, reason: 'Les repères imprimés ne correspondent pas assez nettement. Vérifiez la page manuellement.', score: best.score, before: before.score, inliers: best.inliers };
    }
    // The scan is deskewed by -angle around its centre. Rotate its translation
    // by the same amount before applying the existing region scale/offset model.
    const angle = best.angle * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    return { matched: true, scale: best.scale, angle: -best.angle,
      dx: cos * best.dx + sin * best.dy * ratio,
      dy: -sin * best.dx / ratio + cos * best.dy,
      score: best.score, before: before.score, inliers: best.inliers };
  }
  window.PageAlignment = { estimate, prepareReference };
})();
