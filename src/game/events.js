// The events on offer: a track and the rules of a race on it. The menu lists them; the race takes
// its laps, its field and its weapons from the one chosen.
import portPoints from './tracks/port.points.js';

export const TRACK_INFO = {
  port: {
    name: 'Port Nocturne',
    where: 'Container terminal at the blue hour',
    detail: 'The quay straight under the cranes, a canyon of stacked boxes, a hairpin round the warehouse and a long left past the tank farm.',
    points: portPoints.points,
  },
};

export const EVENTS = [
  {
    id: 'port-combat',
    track: 'port',
    kind: 'Combat Race',
    blurb: 'Eight cars, three laps, every pod live. Take the line, keep it, and leave a few wrecks behind you.',
    laps: 3,
    rivals: true,
    weapons: true,
    tags: ['8 cars', '3 laps', 'Weapons on'],
  },
  {
    id: 'port-pure',
    track: 'port',
    kind: 'Pure Race',
    blurb: 'The same field with the pods switched off. Racing lines, late braking and nothing else.',
    laps: 3,
    rivals: true,
    weapons: false,
    tags: ['8 cars', '3 laps', 'No weapons'],
  },
  {
    id: 'port-time',
    track: 'port',
    kind: 'Time Attack',
    blurb: 'The circuit to yourself. Three laps against the clock and against your best lap.',
    laps: 3,
    rivals: false,
    weapons: false,
    tags: ['Solo', '3 laps', 'Best lap'],
  },
];

export const eventById = (id) => EVENTS.find((e) => e.id === id) ?? EVENTS[0];

/** A record kept per event and car: the best finishing place and the best total and lap times. */
export function readRecord(eventId, carId) {
  try {
    return JSON.parse(localStorage.getItem(`record:${eventId}:${carId}`) ?? 'null');
  } catch {
    return null;
  }
}

export function writeRecord(eventId, carId, r) {
  try {
    localStorage.setItem(`record:${eventId}:${carId}`, JSON.stringify(r));
  } catch {
    /* private mode: the record lives for this visit only */
  }
}
