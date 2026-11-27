// Print a short-time loudness envelope (dBFS RMS) to locate onsets and tails.
// usage: node tools/audio/envelope.mjs <file> <from> <to> [step=0.1]
import { decode, mono, rmsDb, SR } from './lib.mjs';

const [file, fromArg, toArg, stepArg = '0.1'] = process.argv.slice(2);
const from = Number(fromArg);
const x = mono(decode(file, from, Number(toArg), 1));
const step = Math.round(Number(stepArg) * SR);
const cells = [];
for (let i = 0; i + step <= x.length; i += step) {
  cells.push(`${(from + i / SR).toFixed(2)}:${rmsDb(x, i, i + step).toFixed(0)}`);
}
// eight readings per line keeps the table compact
for (let i = 0; i < cells.length; i += 8) console.log(cells.slice(i, i + 8).join('  '));
