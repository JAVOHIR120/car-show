// The satnav's voice: short Russian prompts in the manner of a car navigator ("Через триста
// метров поверните направо"), spoken by a neural text-to-speech voice (Microsoft Edge's
// ru-RU-SvetlanaNeural, through the edge-tts tool), levelled and cut to small mono files.
//
//   node tools/audio/nav-voice.mjs
// writes public/audio/nav/*.mp3 and src/audio/sets/nav.json
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const VOICE = 'ru-RU-SvetlanaNeural';
const OUT = 'public/audio/nav';
const TMP = join(process.env.TEMP ?? '.', 'nav-voice');

const DISTANCES = {
  100: 'Через сто метров',
  200: 'Через двести метров',
  300: 'Через триста метров',
  500: 'Через пятьсот метров',
  800: 'Через восемьсот метров',
  1000: 'Через один километр',
  2000: 'Через два километра',
};
const TURNS = {
  right: 'поверните направо',
  left: 'поверните налево',
  'slight-right': 'держитесь правее',
  'slight-left': 'держитесь левее',
  'sharp-right': 'резко поверните направо',
  'sharp-left': 'резко поверните налево',
  uturn: 'развернитесь',
};
const EXTRA = {
  route: 'Маршрут построен. Поехали!',
  reroute: 'Маршрут перестроен.',
  arrive: 'Вы приехали!',
  straight: 'Продолжайте движение прямо.',
};

const phrases = {};
for (const [d, lead] of Object.entries(DISTANCES)) for (const [k, turn] of Object.entries(TURNS)) phrases[`${k}_${d}`] = `${lead} ${turn}.`;
for (const [k, turn] of Object.entries(TURNS)) phrases[`${k}_now`] = `${turn[0].toUpperCase()}${turn.slice(1)}.`;
Object.assign(phrases, EXTRA);

mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const list = {};
for (const [id, text] of Object.entries(phrases)) {
  const raw = join(TMP, `${id}.mp3`);
  const file = `${id}.mp3`;
  if (!existsSync(join(OUT, file))) {
    let ok = false;
    for (let attempt = 0; attempt < 4 && !ok; attempt++) {
      const r = spawnSync('python', ['-m', 'edge_tts', '--voice', VOICE, '--rate', '+4%', '--text', text, '--write-media', raw], { encoding: 'utf8' });
      ok = r.status === 0 && existsSync(raw);
      if (!ok) console.warn('retry', id, r.stderr?.slice(0, 200));
    }
    if (!ok) throw new Error(`no audio for ${id}`);
    // mono, the silence at both ends cut, levelled to the same loudness, 48 kHz, small
    const f = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-i', raw, '-af', 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse,loudnorm=I=-16:TP=-1.5:LRA=7', '-ac', '1', '-ar', '48000', '-c:a', 'libmp3lame', '-b:a', '48k', join(OUT, file)]);
    if (f.status !== 0) throw new Error(f.stderr.toString());
    console.log(id, text);
  }
  list[id] = file;
}
rmSync(TMP, { recursive: true, force: true });
writeFileSync(
  'src/audio/sets/nav.json',
  `${JSON.stringify({ credit: `Satnav voice: ${VOICE} (Microsoft Edge text-to-speech, through edge-tts)`, distances: Object.keys(DISTANCES).map(Number), clips: list }, null, 2)}\n`,
);
console.log(`${Object.keys(list).length} prompts`);
