/* A small QR encoder, byte mode, error correction M, versions 1 to 10.
   Enough for a UPI link, no dependencies, no network. */
(function (root) {
  'use strict';

  var EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function mul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

  function rsGenerator(n) {
    var g = [1];
    for (var i = 0; i < n; i++) {
      var next = new Array(g.length + 1).fill(0);
      for (var j = 0; j < g.length; j++) {
        next[j] ^= mul(g[j], 1);
        next[j + 1] ^= mul(g[j], EXP[i]);
      }
      g = next;
    }
    return g;
  }

  function rsEncode(data, ecLen) {
    var gen = rsGenerator(ecLen), res = data.concat(new Array(ecLen).fill(0));
    for (var i = 0; i < data.length; i++) {
      var factor = res[i];
      if (factor === 0) continue;
      for (var j = 0; j < gen.length; j++) res[i + j] ^= mul(gen[j], factor);
    }
    return res.slice(data.length);
  }

  // version -> [total codewords, ec codewords per block, blocks]  (level M)
  var M = {
    1: [26, 10, 1], 2: [44, 16, 1], 3: [70, 26, 1], 4: [100, 18, 2], 5: [134, 24, 2],
    6: [172, 16, 4], 7: [196, 18, 4], 8: [242, 22, 4], 9: [292, 22, 5], 10: [346, 26, 5]
  };
  var ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

  function utf8Bytes(str) {
    var out = [], s = unescape(encodeURIComponent(str));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function encode(text) {
    var bytes = utf8Bytes(text), version = 0, info = null;
    for (var v = 1; v <= 10; v++) {
      var t = M[v], dataWords = t[0] - t[1] * t[2];
      if (bytes.length + 2 <= dataWords) { version = v; info = t; break; }
    }
    if (!version) throw new Error('too long');

    var dataWords = info[0] - info[1] * info[2];
    var bits = [];
    function push(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); }
    push(0b0100, 4);
    push(bytes.length, version < 10 ? 8 : 16);
    for (var i = 0; i < bytes.length; i++) push(bytes[i], 8);
    var capacity = dataWords * 8;
    for (var k = 0; k < 4 && bits.length < capacity; k++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    var codewords = [];
    for (var b = 0; b < bits.length; b += 8) {
      var byte = 0;
      for (var n = 0; n < 8; n++) byte = (byte << 1) | bits[b + n];
      codewords.push(byte);
    }
    var pad = [0xec, 0x11], p = 0;
    while (codewords.length < dataWords) codewords.push(pad[p++ % 2]);

    // split into blocks, add EC, interleave
    var blocks = info[2], ecLen = info[1];
    var per = Math.floor(dataWords / blocks), extra = dataWords % blocks;
    var dataBlocks = [], ecBlocks = [], off = 0;
    for (var bl = 0; bl < blocks; bl++) {
      var len = per + (bl >= blocks - extra ? 1 : 0);
      var d = codewords.slice(off, off + len); off += len;
      dataBlocks.push(d);
      ecBlocks.push(rsEncode(d, ecLen));
    }
    var out = [], maxLen = Math.max.apply(null, dataBlocks.map(function (d) { return d.length; }));
    for (var c = 0; c < maxLen; c++) for (var q = 0; q < blocks; q++) if (c < dataBlocks[q].length) out.push(dataBlocks[q][c]);
    for (var e = 0; e < ecLen; e++) for (var r = 0; r < blocks; r++) out.push(ecBlocks[r][e]);

    var size = version * 4 + 17;
    var grid = [], reserved = [];
    for (var y = 0; y < size; y++) { grid.push(new Array(size).fill(0)); reserved.push(new Array(size).fill(false)); }

    function set(x, y, v) { grid[y][x] = v ? 1 : 0; reserved[y][x] = true; }

    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, (d !== 2 && d !== 4) ? 1 : 0);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);

    for (var i2 = 8; i2 < size - 8; i2++) {
      if (!reserved[6][i2]) set(i2, 6, i2 % 2 === 0 ? 1 : 0);
      if (!reserved[i2][6]) set(6, i2, i2 % 2 === 0 ? 1 : 0);
    }

    var al = ALIGN[version];
    for (var a = 0; a < al.length; a++) for (var b2 = 0; b2 < al.length; b2++) {
      var ax = al[a], ay = al[b2];
      if ((ax === 6 && ay === 6) || (ax === 6 && ay === size - 7) || (ax === size - 7 && ay === 6)) continue;
      for (var dy2 = -2; dy2 <= 2; dy2++) for (var dx2 = -2; dx2 <= 2; dx2++) {
        var dd = Math.max(Math.abs(dx2), Math.abs(dy2));
        set(ax + dx2, ay + dy2, dd !== 1 ? 1 : 0);
      }
    }

    // reserve format areas
    for (var f = 0; f < 9; f++) { if (!reserved[8][f]) { reserved[8][f] = true; } if (!reserved[f][8]) { reserved[f][8] = true; } }
    for (var g = 0; g < 8; g++) { reserved[8][size - 1 - g] = true; reserved[size - 1 - g][8] = true; }
    set(8, size - 8, 1); // dark module

    if (version >= 7) {
      for (var vi = 0; vi < 6; vi++) for (var vj = 0; vj < 3; vj++) {
        reserved[size - 11 + vj][vi] = true;
        reserved[vi][size - 11 + vj] = true;
      }
    }

    // place data
    var bitIdx = 0, totalBits = out.length * 8;
    function nextBit() { var v2 = bitIdx < totalBits ? (out[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1 : 0; bitIdx++; return v2; }
    var up = true;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var row = 0; row < size; row++) {
        var y2 = up ? size - 1 - row : row;
        for (var c2 = 0; c2 < 2; c2++) {
          var x2 = col - c2;
          if (!reserved[y2][x2]) grid[y2][x2] = nextBit();
        }
      }
      up = !up;
    }

    function formatBits(mask) {
      var data = (0 << 3) | mask; // ECC level M == 0
      var rem = data;
      for (var i3 = 0; i3 < 10; i3++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
      return ((data << 10) | rem) ^ 0x5412;
    }

    function applyMask(mask) {
      for (var y3 = 0; y3 < size; y3++) for (var x3 = 0; x3 < size; x3++) {
        if (reserved[y3][x3]) continue;
        var inv = false;
        switch (mask) {
          case 0: inv = (x3 + y3) % 2 === 0; break;
          case 1: inv = y3 % 2 === 0; break;
          case 2: inv = x3 % 3 === 0; break;
          case 3: inv = (x3 + y3) % 3 === 0; break;
          case 4: inv = (Math.floor(y3 / 2) + Math.floor(x3 / 3)) % 2 === 0; break;
          case 5: inv = ((x3 * y3) % 2) + ((x3 * y3) % 3) === 0; break;
          case 6: inv = (((x3 * y3) % 2) + ((x3 * y3) % 3)) % 2 === 0; break;
          case 7: inv = (((x3 + y3) % 2) + ((x3 * y3) % 3)) % 2 === 0; break;
        }
        if (inv) grid[y3][x3] ^= 1;
      }
    }

    function drawFormat(mask) {
      var f = formatBits(mask);
      for (var i = 0; i <= 5; i++) grid[i][8] = (f >> i) & 1;
      grid[7][8] = (f >> 6) & 1;
      grid[8][8] = (f >> 7) & 1;
      grid[8][7] = (f >> 8) & 1;
      for (var j = 9; j <= 14; j++) grid[8][14 - j] = (f >> j) & 1;
      for (var k = 0; k <= 7; k++) grid[8][size - 1 - k] = (f >> k) & 1;
      for (var m2 = 8; m2 <= 14; m2++) grid[size - 15 + m2][8] = (f >> m2) & 1;
      grid[size - 8][8] = 1;
    }

    var best = null, bestScore = Infinity;
    for (var m = 0; m < 8; m++) {
      applyMask(m); drawFormat(m);
      var score = penalty(grid, size);
      if (score < bestScore) { bestScore = score; best = grid.map(function (r) { return r.slice(); }); }
      applyMask(m); // undo
    }
    return { size: size, version: version, modules: best };
  }

  function penalty(g, size) {
    var score = 0, x, y, run, colour;
    for (y = 0; y < size; y++) {
      run = 1; colour = g[y][0];
      for (x = 1; x < size; x++) {
        if (g[y][x] === colour) run++;
        else { if (run >= 5) score += run - 2; colour = g[y][x]; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    for (x = 0; x < size; x++) {
      run = 1; colour = g[0][x];
      for (y = 1; y < size; y++) {
        if (g[y][x] === colour) run++;
        else { if (run >= 5) score += run - 2; colour = g[y][x]; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) {
      var c = g[y][x];
      if (c === g[y][x + 1] && c === g[y + 1][x] && c === g[y + 1][x + 1]) score += 3;
    }
    var pattern = [1, 0, 1, 1, 1, 0, 1];
    function match(get) {
      var s = 0;
      for (var i = 0; i < size - 6; i++) {
        var ok = true;
        for (var j = 0; j < 7; j++) if (get(i + j) !== pattern[j]) { ok = false; break; }
        if (ok) {
          var before = true, after = true;
          for (var k = 1; k <= 4; k++) { if (i - k >= 0 && get(i - k) === 1) before = false; if (i + 6 + k < size && get(i + 6 + k) === 1) after = false; }
          if (before || after) s += 40;
        }
      }
      return s;
    }
    for (y = 0; y < size; y++) score += match(function (i) { return g[y][i]; });
    for (x = 0; x < size; x++) score += match(function (i) { return g[i][x]; });
    var dark = 0;
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) dark += g[y][x];
    var pct = Math.abs((dark * 100) / (size * size) - 50);
    score += Math.floor(pct / 5) * 10;
    return score;
  }

  function draw(canvas, text, px) {
    var q = encode(text);
    var quiet = 4, total = q.size + quiet * 2;
    var scale = Math.max(1, Math.floor(px / total));
    var dim = total * scale;
    canvas.width = dim; canvas.height = dim;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = '#111111';
    for (var y = 0; y < q.size; y++) for (var x = 0; x < q.size; x++) {
      if (q.modules[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }
    return q;
  }

  var api = { encode: encode, draw: draw };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MairaQR = api;
})(typeof window !== 'undefined' ? window : this);
