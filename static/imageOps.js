(function (global) {
  function boxExtreme1D(src, width, height, radius, horizontal, useMax) {
    const dst = new Uint8ClampedArray(src.length);
    if (horizontal) {
      for (let y = 0; y < height; y++) {
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
          let extreme = useMax ? 0 : 255;
          const xMin = Math.max(0, x - radius);
          const xMax = Math.min(width - 1, x + radius);
          for (let xx = xMin; xx <= xMax; xx++) {
            const v = src[rowOffset + xx];
            if (useMax ? v > extreme : v < extreme) extreme = v;
          }
          dst[rowOffset + x] = extreme;
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          let extreme = useMax ? 0 : 255;
          const yMin = Math.max(0, y - radius);
          const yMax = Math.min(height - 1, y + radius);
          for (let yy = yMin; yy <= yMax; yy++) {
            const v = src[yy * width + x];
            if (useMax ? v > extreme : v < extreme) extreme = v;
          }
          dst[y * width + x] = extreme;
        }
      }
    }
    return dst;
  }

  function erodeDilate(alpha, width, height, radius) {
    if (!radius) return Uint8ClampedArray.from(alpha);
    const useMax = radius > 0;
    const r = Math.abs(radius);
    const pass1 = boxExtreme1D(alpha, width, height, r, true, useMax);
    return boxExtreme1D(pass1, width, height, r, false, useMax);
  }

  function boxBlur1D(src, width, height, radius, horizontal) {
    const dst = new Uint8ClampedArray(src.length);
    if (horizontal) {
      for (let y = 0; y < height; y++) {
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
          let sum = 0, count = 0;
          const xMin = Math.max(0, x - radius);
          const xMax = Math.min(width - 1, x + radius);
          for (let xx = xMin; xx <= xMax; xx++) { sum += src[rowOffset + xx]; count++; }
          dst[rowOffset + x] = Math.round(sum / count);
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          let sum = 0, count = 0;
          const yMin = Math.max(0, y - radius);
          const yMax = Math.min(height - 1, y + radius);
          for (let yy = yMin; yy <= yMax; yy++) { sum += src[yy * width + x]; count++; }
          dst[y * width + x] = Math.round(sum / count);
        }
      }
    }
    return dst;
  }

  function featherAlpha(alpha, width, height, radius) {
    if (!radius) return Uint8ClampedArray.from(alpha);
    let result = alpha;
    for (let pass = 0; pass < 3; pass++) {
      result = boxBlur1D(result, width, height, radius, true);
      result = boxBlur1D(result, width, height, radius, false);
    }
    return result;
  }

  function decontaminateChannel(channel, weight, width, height, radius) {
    if (!radius) return Uint8ClampedArray.from(channel);
    const premult = new Uint8ClampedArray(channel.length);
    for (let i = 0; i < premult.length; i++) {
      premult[i] = (channel[i] * weight[i]) / 255;
    }
    let blurredPremult = premult;
    let blurredWeight = Uint8ClampedArray.from(weight);
    for (let pass = 0; pass < 3; pass++) {
      blurredPremult = boxBlur1D(boxBlur1D(blurredPremult, width, height, radius, true), width, height, radius, false);
      blurredWeight = boxBlur1D(boxBlur1D(blurredWeight, width, height, radius, true), width, height, radius, false);
    }
    const out = new Uint8ClampedArray(channel.length);
    for (let i = 0; i < out.length; i++) {
      out[i] = blurredWeight[i] > 4 ? (blurredPremult[i] * 255) / blurredWeight[i] : channel[i];
    }
    return out;
  }

  const ImageOps = { erodeDilate, featherAlpha, decontaminateChannel };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ImageOps;
  } else {
    global.ImageOps = ImageOps;
  }
})(typeof window !== 'undefined' ? window : globalThis);
