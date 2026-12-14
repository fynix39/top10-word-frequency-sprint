// Top-10 word frequency, byte-scan edition.
//
// The input is read once and scanned byte by byte: a word is a maximal
// run of bytes in [97, 122] (a-z); every other byte is whitespace. No
// string is allocated per word. While scanning, each word accumulates
// two cheap summaries: an FNV-1a hash of its bytes and a 5-bits-per-
// letter packed code of its last letters.
//
// Counting splits by word length:
//   * Words of up to three letters index a direct count array by their
//     packed code (at most 27,482), so the shortest words never probe.
//   * Longer words go into an open-addressing hash table over typed
//     arrays. A slot holds the hash, packed code, and the offset and
//     length of the word's first occurrence, plus its count. A probe
//     only counts a hit after the candidate bytes compare exactly
//     equal to the stored occurrence (for words up to six letters the
//     packed code already is the whole word, so it compares exactly
//     by itself; very long words compare as latin1 strings, which the
//     runtime memcmps in native code instead of a byte loop). Two
//     different words that merely share a 32-bit hash are therefore
//     never merged. The table starts sized to the input and doubles
//     past 70% load, rehashing from the list of occupied slots, which
//     also drives the final selection so empty slots are never scanned.
//
// One exception: an input built from very long words is counted with
// a native split and a Map, where per-byte scanning would lose.
//
// The best ten distinct words are kept by insertion, best first:
// count descending, then the word ascending byte by byte, a word that
// is a prefix of another coming first. Once ten are held, a candidate
// below the tenth count is skipped outright and a tied candidate needs
// one comparison against the tenth word. Only the winning words are
// materialised as strings, at output time.

const fs = require('node:fs');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = fs.readdirSync(inDir)[0];
const raw = fs.readFileSync(inDir + '/' + name);
const buf = new Uint8Array(raw.buffer, raw.byteOffset, raw.length);
const n = buf.length;

// Very-long-word inputs take a different path. When a word of 65 or
// more letters shows up near the start of a large input, most of the
// file is long words, and scanning them byte by byte in JS loses to
// the runtime's native split and string hashing. Count those with a
// Map over latin1 words instead; string order on a-z words is byte
// order, so the tie-break is the same.
if (n > 262144 && /[a-z]{65,}/.test(raw.toString('latin1', 0, 65536))) {
  const counts = new Map();
  for (const w of raw.toString('latin1').split(/[^a-z]+/)) {
    if (w) counts.set(w, (counts.get(w) || 0) + 1);
  }
  const top = [];
  for (const [w, c] of counts) {
    let pos = top.length;
    while (pos > 0) {
      const pw = top[pos - 1][0];
      const pc = top[pos - 1][1];
      if (pc > c || (pc === c && pw < w)) break;
      pos--;
    }
    if (pos < 10) {
      top.splice(pos, 0, [w, c]);
      if (top.length > 10) top.pop();
    }
  }
  let out = '';
  for (const [w, c] of top) out += w + ' ' + c + '\n';
  fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', out);
  process.exit(0);
}

// Direct counts for words of one to three letters, keyed by packed
// code, with the first occurrence's offset for output and tie-breaks.
// Allocated on the first short word: some inputs have none.
let directCnt = null;
let directOff = null;
let directList = null;
let directN = 0;

// Hash table for longer words. A zero count marks an empty slot. The
// starting size scales with the input, capped so the arrays stay
// cache-friendly on prose-like inputs whose distinct count is far
// below the word count; distinct-heavy inputs grow once instead.
let size = 4096;
while (size < (n >> 3) && size < 131072) size <<= 1;
let mask = size - 1;
let slotHash = new Int32Array(size);
let slotOff = new Int32Array(size);
let slotLen = new Int32Array(size);
let slotCnt = new Int32Array(size);
let slotPack = new Int32Array(size);
let slotStr = null; // cached strings of very long words, allocated lazily
let distinct = new Int32Array(size);
let distinctN = 0;

function grow() {
  const nsize = size << 1;
  const nmask = nsize - 1;
  const nHash = new Int32Array(nsize);
  const nOff = new Int32Array(nsize);
  const nLen = new Int32Array(nsize);
  const nCnt = new Int32Array(nsize);
  const nPack = new Int32Array(nsize);
  const nDistinct = new Int32Array(nsize);
  const nStr = slotStr ? new Array(nsize) : null;
  for (let j = 0; j < distinctN; j++) {
    const s = distinct[j];
    let ns = slotHash[s] & nmask;
    while (nCnt[ns] !== 0) ns = (ns + 1) & nmask;
    nHash[ns] = slotHash[s];
    nOff[ns] = slotOff[s];
    nLen[ns] = slotLen[s];
    nCnt[ns] = slotCnt[s];
    nPack[ns] = slotPack[s];
    if (nStr) nStr[ns] = slotStr[s];
    nDistinct[j] = ns;
  }
  size = nsize;
  mask = nmask;
  slotHash = nHash;
  slotOff = nOff;
  slotLen = nLen;
  slotCnt = nCnt;
  slotPack = nPack;
  slotStr = nStr;
  distinct = nDistinct;
}

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97) { i++; continue; }
  const start = i;
  let h = 2166136261;
  let pack = 0;
  do {
    h = Math.imul(h ^ c, 16777619);
    pack = (pack << 5) | (c - 96);
    i++;
    c = i < n ? buf[i] : 0;
  } while (c >= 97);
  const len = i - start;

  if (len <= 3) {
    if (!directCnt) {
      directCnt = new Int32Array(32768);
      directOff = new Int32Array(32768);
      directList = new Int32Array(32768);
    }
    if (directCnt[pack] === 0) {
      directOff[pack] = start;
      directList[directN++] = pack;
    }
    directCnt[pack]++;
    continue;
  }

  // Avalanche the hash so the low bits that pick the slot are well
  // mixed even for words sharing a long prefix.
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  let slot = h & mask;
  for (;;) {
    if (slotCnt[slot] === 0) {
      slotOff[slot] = start;
      slotLen[slot] = len;
      slotHash[slot] = h;
      slotPack[slot] = pack;
      slotCnt[slot] = 1;
      if (len > 64) {
        if (!slotStr) slotStr = new Array(size);
        slotStr[slot] = raw.toString('latin1', start, i);
      }
      distinct[distinctN++] = slot;
      if (distinctN * 10 > size * 7) grow();
      break;
    }
    if (slotHash[slot] === h && slotLen[slot] === len && slotPack[slot] === pack) {
      if (len <= 6) { slotCnt[slot]++; break; }
      if (len > 64) {
        if (slotStr[slot] === raw.toString('latin1', start, i)) {
          slotCnt[slot]++;
          break;
        }
      } else {
        const off = slotOff[slot];
        let k = 0;
        while (k < len && buf[off + k] === buf[start + k]) k++;
        if (k === len) { slotCnt[slot]++; break; }
      }
    }
    slot = (slot + 1) & mask;
  }
}

// Byte-wise lexicographic compare of two stored words: negative when
// the word at (aOff, aLen) sorts before the word at (bOff, bLen). A
// prefix sorts before the longer word it begins.
function lexCmp(aOff, aLen, bOff, bLen) {
  const m = aLen < bLen ? aLen : bLen;
  for (let k = 0; k < m; k++) {
    const d = buf[aOff + k] - buf[bOff + k];
    if (d !== 0) return d;
  }
  return aLen - bLen;
}

const topOff = new Int32Array(10);
const topLen = new Int32Array(10);
const topCnt = new Int32Array(10);
let topN = 0;

// Insertion into the top ten, inlined for both candidate lists: a
// candidate below the tenth count is skipped, a tied candidate is
// compared once against the tenth word, and only a candidate that
// enters walks the (at most ten) held words.
for (let j = 0; j < distinctN; j++) {
  const slot = distinct[j];
  const cnt = slotCnt[slot];
  if (topN === 10) {
    const worst = topCnt[9];
    if (cnt < worst) continue;
    if (cnt === worst && lexCmp(slotOff[slot], slotLen[slot], topOff[9], topLen[9]) > 0) continue;
  }
  const off = slotOff[slot];
  const len = slotLen[slot];
  let pos = topN < 10 ? topN : 9;
  while (pos > 0) {
    const pc = topCnt[pos - 1];
    if (pc > cnt) break;
    if (pc === cnt && lexCmp(topOff[pos - 1], topLen[pos - 1], off, len) < 0) break;
    if (pos < 10) {
      topOff[pos] = topOff[pos - 1];
      topLen[pos] = topLen[pos - 1];
      topCnt[pos] = pc;
    }
    pos--;
  }
  topOff[pos] = off;
  topLen[pos] = len;
  topCnt[pos] = cnt;
  if (topN < 10) topN++;
}
for (let j = 0; j < directN; j++) {
  const pack = directList[j];
  const cnt = directCnt[pack];
  const off = directOff[pack];
  const len = pack < 32 ? 1 : pack < 1024 ? 2 : 3;
  if (topN === 10) {
    const worst = topCnt[9];
    if (cnt < worst) continue;
    if (cnt === worst && lexCmp(off, len, topOff[9], topLen[9]) > 0) continue;
  }
  let pos = topN < 10 ? topN : 9;
  while (pos > 0) {
    const pc = topCnt[pos - 1];
    if (pc > cnt) break;
    if (pc === cnt && lexCmp(topOff[pos - 1], topLen[pos - 1], off, len) < 0) break;
    if (pos < 10) {
      topOff[pos] = topOff[pos - 1];
      topLen[pos] = topLen[pos - 1];
      topCnt[pos] = pc;
    }
    pos--;
  }
  topOff[pos] = off;
  topLen[pos] = len;
  topCnt[pos] = cnt;
  if (topN < 10) topN++;
}

let out = '';
for (let k = 0; k < topN; k++) {
  out += raw.toString('latin1', topOff[k], topOff[k] + topLen[k]) +
    ' ' + topCnt[k] + '\n';
}
fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', out);
