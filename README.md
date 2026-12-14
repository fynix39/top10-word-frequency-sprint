# Top-10 Word Frequency Sprint

[![bounty](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/fynix39/top10-word-frequency-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/fynix39/top10-word-frequency-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Entry for the make.fun bounty
[Fastest Top-10 Word Frequency Sprint in Node](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636):
read the single file in `/input`, count its lowercase words, and write
the ten most frequent to `/output`, count descending and ties in
ascending byte order.

## How it works

`main.ts` reads the input once into a buffer and scans it byte by
byte — a word is a maximal run of `a`–`z`, everything else is
whitespace — without allocating a string per word. Each word
accumulates an FNV-1a hash and a 5-bits-per-letter packed code while
it is scanned.

- Words of up to three letters index a direct count array by packed
  code, so the shortest words never probe a hash table.
- Longer words go into an open-addressing hash table over typed
  arrays (hash, packed code, first-occurrence offset/length, count).
  A probe counts a hit only after an exact byte comparison against
  the stored occurrence — the packed code itself for words up to six
  letters, a byte loop up to 64, a native string compare beyond —
  so distinct words that share a 32-bit hash are never merged. The
  table doubles past 70% load, rehashing from its occupied-slot list.
- An input built from very long words (a 65+ letter word near the
  start of a large file) is counted with a native `split` and a
  `Map` instead, where per-byte scanning would lose.
- The top ten are kept by insertion over the distinct words; only
  the winners are materialised as strings, at output time.

## Run

```sh
node main.ts
```

Reads `/input/<id>.in` and writes `/output/<id>.out`. For local
grading, `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override those
directories. Node.js 22, standard library only, no network.
