"use strict";
/* GIF Maker from Sprite Sheet. All processing is local to the browser.
   Includes a small vanilla GIF89a encoder with LZW compression, written for this site. */

function formatBytes(bytes) {
  if (!isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}
function gifName(name) {
  var base = String(name || "sprite").replace(/\.[^.]*$/, "").replace(/[^\w\- ]+/g, "").trim();
  if (!base) base = "sprite";
  return base + ".gif";
}
function isImageFile(file) {
  if (!file) return false;
  var n = (file.name || "").toLowerCase();
  var t = (file.type || "").toLowerCase();
  return t.indexOf("image/") === 0 || /\.(jpe?g|png|webp|gif|bmp|avif)$/.test(n);
}
function clampInt(v, min, max, fallback) {
  v = Math.round(Number(v));
  if (!isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}
function fpsToDelay(fps) {
  fps = Number(fps);
  if (!isFinite(fps) || fps <= 0) fps = 12;
  return Math.max(2, Math.round(100 / fps));
}
/* Frame rectangles for a sheet. opts: cols, rows, frameW, frameH (0 = auto),
   margin, spacing. Returns [{x,y,w,h}] in reading order. */
function frameRects(sheetW, sheetH, opts) {
  var cols = clampInt(opts.cols, 1, 64, 4);
  var rows = clampInt(opts.rows, 1, 64, 1);
  var margin = clampInt(opts.margin || 0, 0, 10000, 0);
  var spacing = clampInt(opts.spacing || 0, 0, 10000, 0);
  var offsetX = clampInt(opts.offsetX || 0, -10000, 10000, 0);
  var offsetY = clampInt(opts.offsetY || 0, -10000, 10000, 0);
  var availW = sheetW - margin * 2 - spacing * (cols - 1);
  var availH = sheetH - margin * 2 - spacing * (rows - 1);
  var fw = opts.frameW > 0 ? Math.round(opts.frameW) : Math.floor(availW / cols);
  var fh = opts.frameH > 0 ? Math.round(opts.frameH) : Math.floor(availH / rows);
  fw = Math.max(1, Math.min(fw, sheetW));
  fh = Math.max(1, Math.min(fh, sheetH));
  var rects = [];
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var x = margin + offsetX + c * (fw + spacing);
      var y = margin + offsetY + r * (fh + spacing);
      if (x + fw > sheetW) x = Math.max(0, sheetW - fw);
      if (y + fh > sheetH) y = Math.max(0, sheetH - fh);
      rects.push({ x: x, y: y, w: fw, h: fh });
    }
  }
  return rects;
}
/* Apply start/end range (1 based, inclusive) and playback order. */
function orderFrames(rects, start, end, order) {
  var s = clampInt(start, 1, rects.length, 1) - 1;
  var e = clampInt(end, 1, rects.length, rects.length) - 1;
  if (e < s) { var tmp = s; s = e; e = tmp; }
  var picked = rects.slice(s, e + 1);
  if (order === "reverse") return picked.slice().reverse();
  if (order === "pingpong" && picked.length > 2) {
    return picked.concat(picked.slice(1, -1).reverse());
  }
  return picked;
}
/* Guess a grid from fully transparent gutters. rgba is Uint8ClampedArray.
   Returns {cols, rows} or null when no clear gutters exist. */
function detectGrid(rgba, w, h) {
  function emptyRuns(isEmpty, length) {
    var runs = [], start = -1;
    for (var i = 0; i < length; i++) {
      if (isEmpty(i)) { if (start < 0) start = i; }
      else if (start >= 0) { runs.push([start, i - 1]); start = -1; }
    }
    if (start >= 0) runs.push([start, length - 1]);
    return runs.filter(function (r) { return !(r[0] === 0 || r[1] === length - 1); });
  }
  var colEmpty = function (x) {
    for (var y = 0; y < h; y++) if (rgba[(y * w + x) * 4 + 3] > 8) return false;
    return true;
  };
  var rowEmpty = function (y) {
    for (var x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > 8) return false;
    return true;
  };
  var cg = emptyRuns(colEmpty, w);
  var rg = emptyRuns(rowEmpty, h);
  if (!cg.length && !rg.length) return null;
  return { cols: cg.length + 1, rows: rg.length + 1 };
}

/* ---------- GIF89a encoder (vanilla, LZW) ---------- */
function lzwEncode(indices, minCodeSize) {
  var clearCode = 1 << minCodeSize;
  var eoiCode = clearCode + 1;
  var out = [];
  var cur = 0, curBits = 0;
  function emit(code, size) {
    cur |= code << curBits;
    curBits += size;
    while (curBits >= 8) { out.push(cur & 0xFF); cur >>= 8; curBits -= 8; }
  }
  var dict, nextCode, codeSize;
  function reset() {
    dict = new Map();
    for (var i = 0; i < clearCode; i++) dict.set(String(i), i);
    nextCode = eoiCode + 1;
    codeSize = minCodeSize + 1;
  }
  reset();
  emit(clearCode, codeSize);
  var prefix = String(indices[0]);
  for (var i = 1; i < indices.length; i++) {
    var k = indices[i];
    var joined = prefix + "," + k;
    if (dict.has(joined)) { prefix = joined; continue; }
    emit(dict.get(prefix), codeSize);
    if (nextCode < 4096) {
      dict.set(joined, nextCode++);
      if (nextCode - 1 >= (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clearCode, codeSize);
      reset();
    }
    prefix = String(k);
  }
  emit(dict.get(prefix), codeSize);
  emit(eoiCode, codeSize);
  if (curBits > 0) out.push(cur & 0xFF);
  return new Uint8Array(out);
}
/* Median cut quantization to at most maxColors colors.
   pixels: array of [r,g,b]. Returns palette array of [r,g,b]. */
function medianCut(pixels, maxColors) {
  if (!pixels.length) return [[0, 0, 0]];
  var boxes = [pixels];
  while (boxes.length < maxColors) {
    var best = -1, bestRange = -1, bestChannel = 0;
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].length < 2) continue;
      var mins = [255, 255, 255], maxs = [0, 0, 0];
      for (var j = 0; j < boxes[i].length; j++) {
        var p = boxes[i][j];
        for (var c = 0; c < 3; c++) {
          if (p[c] < mins[c]) mins[c] = p[c];
          if (p[c] > maxs[c]) maxs[c] = p[c];
        }
      }
      for (var ch = 0; ch < 3; ch++) {
        if (maxs[ch] - mins[ch] > bestRange) { bestRange = maxs[ch] - mins[ch]; best = i; bestChannel = ch; }
      }
    }
    if (best < 0 || bestRange <= 0) break;
    var box = boxes.splice(best, 1)[0];
    box.sort(function (a, b) { return a[bestChannel] - b[bestChannel]; });
    var mid = Math.floor(box.length / 2);
    boxes.push(box.slice(0, mid));
    boxes.push(box.slice(mid));
  }
  return boxes.map(function (box) {
    var s = [0, 0, 0];
    box.forEach(function (p) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; });
    var n = Math.max(1, box.length);
    return [Math.round(s[0] / n), Math.round(s[1] / n), Math.round(s[2] / n)];
  });
}
function nearestIndex(palette, r, g, b, cache) {
  var key = (r << 16) | (g << 8) | b;
  if (cache.has(key)) return cache.get(key);
  var best = 0, bestDist = Infinity;
  for (var i = 0; i < palette.length; i++) {
    var dr = r - palette[i][0], dg = g - palette[i][1], db = b - palette[i][2];
    var d = dr * dr + dg * dg + db * db;
    if (d < bestDist) { bestDist = d; best = i; if (d === 0) break; }
  }
  cache.set(key, best);
  return best;
}
/* Encode frames to a GIF. frames: [{rgba:Uint8ClampedArray, w, h}] all same size.
   opts: delay (hundredths), loop (0 forever, else count), transparent (bool).
   Returns Uint8Array. */
function encodeGif(frames, opts) {
  if (!frames.length) throw new Error("no frames");
  var w = frames[0].w, h = frames[0].h;
  var delay = clampInt(opts.delay, 2, 65535, 8);
  var loop = opts.loop === -1 ? -1 : clampInt(opts.loop, 0, 65535, 0);
  var wantTransparent = !!opts.transparent;
  /* Collect colors across all frames. */
  var colorSet = new Map();
  var hasTransparent = false;
  var sampleStep = 1;
  var totalPx = w * h * frames.length;
  if (totalPx > 400000) sampleStep = Math.ceil(totalPx / 400000);
  frames.forEach(function (f) {
    for (var i = 0; i < f.rgba.length; i += 4 * sampleStep) {
      if (f.rgba[i + 3] < 128) { hasTransparent = true; continue; }
      var key = (f.rgba[i] << 16) | (f.rgba[i + 1] << 8) | f.rgba[i + 2];
      if (!colorSet.has(key)) colorSet.set(key, [f.rgba[i], f.rgba[i + 1], f.rgba[i + 2]]);
    }
  });
  var useTransparent = wantTransparent && hasTransparent;
  var maxColors = useTransparent ? 255 : 256;
  var palette;
  if (colorSet.size <= maxColors) {
    palette = Array.from(colorSet.values());
  } else {
    palette = medianCut(Array.from(colorSet.values()), maxColors);
  }
  if (!palette.length) palette = [[0, 0, 0]];
  var transparentIndex = -1;
  if (useTransparent) { palette.unshift([0, 0, 0]); transparentIndex = 0; }
  var paletteSize = 2;
  while (paletteSize < palette.length) paletteSize *= 2;
  var paletteBits = Math.round(Math.log2(paletteSize));
  var minCodeSize = Math.max(2, paletteBits);
  var cache = new Map();
  var bytes = [];
  function pushStr(s) { for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i)); }
  function push16(v) { bytes.push(v & 0xFF, (v >> 8) & 0xFF); }
  pushStr("GIF89a");
  push16(w); push16(h);
  bytes.push(0x80 | ((paletteBits - 1) << 4) | (paletteBits - 1)); /* GCT flag, color res, GCT size */
  bytes.push(0); /* background color index */
  bytes.push(0); /* aspect */
  for (var pi = 0; pi < paletteSize; pi++) {
    var col = palette[pi] || [0, 0, 0];
    bytes.push(col[0], col[1], col[2]);
  }
  /* NETSCAPE2.0 looping extension (omitted for play once) */
  if (loop >= 0) {
    bytes.push(0x21, 0xFF, 11);
    pushStr("NETSCAPE2.0");
    bytes.push(3, 1, loop & 0xFF, (loop >> 8) & 0xFF, 0);
  }
  frames.forEach(function (f) {
    var indices = new Uint8Array(w * h);
    for (var p = 0, i = 0; p < w * h; p++, i += 4) {
      if (useTransparent && f.rgba[i + 3] < 128) { indices[p] = transparentIndex; continue; }
      var idx = nearestIndex(palette, f.rgba[i], f.rgba[i + 1], f.rgba[i + 2], cache);
      if (useTransparent && idx === transparentIndex) idx = palette.length > 1 ? 1 : 0;
      indices[p] = idx;
    }
    /* Graphic Control Extension */
    var disposal = useTransparent ? 2 : 1;
    bytes.push(0x21, 0xF9, 4, (disposal << 2) | (useTransparent ? 1 : 0));
    push16(delay);
    bytes.push(useTransparent ? transparentIndex : 0, 0);
    /* Image Descriptor */
    bytes.push(0x2C);
    push16(0); push16(0); push16(w); push16(h);
    bytes.push(0); /* no local color table */
    bytes.push(minCodeSize);
    var compressed = lzwEncode(indices, minCodeSize);
    for (var off = 0; off < compressed.length; off += 255) {
      var chunk = compressed.subarray(off, Math.min(off + 255, compressed.length));
      bytes.push(chunk.length);
      for (var b = 0; b < chunk.length; b++) bytes.push(chunk[b]);
    }
    bytes.push(0); /* block terminator */
  });
  bytes.push(0x3B); /* trailer */
  return new Uint8Array(bytes);
}
function parseGifHeader(bytes) {
  if (!bytes || bytes.length < 14) return null;
  var sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  return {
    signature: sig,
    width: bytes[6] | (bytes[7] << 8),
    height: bytes[8] | (bytes[9] << 8),
    trailer: bytes[bytes.length - 1] === 0x3B
  };
}
function countGifFrames(bytes) {
  /* Count image descriptors, skipping sub-blocks correctly enough for our files
     and typical GIFs: scan for GCE and image descriptor blocks at block level. */
  if (!bytes || bytes.length < 14) return 0;
  var packed = bytes[10];
  var pos = 13;
  if (packed & 0x80) pos += 3 * (1 << ((packed & 0x07) + 1));
  var frames = 0;
  function skipSubBlocks(p) {
    while (p < bytes.length) {
      var size = bytes[p++];
      if (size === 0) break;
      p += size;
    }
    return p;
  }
  while (pos < bytes.length) {
    var marker = bytes[pos++];
    if (marker === 0x3B) break;
    if (marker === 0x21) { pos++; pos = skipSubBlocks(pos); }
    else if (marker === 0x2C) {
      frames++;
      var imgPacked = bytes[pos + 8];
      pos += 9;
      if (imgPacked & 0x80) pos += 3 * (1 << ((imgPacked & 0x07) + 1));
      pos++; /* LZW minimum code size */
      pos = skipSubBlocks(pos);
    } else break;
  }
  return frames;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    formatBytes: formatBytes, gifName: gifName, isImageFile: isImageFile,
    clampInt: clampInt, fpsToDelay: fpsToDelay, frameRects: frameRects,
    orderFrames: orderFrames, detectGrid: detectGrid, lzwEncode: lzwEncode,
    medianCut: medianCut, encodeGif: encodeGif, parseGifHeader: parseGifHeader,
    countGifFrames: countGifFrames
  };
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", function () {
    var T = window.TOOL_TEXT || {};
    function t(k, fallback) { return T[k] || fallback; }
    var themeBtn = document.getElementById("theme-toggle");
    function syncTheme() {
      var night = document.documentElement.getAttribute("data-theme") === "night";
      themeBtn.textContent = night ? t("day", "Day") : t("night", "Night");
    }
    themeBtn.addEventListener("click", function () {
      var night = document.documentElement.getAttribute("data-theme") === "night";
      var next = night ? "day" : "night";
      document.documentElement.setAttribute("data-theme", next);
      try { localStorage.setItem("theme", next); } catch (e) {}
      syncTheme();
    });
    syncTheme();
    var langSelect = document.getElementById("lang-select");
    langSelect.addEventListener("change", function () {
      var v = langSelect.value;
      window.location.href = v === "en" ? "/" : "/" + v + "/";
    });
    var navToggle = document.getElementById("nav-toggle");
    var mainNav = document.getElementById("main-nav");
    navToggle.addEventListener("click", function () {
      var open = mainNav.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    }

    /* Guided tour: auto-advancing in place highlights, no modal. */
    var howtoBtn = document.getElementById("howto-btn");
    var howtoTip = document.getElementById("howto-tip");
    var howtoDataEl = document.getElementById("howto-data");
    if (howtoBtn && howtoTip && howtoDataEl) {
      var tourData = {};
      try { tourData = JSON.parse(howtoDataEl.textContent || "{}"); } catch (e) { tourData = {}; }
      var tourSteps = Array.isArray(tourData.steps) ? tourData.steps : [];
      var tourTargets = [
        ["#dropzone", "#loaded-info"],
        [".beginner-row"],
        [".result-panel"],
        [".easy-details"],
        ["#make-btn"],
        ["#download-btn", ".result-panel"],
        ["#reset-btn"]
      ];
      var tourStartLabel = howtoBtn.textContent;
      var tourRow = howtoBtn.parentElement;
      var tourActive = false;
      var tourTimer = null;
      var tourTipTimer = null;
      var tourHighlighted = null;
      function tourVisible(el) {
        if (!el) return false;
        var r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        var cs = window.getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      }
      function tourTarget(i) {
        var sels = tourTargets[i] || [];
        for (var s = 0; s < sels.length; s++) {
          var el = document.querySelector(sels[s]);
          if (tourVisible(el)) return el;
        }
        return null;
      }
      function tourClearHighlight() {
        if (tourHighlighted) tourHighlighted.classList.remove("howto-highlight");
        tourHighlighted = null;
      }
      function tourShowTip(text) {
        clearTimeout(tourTipTimer);
        howtoTip.textContent = text;
        howtoTip.hidden = false;
      }
      function tourEnd(message, showMs) {
        tourActive = false;
        clearTimeout(tourTimer);
        tourClearHighlight();
        howtoBtn.textContent = tourStartLabel;
        howtoBtn.setAttribute("aria-pressed", "false");
        if (tourRow) tourRow.classList.remove("touring");
        if (message) {
          tourShowTip(message);
          tourTipTimer = setTimeout(function () { howtoTip.hidden = true; }, showMs || 2000);
        } else {
          howtoTip.hidden = true;
        }
      }
      function tourShowStep(i) {
        if (!tourActive) return;
        if (i >= tourSteps.length) { tourEnd(tourData.ready || "Ready to use the tool!", 2600); return; }
        var el = tourTarget(i);
        if (!el) { tourShowStep(i + 1); return; }
        tourClearHighlight();
        tourHighlighted = el;
        el.classList.add("howto-highlight");
        tourShowTip("\u2066" + (i + 1) + "/" + tourSteps.length + "\u2069 " + tourSteps[i]);
        try { el.scrollIntoView({ behavior: "smooth", block: "center" }); }
        catch (e) { el.scrollIntoView(); }
        clearTimeout(tourTimer);
        tourTimer = setTimeout(function () { tourShowStep(i + 1); }, 3000);
      }
      function tourStart() {
        if (tourActive || !tourSteps.length) return;
        tourActive = true;
        clearTimeout(tourTipTimer);
        howtoBtn.textContent = "\u25a0 " + (tourData.stop || "Stop Tour");
        howtoBtn.setAttribute("aria-pressed", "true");
        if (tourRow) tourRow.classList.add("touring");
        tourShowStep(0);
      }
      howtoBtn.addEventListener("click", function () {
        if (tourActive) tourEnd(tourData.stopped || "Tour stopped", 1800);
        else tourStart();
      });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && tourActive) tourEnd(tourData.stopped || "Tour stopped", 1800);
      });
    }

    var dropzone = document.getElementById("dropzone");
    var fileInput = document.getElementById("file-input");
    var replaceInput = document.getElementById("replace-input");
    var openBtn = document.getElementById("open-btn");
    var sampleBtn = document.getElementById("sample-btn");
    var makeBtn = document.getElementById("make-btn");
    var resetBtn = document.getElementById("reset-btn");
    var statusEl = document.getElementById("status");
    var toast = document.getElementById("toast");
    var loadedInfo = document.getElementById("loaded-info");
    var sheetThumb = document.getElementById("sheet-thumb");
    var fileNameEl = document.getElementById("file-name");
    var fileMetaEl = document.getElementById("file-meta");
    var replaceBtn = document.getElementById("replace-btn");
    var removeBtn = document.getElementById("remove-btn");
    var colsInput = document.getElementById("cols");
    var rowsInput = document.getElementById("rows");
    var fpsInput = document.getElementById("fps");
    var fpsValue = document.getElementById("fps-value");
    var frameInfo = document.getElementById("frame-info");
    var previewCanvas = document.getElementById("preview-canvas");
    var previewEmpty = document.getElementById("preview-empty");
    var resultImg = document.getElementById("result-img");
    var downloadBtn = document.getElementById("download-btn");
    var resultMeta = document.getElementById("result-meta");
    var frameWInput = document.getElementById("frame-w");
    var frameHInput = document.getElementById("frame-h");
    var marginInput = document.getElementById("margin");
    var spacingInput = document.getElementById("spacing");
    var offsetXInput = document.getElementById("offset-x");
    var offsetYInput = document.getElementById("offset-y");
    var startInput = document.getElementById("start-frame");
    var endInput = document.getElementById("end-frame");
    var loopSelect = document.getElementById("loop-count");
    var scaleSelect = document.getElementById("output-scale");
    var bgModeSelect = document.getElementById("bg-mode");
    var bgColorInput = document.getElementById("bg-color");
    var orderSelect = document.getElementById("play-order");

    var sheet = null; /* {img, url, name, size, w, h} */
    var resultUrl = null;
    var previewTimer = null;
    var previewIndex = 0;
    var toastTimer = null;

    function showToast(msg) {
      toast.textContent = msg;
      toast.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toast.classList.remove("show"); }, 3200);
    }
    function setStatus(msg) { statusEl.textContent = msg || ""; }
    function currentOpts() {
      return {
        cols: clampInt(colsInput.value, 1, 64, 4),
        rows: clampInt(rowsInput.value, 1, 64, 1),
        frameW: clampInt(frameWInput.value, 0, 10000, 0),
        frameH: clampInt(frameHInput.value, 0, 10000, 0),
        margin: clampInt(marginInput.value, 0, 10000, 0),
        spacing: clampInt(spacingInput.value, 0, 10000, 0),
        offsetX: clampInt(offsetXInput.value, -10000, 10000, 0),
        offsetY: clampInt(offsetYInput.value, -10000, 10000, 0)
      };
    }
    function currentRects() {
      if (!sheet) return [];
      var rects = frameRects(sheet.w, sheet.h, currentOpts());
      return orderFrames(rects, startInput.value, endInput.value || rects.length, orderSelect.value);
    }
    function updateFrameInfo() {
      fpsValue.textContent = fpsInput.value + " FPS · " + Math.round(1000 / Math.max(1, Number(fpsInput.value) || 12)) + " ms";
      if (!sheet) { frameInfo.textContent = ""; return; }
      var rects = currentRects();
      if (!rects.length) { frameInfo.textContent = ""; return; }
      var scale = Number(scaleSelect.value) || 1;
      frameInfo.textContent = rects.length + " " + t("framesWord", "frames") + " · " +
        Math.round(rects[0].w * scale) + " x " + Math.round(rects[0].h * scale) + " px";
    }
    function stopPreview() {
      if (previewTimer) { clearInterval(previewTimer); previewTimer = null; }
    }
    function drawPreviewFrame() {
      if (!sheet) return;
      var rects = currentRects();
      if (!rects.length) return;
      var r = rects[previewIndex % rects.length];
      var ctx = previewCanvas.getContext("2d");
      var maxW = 320, maxH = 240;
      var scale = Math.min(maxW / r.w, maxH / r.h, 4);
      if (scale < 1 && r.w > maxW) scale = maxW / r.w;
      var dw = Math.max(1, Math.round(r.w * scale));
      var dh = Math.max(1, Math.round(r.h * scale));
      if (previewCanvas.width !== dw) previewCanvas.width = dw;
      if (previewCanvas.height !== dh) previewCanvas.height = dh;
      ctx.imageSmoothingEnabled = scale < 2;
      ctx.clearRect(0, 0, dw, dh);
      if (bgModeSelect.value === "color") {
        ctx.fillStyle = bgColorInput.value;
        ctx.fillRect(0, 0, dw, dh);
      }
      ctx.drawImage(sheet.img, r.x, r.y, r.w, r.h, 0, 0, dw, dh);
      previewCanvas.setAttribute("data-frame", String(previewIndex % rects.length));
    }
    function startPreview() {
      stopPreview();
      if (!sheet) return;
      previewEmpty.style.display = "none";
      previewCanvas.style.display = "block";
      previewIndex = 0;
      drawPreviewFrame();
      var fps = clampInt(fpsInput.value, 1, 50, 12);
      previewTimer = setInterval(function () {
        previewIndex++;
        drawPreviewFrame();
      }, Math.max(20, Math.round(1000 / fps)));
    }
    function refresh() {
      updateFrameInfo();
      if (sheet) startPreview();
    }
    function clearResult() {
      if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
      resultImg.removeAttribute("src");
      resultImg.style.display = "none";
      downloadBtn.style.display = "none";
      downloadBtn.removeAttribute("href");
      resultMeta.textContent = "";
    }
    function loadImageFile(file, isSample) {
      if (!isImageFile(file)) {
        setStatus(t("onlyImage", "Please choose an image file (PNG, JPG, WebP, GIF or BMP)."));
        return;
      }
      setStatus(t("loading", "Loading sprite sheet in your browser..."));
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        if (sheet && sheet.url) URL.revokeObjectURL(sheet.url);
        sheet = { img: img, url: url, name: file.name || "sprite-sheet.png", size: file.size || 0, w: img.naturalWidth, h: img.naturalHeight };
        sheetThumb.src = url;
        fileNameEl.textContent = sheet.name;
        fileMetaEl.textContent = sheet.w + " x " + sheet.h + " px · " + formatBytes(sheet.size);
        loadedInfo.style.display = "grid";
        dropzone.style.display = "none";
        makeBtn.disabled = false;
        clearResult();
        /* Auto-detect grid from transparent gutters, else keep a sane guess. */
        try {
          var c = document.createElement("canvas");
          var scaleDown = Math.min(1, 800 / Math.max(sheet.w, sheet.h));
          c.width = Math.max(1, Math.round(sheet.w * scaleDown));
          c.height = Math.max(1, Math.round(sheet.h * scaleDown));
          var cx = c.getContext("2d");
          cx.drawImage(img, 0, 0, c.width, c.height);
          var data = cx.getImageData(0, 0, c.width, c.height);
          var guess = detectGrid(data.data, c.width, c.height);
          if (guess && guess.cols <= 64 && guess.rows <= 64) {
            colsInput.value = guess.cols;
            rowsInput.value = guess.rows;
          } else if (isSample) {
            colsInput.value = 4; rowsInput.value = 2;
          } else if (sheet.w >= sheet.h * 2) {
            colsInput.value = Math.max(1, Math.round(sheet.w / sheet.h));
            rowsInput.value = 1;
          }
        } catch (e) { if (isSample) { colsInput.value = 4; rowsInput.value = 2; } }
        var total = clampInt(colsInput.value, 1, 64, 4) * clampInt(rowsInput.value, 1, 64, 1);
        startInput.value = 1;
        endInput.value = total;
        setStatus(t("loadedStatus", "Sprite sheet loaded. Check the preview, then press Make GIF."));
        showToast("✓ " + t("loaded", "Loaded"));
        refresh();
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        setStatus(t("decodeError", "Could not read this image. It may be damaged or not a real image file."));
      };
      img.src = url;
    }
    function makeSample() {
      var fw = 96, fh = 96, cols = 4, rows = 2;
      var c = document.createElement("canvas");
      c.width = fw * cols; c.height = fh * rows;
      var ctx = c.getContext("2d");
      for (var i = 0; i < cols * rows; i++) {
        var ox = (i % cols) * fw, oy = Math.floor(i / cols) * fh;
        var phase = i / (cols * rows);
        var bounce = Math.abs(Math.sin(phase * Math.PI * 2));
        var cx = ox + fw / 2, cy = oy + fh - 22 - bounce * 44;
        ctx.clearRect(ox, oy, fw, fh);
        ctx.fillStyle = "rgba(30,30,60,0.18)";
        ctx.beginPath();
        ctx.ellipse(cx, oy + fh - 12, 20 - bounce * 7, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        var grad = ctx.createRadialGradient(cx - 8, cy - 10, 4, cx, cy, 26);
        grad.addColorStop(0, "#ffd166");
        grad.addColorStop(1, "#ef476f");
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(cx, cy, 24, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath(); ctx.arc(cx - 8, cy - 5, 5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + 8, cy - 5, 5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#22223b";
        ctx.beginPath(); ctx.arc(cx - 8, cy - 5, 2.4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + 8, cy - 5, 2.4, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#22223b"; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(cx, cy + 3, 10, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      }
      c.toBlob(function (blob) {
        if (!blob) return;
        loadImageFile(new File([blob], "sample-sprite-sheet.png", { type: "image/png" }), true);
      }, "image/png");
    }
    function resetAll() {
      stopPreview();
      if (sheet && sheet.url) URL.revokeObjectURL(sheet.url);
      sheet = null;
      loadedInfo.style.display = "none";
      dropzone.style.display = "flex";
      makeBtn.disabled = true;
      previewCanvas.style.display = "none";
      previewEmpty.style.display = "block";
      clearResult();
      fileInput.value = "";
      replaceInput.value = "";
      setStatus("");
      updateFrameInfo();
    }
    function makeGif() {
      if (!sheet) return;
      var rects = currentRects();
      if (!rects.length) return;
      makeBtn.disabled = true;
      setStatus(t("making", "Making your GIF in your browser..."));
      setTimeout(function () {
        try {
          var scale = Number(scaleSelect.value) || 1;
          var outW = Math.max(1, Math.round(rects[0].w * scale));
          var outH = Math.max(1, Math.round(rects[0].h * scale));
          if (outW > 2000 || outH > 2000) throw new Error("too large");
          var frames = rects.map(function (r) {
            var c = document.createElement("canvas");
            c.width = outW; c.height = outH;
            var ctx = c.getContext("2d");
            if (bgModeSelect.value === "color") {
              ctx.fillStyle = bgColorInput.value;
              ctx.fillRect(0, 0, outW, outH);
            }
            ctx.imageSmoothingEnabled = scale < 2;
            ctx.drawImage(sheet.img, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
            var data = ctx.getImageData(0, 0, outW, outH);
            return { rgba: data.data, w: outW, h: outH };
          });
          var loopVal = loopSelect.value === "forever" ? 0 : (loopSelect.value === "once" ? -1 : clampInt(loopSelect.value, 1, 65535, 1));
          var bytes = encodeGif(frames, {
            delay: fpsToDelay(fpsInput.value),
            loop: loopVal,
            transparent: bgModeSelect.value === "transparent"
          });
          var blob = new Blob([bytes], { type: "image/gif" });
          clearResult();
          resultUrl = URL.createObjectURL(blob);
          resultImg.src = resultUrl;
          resultImg.style.display = "block";
          downloadBtn.href = resultUrl;
          downloadBtn.setAttribute("download", gifName(sheet.name));
          downloadBtn.style.display = "inline-block";
          resultMeta.textContent = outW + " x " + outH + " px · " + frames.length + " " +
            t("framesWord", "frames") + " · " + formatBytes(blob.size);
          setStatus(t("done", "Done. Your GIF is ready to download."));
          showToast("✓ " + t("doneShort", "GIF ready"));
        } catch (err) {
          setStatus(t("makeError", "Could not make the GIF. Try fewer frames or a smaller output size."));
        }
        makeBtn.disabled = false;
      }, 30);
    }

    openBtn.addEventListener("click", function () { fileInput.click(); });
    sampleBtn.addEventListener("click", makeSample);
    replaceBtn.addEventListener("click", function () { replaceInput.click(); });
    removeBtn.addEventListener("click", resetAll);
    resetBtn.addEventListener("click", resetAll);
    makeBtn.addEventListener("click", makeGif);
    fileInput.addEventListener("change", function () {
      if (fileInput.files && fileInput.files[0]) loadImageFile(fileInput.files[0], false);
      fileInput.value = "";
    });
    replaceInput.addEventListener("change", function () {
      if (replaceInput.files && replaceInput.files[0]) loadImageFile(replaceInput.files[0], false);
      replaceInput.value = "";
    });
    ["dragenter", "dragover"].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.add("drag"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.remove("drag"); });
    });
    dropzone.addEventListener("drop", function (e) {
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) loadImageFile(files[0], false);
    });
    document.addEventListener("paste", function (e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf("image/") === 0) {
          var f = items[i].getAsFile();
          if (f) { loadImageFile(f, false); break; }
        }
      }
    });
    [colsInput, rowsInput, fpsInput, frameWInput, frameHInput, marginInput, spacingInput, offsetXInput, offsetYInput,
     startInput, endInput, loopSelect, scaleSelect, bgModeSelect, bgColorInput, orderSelect]
      .forEach(function (el) {
        el.addEventListener("input", refresh);
        el.addEventListener("change", refresh);
      });
    updateFrameInfo();
  });
}
